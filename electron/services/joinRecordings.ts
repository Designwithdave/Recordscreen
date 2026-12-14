/**
 * Join several recordings end to end into one new recording.
 *
 * Each clip contributes its trimmed range [trimStart, trimEnd). Clips are
 * scaled to fit the first clip's frame (letterboxed if their aspect differs)
 * so the joined video has one size; clips without audio get silence so the
 * audio stays in sync. Cursor telemetry is concatenated with each clip's time
 * offset and remapped through the same letterbox, so cursor effects line up.
 */
import { spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";

export interface JoinClipInput {
  screenPath: string;
  cameraPath?: string | null;
  cursorDatasetPath?: string | null;
  /** Seconds into the source to start from (default 0). */
  trimStart?: number;
  /** Seconds into the source to stop at (default: end of file). */
  trimEnd?: number | null;
}

export interface ProbedVideo {
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

export interface JoinResult {
  screenPath: string;
  cameraPath: string | null;
  cursorDatasetPath: string | null;
  width: number;
  height: number;
  duration: number;
  /** Where each clip starts in the joined recording (seconds). */
  offsets: number[];
  /** Length each clip contributes (seconds). */
  durations: number[];
  /** Source trim start of each clip (seconds), for shifting edits. */
  trimStarts: number[];
  /** True if camera tracks were joined (only when every clip had one). */
  joinedCamera: boolean;
}

type RunResult = { code: number | null; stderr: string };

function run(ffmpegPath: string, args: string[], onStderr?: (chunk: string) => void): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", (d: Buffer) => {
      const text = d.toString();
      stderr += text;
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
      onStderr?.(text);
    });
    proc.on("error", reject);
    proc.on("close", (code) => resolve({ code, stderr }));
  });
}

function parseClock(value: string): number {
  const [h, m, s] = value.split(":");
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

/**
 * Reads size/fps/audio from ffmpeg's stream info, and the true duration by
 * remuxing to null (MediaRecorder WebM files often report "Duration: N/A").
 */
export async function probeVideo(ffmpegPath: string, filePath: string): Promise<ProbedVideo> {
  const { stderr } = await run(ffmpegPath, [
    "-hide_banner", "-i", filePath, "-map", "0:v:0", "-c", "copy", "-f", "null", "-",
  ]);
  const video = /Stream #\d+:\d+[^:]*: Video: [^\n]*?(\d{2,5})x(\d{2,5})/.exec(stderr);
  if (!video) throw new Error(`No video stream in ${path.basename(filePath)}`);
  const fpsMatch = /Video: [^\n]*?([\d.]+) fps/.exec(stderr) ?? /Video: [^\n]*?([\d.]+) tbr/.exec(stderr);
  const times = [...stderr.matchAll(/time=(\d+:\d+:\d+(?:\.\d+)?)/g)];
  const header = /Duration: (\d+:\d+:\d+(?:\.\d+)?)/.exec(stderr);
  const duration = times.length
    ? parseClock(times[times.length - 1][1])
    : header
      ? parseClock(header[1])
      : 0;
  if (!(duration > 0)) throw new Error(`Couldn't read the length of ${path.basename(filePath)}`);
  return {
    duration,
    width: Number(video[1]),
    height: Number(video[2]),
    fps: fpsMatch ? Math.min(120, Math.max(1, Math.round(Number(fpsMatch[1])))) : 30,
    hasAudio: /Stream #\d+:\d+[^:]*: Audio:/.test(stderr),
  };
}

/** Fit (w,h) inside (W,H) keeping aspect: scaled size and padding offsets. */
export function letterbox(w: number, h: number, W: number, H: number) {
  const scale = Math.min(W / w, H / h);
  const sw = Math.round((w * scale) / 2) * 2;
  const sh = Math.round((h * scale) / 2) * 2;
  return { sw, sh, padX: Math.floor((W - sw) / 2), padY: Math.floor((H - sh) / 2) };
}

/** Even dimensions — H.264 with yuv420p needs them. */
function even(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2);
}

interface CursorDatasetFile {
  version: number;
  sessionId?: string;
  duration: number;
  sampleRate: number;
  dpi: number;
  region: { x: number; y: number; width: number; height: number };
  samples: Array<{ t: number; x: number; y: number; click?: boolean; scroll?: boolean } & Record<string, unknown>>;
  [key: string]: unknown;
}

/**
 * Concatenates cursor datasets: keeps samples inside each clip's trim,
 * shifts their time to the joined timeline, and maps their position through
 * that clip's letterbox (positions are percentages of the captured frame).
 */
export function joinCursorDatasets(
  datasets: Array<CursorDatasetFile | null>,
  clips: Array<{ trimStart: number; length: number; offset: number; width: number; height: number }>,
  W: number,
  H: number,
  sessionId: string
): CursorDatasetFile | null {
  const first = datasets.find((d): d is CursorDatasetFile => Boolean(d));
  if (!first) return null;
  const samples: CursorDatasetFile["samples"] = [];
  datasets.forEach((dataset, i) => {
    if (!dataset) return;
    const clip = clips[i];
    const box = letterbox(clip.width, clip.height, W, H);
    for (const sample of dataset.samples) {
      if (sample.t < clip.trimStart || sample.t > clip.trimStart + clip.length) continue;
      samples.push({
        ...sample,
        t: sample.t - clip.trimStart + clip.offset,
        x: ((box.padX + (sample.x / 100) * box.sw) / W) * 100,
        y: ((box.padY + (sample.y / 100) * box.sh) / H) * 100,
      });
    }
  });
  const last = clips[clips.length - 1];
  return {
    ...first,
    sessionId,
    duration: last.offset + last.length,
    samples,
    clicks: samples.filter((s) => s.click),
    scrolls: samples.filter((s) => s.scroll),
  };
}

export async function joinRecordings(options: {
  ffmpegPath: string;
  outputDir: string;
  sessionId: string;
  clips: JoinClipInput[];
  videoArgs?: string[];
  onProgress?: (fraction: number) => void;
}): Promise<JoinResult> {
  const { ffmpegPath, outputDir, clips } = options;
  if (clips.length < 2) throw new Error("Pick at least two recordings to join");
  fs.mkdirSync(outputDir, { recursive: true });

  const probes = await Promise.all(clips.map((c) => probeVideo(ffmpegPath, c.screenPath)));
  const W = even(probes[0].width);
  const H = even(probes[0].height);
  const fps = Math.max(...probes.map((p) => p.fps));

  const trimStarts: number[] = [];
  const durations: number[] = [];
  const offsets: number[] = [];
  let cursor = 0;
  clips.forEach((clip, i) => {
    const start = Math.max(0, Math.min(clip.trimStart ?? 0, probes[i].duration));
    const end = Math.min(probes[i].duration, clip.trimEnd ?? probes[i].duration);
    const length = Math.max(0.05, end - start);
    trimStarts.push(start);
    durations.push(length);
    offsets.push(cursor);
    cursor += length;
  });
  const total = cursor;

  const videoArgs = options.videoArgs ?? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18"];

  // ── Screen + audio ───────────────────────────────────────────────────────
  const inputs: string[] = [];
  const filters: string[] = [];
  const pairs: string[] = [];
  clips.forEach((clip, i) => {
    inputs.push("-i", clip.screenPath);
  });
  let extraInput = clips.length;
  clips.forEach((_, i) => {
    const s = trimStarts[i].toFixed(3);
    const e = (trimStarts[i] + durations[i]).toFixed(3);
    filters.push(
      `[${i}:v:0]trim=start=${s}:end=${e},setpts=PTS-STARTPTS,fps=${fps},` +
        `scale=${W}:${H}:force_original_aspect_ratio=decrease,` +
        `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p[v${i}]`
    );
    if (probes[i].hasAudio) {
      filters.push(
        `[${i}:a:0]atrim=start=${s}:end=${e},asetpts=PTS-STARTPTS,` +
          `aresample=48000:async=1,aformat=sample_rates=48000:channel_layouts=stereo,` +
          `apad,atrim=end=${durations[i].toFixed(3)}[a${i}]`
      );
    } else {
      inputs.push("-f", "lavfi", "-t", durations[i].toFixed(3), "-i", "anullsrc=r=48000:cl=stereo");
      filters.push(`[${extraInput}:a:0]anull[a${i}]`);
      extraInput += 1;
    }
    pairs.push(`[v${i}][a${i}]`);
  });
  filters.push(`${pairs.join("")}concat=n=${clips.length}:v=1:a=1[v][a]`);

  const screenPath = path.join(outputDir, "screen.mp4");
  const screen = await run(
    ffmpegPath,
    [
      "-hide_banner", "-y", ...inputs,
      "-filter_complex", filters.join(";"),
      "-map", "[v]", "-map", "[a]",
      ...videoArgs,
      "-r", String(fps),
      "-c:a", "aac", "-b:a", "160k",
      "-movflags", "+faststart",
      screenPath,
    ],
    (text) => {
      const m = /time=(\d+:\d+:\d+(?:\.\d+)?)/.exec(text);
      if (m && total > 0) options.onProgress?.(Math.min(0.99, parseClock(m[1]) / total) * 0.85);
    }
  );
  if (screen.code !== 0) {
    throw new Error(`Joining failed: ${screen.stderr.split("\n").filter(Boolean).slice(-3).join(" ")}`);
  }

  // ── Camera (only if every clip has one) ─────────────────────────────────
  let cameraPath: string | null = null;
  const cameraPaths = clips.map((c) => (c.cameraPath && fs.existsSync(c.cameraPath) ? c.cameraPath : null));
  if (cameraPaths.every(Boolean)) {
    const camProbe = await probeVideo(ffmpegPath, cameraPaths[0]!);
    const CW = even(camProbe.width);
    const CH = even(camProbe.height);
    const camFilters = cameraPaths.map((_, i) => {
      const s = trimStarts[i].toFixed(3);
      const e = (trimStarts[i] + durations[i]).toFixed(3);
      return (
        `[${i}:v:0]trim=start=${s}:end=${e},setpts=PTS-STARTPTS,fps=${fps},` +
        `scale=${CW}:${CH}:force_original_aspect_ratio=decrease,` +
        `pad=${CW}:${CH}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p,` +
        `tpad=stop_mode=clone:stop_duration=${durations[i].toFixed(3)},trim=end=${durations[i].toFixed(3)}[c${i}]`
      );
    });
    camFilters.push(`${cameraPaths.map((_, i) => `[c${i}]`).join("")}concat=n=${cameraPaths.length}:v=1:a=0[c]`);
    const out = path.join(outputDir, "camera.mp4");
    const cam = await run(ffmpegPath, [
      "-hide_banner", "-y",
      ...cameraPaths.flatMap((p) => ["-i", p!]),
      "-filter_complex", camFilters.join(";"),
      "-map", "[c]", ...videoArgs, "-r", String(fps), "-an", "-movflags", "+faststart", out,
    ]);
    if (cam.code === 0) cameraPath = out;
  }
  options.onProgress?.(0.95);

  // ── Cursor telemetry ─────────────────────────────────────────────────────
  const datasets = clips.map((c) => {
    if (!c.cursorDatasetPath || !fs.existsSync(c.cursorDatasetPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(c.cursorDatasetPath, "utf8")) as CursorDatasetFile;
    } catch {
      return null;
    }
  });
  const joinedCursor = joinCursorDatasets(
    datasets,
    clips.map((_, i) => ({
      trimStart: trimStarts[i],
      length: durations[i],
      offset: offsets[i],
      width: probes[i].width,
      height: probes[i].height,
    })),
    W,
    H,
    options.sessionId
  );
  let cursorDatasetPath: string | null = null;
  if (joinedCursor) {
    cursorDatasetPath = path.join(outputDir, "cursor.json");
    fs.writeFileSync(cursorDatasetPath, JSON.stringify(joinedCursor), "utf8");
  }
  options.onProgress?.(1);

  return {
    screenPath,
    cameraPath,
    cursorDatasetPath,
    width: W,
    height: H,
    duration: total,
    offsets,
    durations,
    trimStarts,
    joinedCamera: cameraPath !== null,
  };
}
