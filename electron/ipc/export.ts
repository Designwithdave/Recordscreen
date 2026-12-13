/**
 * Export IPC Handlers — Electron main process
 *
 * Robust, backpressure-aware, lifecycle-safe streaming encoder.
 *
 * Architecture (streaming — no large buffer allocation):
 *
 *   export:startEncoding   → spawn FFmpeg with pipe:0 input, keep stdin open
 *   export:encodeFrame     → write one RGBA frame directly to FFmpeg stdin
 *   export:finishEncoding  → close stdin, wait for FFmpeg to finish, return MP4
 *   export:abortEncoding   → kill FFmpeg process immediately
 *
 * Hard rules:
 *   ❌ NEVER write after ffmpegProcess closes
 *   ❌ NEVER call finish() twice
 *   ❌ NEVER ignore backpressure
 *   ✅ ALWAYS check isEncoding before writing
 *   ✅ ALWAYS wait for "drain" when needed
 */

import { ipcMain, app, type WebContents } from "electron";
import { spawn, ChildProcessWithoutNullStreams } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { buildAudioMuxOptions } from "./audioFilter";
import { joinRecordings } from "../services/joinRecordings";

// ---------------------------------------------------------------------------
// FFmpeg path resolution — dev vs. packaged
// ---------------------------------------------------------------------------

/**
 * Returns the correct FFmpeg executable path for the current environment.
 *
 * Development:  use the binary resolved by `ffmpeg-static` from node_modules
 * Production:   binary is copied into <app.asar.unpacked | resourcesPath>/ffmpeg
 *               via electron-builder's `extraResources` config in package.json
 */
function getFFmpegPath(): string {
  const ext = process.platform === "win32" ? ".exe" : "";

  if (app.isPackaged) {
    // electron-builder copies node_modules/ffmpeg-static → resources/ffmpeg
    // via the extraResources config in package.json.
    return path.join(process.resourcesPath, "ffmpeg", `ffmpeg${ext}`);
  }

  // Development — try ffmpeg-static from node_modules first (canonical source)
  const devPath = require("ffmpeg-static") as string;
  if (devPath && fs.existsSync(devPath)) {
    return devPath;
  }

  // Fallback: binary copied by copy-ffmpeg.js into dist-electron/
  const copyScriptPath = path.join(__dirname, `ffmpeg${ext}`);
  if (fs.existsSync(copyScriptPath)) {
    console.log("[FFmpeg] Using copy-ffmpeg fallback at:", copyScriptPath);
    return copyScriptPath;
  }

  // Last resort: check the project root dist-electron folder
  const rootFallback = path.join(
    path.resolve(__dirname, "../../"),
    "dist-electron",
    `ffmpeg${ext}`
  );
  if (fs.existsSync(rootFallback)) {
    console.log("[FFmpeg] Using root dist-electron fallback at:", rootFallback);
    return rootFallback;
  }

  if (!devPath) {
    throw new Error(
      "[FFmpeg] ffmpeg-static returned an empty path. Try: npm install ffmpeg-static"
    );
  }
  return devPath;
}

const ffmpegPath: string = getFFmpegPath();
console.log("[FFmpeg Path]:", ffmpegPath);

function getFFprobePath(): string {
  if (app.isPackaged) {
    const ext = process.platform === "win32" ? ".exe" : "";
    return path.join(process.resourcesPath, "vendor", "ffprobe", `ffprobe${ext}`);
  }

  const moduleName = "@ffprobe-installer/ffprobe";
  const probe = (require as (name: string) => { path?: string })(moduleName).path;
  if (!probe || !fs.existsSync(probe)) {
    throw new Error("[FFprobe] Development ffprobe binary is unavailable.");
  }
  return probe;
}

const ffprobePath = getFFprobePath();

interface ProbedStream {
  codec_type?: string;
  duration?: string;
}

interface ProbedMedia {
  streams?: ProbedStream[];
  format?: { duration?: string };
}

function probeMedia(filePath: string): Promise<ProbedMedia> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffprobePath, [
      "-v", "error",
      "-show_entries", "format=duration:stream=codec_type,duration",
      "-of", "json",
      filePath,
    ], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) {
        reject(new Error(`[FFprobe] exited with code ${code}: ${stderr.trim()}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout) as ProbedMedia);
      } catch (error) {
        reject(error);
      }
    });
  });
}

async function validateMuxTiming(
  filePath: string,
  expectedDuration: number,
  expectAudio: boolean,
): Promise<void> {
  const media = await probeMedia(filePath);
  const streams = media.streams ?? [];
  const video = streams.find((stream) => stream.codec_type === "video");
  const audio = streams.filter((stream) => stream.codec_type === "audio");
  const videoDuration = Number(video?.duration ?? media.format?.duration);
  const audioDuration = Number(audio[0]?.duration);

  if (!Number.isFinite(videoDuration) || Math.abs(videoDuration - expectedDuration) > 0.05) {
    throw new Error(`[Export] Video duration ${videoDuration}s does not match expected ${expectedDuration}s.`);
  }
  if (expectAudio && audio.length !== 1) {
    throw new Error(`[Export] Expected one audio stream, found ${audio.length}.`);
  }
  if (!expectAudio && audio.length !== 0) {
    throw new Error(`[Export] Audio was disabled, but ${audio.length} audio stream(s) were muxed.`);
  }
  if (expectAudio && (!Number.isFinite(audioDuration) || Math.abs(audioDuration - videoDuration) > 0.05)) {
    throw new Error(`[Export] Audio duration ${audioDuration}s does not match video duration ${videoDuration}s (±0.05 s required).`);
  }
}

// Safety check — fail fast with a clear message instead of cryptic ENOENT
if (!fs.existsSync(ffmpegPath)) {
  throw new Error(
    `[FFmpeg] Binary not found at resolved path: "${ffmpegPath}". ` +
    (app.isPackaged
      ? "Ensure electron-builder extraResources is configured correctly."
      : "Try reinstalling ffmpeg-static: npm install ffmpeg-static")
  );
}

type H264EncoderName = "h264_nvenc" | "h264_qsv" | "h264_amf" | "libx264";
let h264EncoderProbe: Promise<H264EncoderName> | null = null;

function hardwareEncoderArgs(
  encoder: Exclude<H264EncoderName, "libx264">,
  crf: number
): string[] {
  if (encoder === "h264_nvenc") {
    return ["-c:v", encoder, "-preset", "p4", "-rc", "vbr", "-cq", String(crf), "-b:v", "0"];
  }
  if (encoder === "h264_qsv") {
    const lookAhead = crf <= 16 ? "1" : "0";
    return ["-c:v", encoder, "-preset", "veryfast", "-global_quality", String(crf), "-look_ahead", lookAhead];
  }
  return ["-c:v", encoder, "-quality", "speed", "-qp_i", String(crf), "-qp_p", String(crf)];
}

function probeHardwareEncoder(
  encoder: Exclude<H264EncoderName, "libx264">
): Promise<boolean> {
  const crf = 16;
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=128x128:rate=30",
    "-t",
    "1",
    "-frames:v",
    "30",
    "-vf",
    "format=nv12",
    ...hardwareEncoderArgs(encoder, crf),
    "-pix_fmt",
    "nv12",
    "-f",
    "null",
    process.platform === "win32" ? "NUL" : "/dev/null",
  ];

  return new Promise((resolve) => {
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const finish = (available: boolean) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      resolve(available);
    };
    const ff = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    ff.stderr?.setEncoding("utf8");
    ff.stderr?.on("data", (chunk: string) => { stderr += chunk; });
    timeout = setTimeout(() => {
      try { ff.kill("SIGKILL"); } catch { /* ignore */ }
      finish(false);
    }, 5000);
    ff.once("error", () => finish(false));
    ff.once("close", (code) => {
      console.info(`[ExportEncoder] ${encoder} 1-second test`, JSON.stringify({ code, stderr: code === 0 ? undefined : stderr.trim() }));
      finish(code === 0);
    });
  });
}

async function listAvailableH264Encoders(): Promise<Set<string>> {
  return new Promise((resolve) => {
    const child = spawn(ffmpegPath, ["-hide_banner", "-encoders"], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { output += chunk; });
    child.stderr.on("data", (chunk: string) => { output += chunk; });
    child.once("error", () => resolve(new Set()));
    child.once("close", () => {
      const encoders = new Set([...output.matchAll(/\b(h264_qsv|h264_nvenc|h264_amf)\b/g)].map((match) => match[1]));
      console.info(`[ExportEncoder] FFmpeg compiled hardware encoders`, [...encoders]);
      resolve(encoders);
    });
  });
}

async function detectH264Encoder(): Promise<H264EncoderName> {
  const available = await listAvailableH264Encoders();
  for (const candidate of ["h264_qsv", "h264_nvenc", "h264_amf"] as const) {
    if (available.has(candidate) && await probeHardwareEncoder(candidate)) {
      console.info(`[ExportEncoder] selected ${candidate}`);
      return candidate;
    }
  }
  console.info(`[ExportEncoder] hardware encoders unavailable; selected libx264`, { preset: "veryfast" });
  return "libx264";
}

function selectH264Encoder(): Promise<H264EncoderName> {
  if (!h264EncoderProbe) h264EncoderProbe = detectH264Encoder();
  return h264EncoderProbe;
}

const startupH264Encoder = selectH264Encoder();

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface StartEncodingPayload {
  width: number;
  height: number;
  fps: number;
  inputFormat?: "rgba" | "mjpeg";
  /** CRF for libx264 (lower = higher quality). Default 14. */
  crf?: number;
  /** libx264 preset string. Default "medium". */
  preset?: string;
  /** Optional: raw bytes of the audio source (e.g. WebM blob) */
  audioSource?: ArrayBuffer | null;
  audioSourceMimeType?: string | null;
  /** Trim offset in source-audio seconds before encoding. */
  audioStartTime?: number;
  /** Trim duration in source-audio seconds before encoding. */
  audioDuration?: number;
  /** Playback multiplier for speed-adjusted exports. */
  playbackRate?: number;
  /** Expected final duration after trims and playback-rate adjustment. */
  outputDuration?: number;
}

type StartEncodedVideoPayload = StartEncodingPayload;

interface EncodeResult {
  /** Encoded MP4 as raw bytes */
  mp4: ArrayBuffer;
  fileSizeBytes: number;
  durationMs: number;
}

// ---------------------------------------------------------------------------
// Per-sender session state
// ---------------------------------------------------------------------------

interface EncoderSession {
  ff: ChildProcessWithoutNullStreams;
  outputPath: string;
  audioPath: string | null;
  tmpDir: string;
  startMs: number;
  bytesFed: number;
  expectedOutputDuration: number;
  hasAudio: boolean;
  /** True while FFmpeg stdin is open and accepting frames */
  isEncoding: boolean;
  /** True once finishEncoding() has been called — prevents double-finish */
  finished: boolean;
  /** Resolves/rejects when the FFmpeg process exits */
  exitPromise: Promise<void>;
}

interface FFmpegProgressPayload {
  encodedFrame: number;
  outTimeMs: number;
  speed: number | null;
}

function forwardFFmpegProgress(
  ff: ChildProcessWithoutNullStreams,
  sender: WebContents,
): void {
  let pending = "";
  let frame = 0;
  let outTimeMs = 0;
  let speed: number | null = null;

  ff.stdout.setEncoding("utf8");
  ff.stdout.on("data", (chunk: string | Buffer) => {
    pending += chunk.toString();
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? "";

    for (const line of lines) {
      const separator = line.indexOf("=");
      if (separator < 1) continue;
      const key = line.slice(0, separator);
      const value = line.slice(separator + 1).trim();

      if (key === "frame") {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) frame = parsed;
      } else if (key === "out_time_ms") {
        const parsed = Number(value);
        // FFmpeg names this field _ms but reports microseconds.
        if (Number.isFinite(parsed)) outTimeMs = parsed / 1000;
      } else if (key === "speed") {
        const parsed = Number.parseFloat(value.replace(/x$/i, ""));
        speed = Number.isFinite(parsed) ? parsed : null;
      } else if (key === "progress") {
        try {
          const progress: FFmpegProgressPayload = { encodedFrame: frame, outTimeMs, speed };
          if (frame > 0 && frame % 120 === 0) {
            console.info(`[ExportProcess] ${new Date().toISOString()} PROGRESS`, progress);
          }
          sender.send("export:encodeProgress", progress);
        } catch {
          // The renderer may have closed while FFmpeg is flushing.
        }
      }
    }
  });
}

// Key: WebContents id → active session
const _sessions = new Map<number, EncoderSession>();

function audioFileExtension(mimeType?: string | null): string {
  const mime = mimeType?.toLowerCase() ?? "";
  if (mime.includes("mp4") || mime.includes("m4a")) return ".mp4";
  if (mime.includes("quicktime")) return ".mov";
  if (mime.includes("wav")) return ".wav";
  if (mime.includes("mpeg") || mime.includes("mp3")) return ".mp3";
  if (mime.includes("ogg")) return ".ogg";
  return ".webm";
}

async function writeSessionBuffer(
  senderId: number,
  frameBuffer: ArrayBuffer
): Promise<{ ok: boolean }> {
  const session = _sessions.get(senderId);

  // No active session â€” renderer will treat this as a hard stop
  if (!session) {
    return { ok: false };
  }

  // â”€â”€ Guard 1: check isEncoding flag â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  if (!session.isEncoding) {
    console.warn("[FFmpeg] Skipping frame â€” isEncoding is false");
    return { ok: false };
  }

  // â”€â”€ Guard 2: check stream state â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  if (session.ff.stdin.destroyed || !session.ff.stdin.writable) {
    console.warn("[FFmpeg] Skipping frame â€” stdin not writable");
    session.isEncoding = false;
    return { ok: false };
  }

  const buf = Buffer.from(frameBuffer);

  // â”€â”€ Backpressure-aware write with drain support â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const writeOk = await new Promise<boolean>((resolve) => {
    // Final guard â€” isEncoding may have changed during async scheduling
    if (!session.isEncoding || session.ff.stdin.destroyed) {
      resolve(false);
      return;
    }

    let settled = false;
    const settle = (ok: boolean) => {
      if (!settled) { settled = true; resolve(ok); }
    };

    try {
      const canContinue = session.ff.stdin.write(buf, (err) => {
        if (err) {
          console.error("[FFmpeg] Write callback error:", err);
          session.isEncoding = false;
          // Resolve true so the frame loop can still reach finish()
          settle(true);
        } else if (canContinue) {
          settle(true);
        }
        // If !canContinue, resolution happens in the drain handler below
      });

      if (canContinue) {
        // Buffer not full â€” fast path, no need to wait for drain
        settle(true);
      } else {
        // â”€â”€ Backpressure: wait for drain before accepting next frame â”€â”€
        const cleanup = () => {
          session.ff.stdin.removeListener("drain", onDrain);
          session.ff.stdin.removeListener("error", onError);
          session.ff.stdin.removeListener("close", onClose);
        };
        const onDrain = () => { cleanup(); settle(true); };
        const onError = (err: Error) => {
          cleanup();
          console.error("[FFmpeg] stdin error during drain wait:", err);
          session.isEncoding = false;
          settle(true); // allow finish() to still be called
        };
        const onClose = () => {
          cleanup();
          session.isEncoding = false;
          settle(false);
        };

        session.ff.stdin.once("drain", onDrain);
        session.ff.stdin.once("error", onError);
        session.ff.stdin.once("close", onClose);
      }
    } catch (err) {
      console.error("[FFmpeg] stdin.write() threw synchronously:", err);
      session.isEncoding = false;
      settle(false);
    }
  });

  if (writeOk) session.bytesFed += buf.byteLength;
  return { ok: writeOk };
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

let exportHandlersRegistered = false;

export function registerExportHandlers(): void {
  // See the note in `ipc/cursor.ts` — re-registration on window recreate would
  // otherwise throw and skip every remaining handler in the batch.
  if (exportHandlersRegistered) return;
  exportHandlersRegistered = true;

  // ── Join recordings end to end (merge) ─────────────────────────────────────
  ipcMain.handle(
    "recordings:join",
    async (
      event,
      payload: {
        clips: Array<{
          nativeSessionId: string;
          screenFile: string;
          cameraFile?: string | null;
          cursorDatasetPath?: string | null;
          trimStart?: number;
          trimEnd?: number | null;
        }>;
      }
    ) => {
      try {
        const recordingsRoot = path.join(
          process.env.HOME ?? process.env.USERPROFILE ?? app.getPath("videos"),
          "recordings"
        );
        const inRecordings = (sessionId: string, fileName: string) =>
          path.join(recordingsRoot, path.basename(sessionId), path.basename(fileName));
        const clips = payload.clips.map((clip) => {
          const screenPath = inRecordings(clip.nativeSessionId, clip.screenFile);
          if (!fs.existsSync(screenPath)) {
            throw new Error(`A recording's video file is missing (${path.basename(clip.nativeSessionId)}).`);
          }
          const cursorPath =
            clip.cursorDatasetPath &&
            clip.cursorDatasetPath.endsWith(".json") &&
            fs.existsSync(clip.cursorDatasetPath)
              ? clip.cursorDatasetPath
              : null;
          return {
            screenPath,
            cameraPath: clip.cameraFile ? inRecordings(clip.nativeSessionId, clip.cameraFile) : null,
            cursorDatasetPath: cursorPath,
            trimStart: clip.trimStart,
            trimEnd: clip.trimEnd,
          };
        });

        const sessionId = `merged-${Date.now()}`;
        const encoder = await selectH264Encoder();
        const videoArgs =
          encoder === "libx264"
            ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18"]
            : hardwareEncoderArgs(encoder, 18);
        const result = await joinRecordings({
          ffmpegPath,
          outputDir: path.join(recordingsRoot, sessionId),
          sessionId,
          clips,
          videoArgs,
          onProgress: (fraction) => {
            if (!event.sender.isDestroyed()) event.sender.send("recordings:join-progress", { fraction });
          },
        });
        return {
          ok: true as const,
          media: {
            nativeSessionId: sessionId,
            screenFile: path.basename(result.screenPath),
            cameraFile: result.cameraPath ? path.basename(result.cameraPath) : null,
            cursorDatasetPath: result.cursorDatasetPath,
          },
          duration: result.duration,
          offsets: result.offsets,
          durations: result.durations,
          trimStarts: result.trimStarts,
          joinedCamera: result.joinedCamera,
        };
      } catch (error) {
        return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
      }
    }
  );


  ipcMain.handle("export:getH264Encoder", async () => startupH264Encoder);

  // ── export:startEncoding ─────────────────────────────────────────────────
  //
  // Spawns an FFmpeg process with stdin as the raw video input.
  // The process stays alive until export:finishEncoding is called.

  ipcMain.handle(
    "export:startEncoding",
    async (event, payload: StartEncodingPayload): Promise<{ ok: true }> => {
      const senderId = event.sender.id;

      // Kill any stale session for this sender
      const stale = _sessions.get(senderId);
      if (stale) {
        stale.isEncoding = false;
        try { stale.ff.stdin.destroy(); } catch { /* ignore */ }
        try { stale.ff.kill("SIGKILL"); } catch { /* ignore */ }
        await stale.exitPromise.catch(() => {});
        try { await fs.promises.unlink(stale.outputPath); } catch { /* ignore */ }
        if (stale.audioPath) { try { await fs.promises.unlink(stale.audioPath); } catch { /* ignore */ } }
        try { await fs.promises.rmdir(stale.tmpDir); } catch { /* ignore */ }
        _sessions.delete(senderId);
      }

      const {
        width,
        height,
        fps,
        inputFormat = "rgba",
        crf = 14,
        preset = "medium",
        audioSource = null,
        audioSourceMimeType = null,
        audioStartTime = 0,
        audioDuration = 0,
        playbackRate = 1,
        outputDuration = 0,
      } = payload;

      const tmpDir  = await fs.promises.mkdtemp(path.join(os.tmpdir(), "screenstudio-"));
      const outputPath = path.join(tmpDir, "output.mp4");
      let audioPath: string | null = null;

      // Write audio source now if provided so FFmpeg can read it later
      const hasAudio = audioSource != null && (audioSource as ArrayBuffer).byteLength > 0;
      if (hasAudio) {
        audioPath = path.join(tmpDir, `audio_source${audioFileExtension(audioSourceMimeType)}`);
        await fs.promises.writeFile(audioPath, Buffer.from(audioSource as ArrayBuffer));
      }
      const safePlaybackRate =
        Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
      const safeAudioStartTime =
        Number.isFinite(audioStartTime) && audioStartTime > 0 ? audioStartTime : 0;
      const safeAudioDuration =
        Number.isFinite(audioDuration) && audioDuration > 0 ? audioDuration : 0;
      const safeOutputDuration = Number.isFinite(outputDuration) && outputDuration > 0
        ? outputDuration
        : safeAudioDuration / safePlaybackRate;
      const selectedVideoEncoder = await startupH264Encoder;
      const videoEncoderArgs = selectedVideoEncoder === "libx264"
        ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", String(crf)]
        : hardwareEncoderArgs(selectedVideoEncoder, crf);
      const encoderPixelFormat = selectedVideoEncoder === "libx264" ? "yuv420p" : "nv12";
      const filterThreads = String(Math.min(8, Math.max(2, os.cpus().length)));

      // The compositor uses requestAnimationFrame while it reads video frames.
      // Chromium throttles those callbacks to ~1 Hz for a blurred/minimized
      // window, which makes exports crawl after the user hides the progress UI.
      event.sender.setBackgroundThrottling(false);

      const args: string[] = [
        "-y",
        "-filter_threads", filterThreads,
        // Input 0: JPEG-compressed composited frames or raw RGBA, via stdin.
        ...(inputFormat === "mjpeg"
          ? ["-thread_queue_size", "256", "-f", "image2pipe", "-vcodec", "mjpeg", "-framerate", String(fps), "-i", "pipe:0"]
          : ["-thread_queue_size", "256", "-f", "rawvideo", "-pixel_format", "rgba", "-video_size", `${width}x${height}`, "-framerate", String(fps), "-i", "pipe:0"]),

        // Input 1: audio (optional)
        ...(hasAudio && audioPath
          ? [
              "-i",
              audioPath,
            ]
          : []),

        // Video encoding — high quality H.264
        "-map", "0:v:0",
        ...(hasAudio ? ["-map", "1:a:0?"] : []),
        ...videoEncoderArgs,
        ...(encoderPixelFormat === "nv12" ? ["-vf", "format=nv12"] : []),
        "-pix_fmt",   encoderPixelFormat,
        "-profile:v", "high",
        "-level",     "4.2",

        // Audio (when available)
        ...(hasAudio
          ? buildAudioMuxOptions(safeAudioStartTime, safeAudioDuration, safePlaybackRate)
          : safeOutputDuration > 0 ? ["-t", safeOutputDuration.toFixed(6)] : []),

        "-movflags", "+faststart",
        "-progress", "pipe:1",
        outputPath,
      ];

      const ff = spawn(ffmpegPath, args, {
        // Do NOT inherit stdio — we need to control stdin and read stderr
        stdio: ["pipe", "pipe", "pipe"],
      }) as ChildProcessWithoutNullStreams;

      // Build exitPromise before registering session
      const exitPromise = new Promise<void>((resolve, reject) => {
        ff.on("close", (code) => {
          if (code === 0 || code === null) {
            resolve();
          } else {
            reject(new Error(`FFmpeg exited with code ${code}`));
          }
        });
        ff.on("error", (err) => {
          reject(new Error(`Failed to spawn FFmpeg: ${err.message}`));
        });
      });

      const session: EncoderSession = {
        ff,
        outputPath,
        audioPath,
        tmpDir,
        startMs: Date.now(),
        bytesFed: 0,
        expectedOutputDuration: safeOutputDuration,
        hasAudio,
        isEncoding: true,
        finished: false,
        exitPromise,
      };

      // ── Lifecycle guards: flip isEncoding off when process dies ──────────
      ff.on("close", (code) => {
        console.info(`[ExportProcess] ${new Date().toISOString()} STOP ffmpeg`, {
          pid: ff.pid ?? null,
          code,
          elapsedMs: Date.now() - session.startMs,
          bytesFed: session.bytesFed,
        });
        session.isEncoding = false;
      });

      ff.on("error", (err) => {
        console.error(`[FFmpeg] Process error:`, err);
        session.isEncoding = false;
      });

      forwardFFmpegProgress(ff, event.sender);

      // Preserve stderr diagnostics; progress is parsed from stdout above.
      ff.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString();
        if (text.trim()) console.log("[FFmpeg STDERR]:", text.trimEnd());
      });

      _sessions.set(senderId, session);

      console.info(`[ExportProcess] ${new Date().toISOString()} START ffmpeg`, {
        pid: ff.pid ?? null,
        width,
        height,
        fps,
        videoEncoder: selectedVideoEncoder,
        videoEncoderOptions: videoEncoderArgs,
        pixelFormat: encoderPixelFormat,
        filterThreads,
        inputFormat,
        audio: hasAudio,
      });
      console.info(`[ExportProcess] ${new Date().toISOString()} COMMAND ffmpeg`, JSON.stringify([ffmpegPath, ...args]));
      console.log(`[Export] startEncoding — ${width}x${height} @ ${fps}fps, CRF=${crf}, encoder=${selectedVideoEncoder}, input=${inputFormat}, audio=${hasAudio} (${audioSourceMimeType ?? "unknown MIME type"})`);
      return { ok: true };
    }
  );

  // ── export:encodeFrame ───────────────────────────────────────────────────
  //
  ipcMain.handle(
    "export:startEncodedVideoEncoding",
    async (event, payload: StartEncodedVideoPayload): Promise<{ ok: true }> => {
      const senderId = event.sender.id;

      const stale = _sessions.get(senderId);
      if (stale) {
        stale.isEncoding = false;
        try { stale.ff.stdin.destroy(); } catch { /* ignore */ }
        try { stale.ff.kill("SIGKILL"); } catch { /* ignore */ }
        await stale.exitPromise.catch(() => {});
        try { await fs.promises.unlink(stale.outputPath); } catch { /* ignore */ }
        if (stale.audioPath) { try { await fs.promises.unlink(stale.audioPath); } catch { /* ignore */ } }
        try { await fs.promises.rmdir(stale.tmpDir); } catch { /* ignore */ }
        _sessions.delete(senderId);
      }

      const {
        width,
        height,
        fps,
        audioSource = null,
        audioSourceMimeType = null,
        audioStartTime = 0,
        audioDuration = 0,
        playbackRate = 1,
        outputDuration = 0,
      } = payload;

      const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "screenstudio-"));
      const outputPath = path.join(tmpDir, "output.mp4");
      let audioPath: string | null = null;

      const hasAudio = audioSource != null && (audioSource as ArrayBuffer).byteLength > 0;
      if (hasAudio) {
        audioPath = path.join(tmpDir, `audio_source${audioFileExtension(audioSourceMimeType)}`);
        await fs.promises.writeFile(audioPath, Buffer.from(audioSource as ArrayBuffer));
      }

      const safePlaybackRate =
        Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
      const safeAudioStartTime =
        Number.isFinite(audioStartTime) && audioStartTime > 0 ? audioStartTime : 0;
      const safeAudioDuration =
        Number.isFinite(audioDuration) && audioDuration > 0 ? audioDuration : 0;
      const safeOutputDuration = Number.isFinite(outputDuration) && outputDuration > 0
        ? outputDuration
        : safeAudioDuration / safePlaybackRate;

      const args: string[] = [
        "-y",
        "-f", "h264",
        "-framerate", String(fps),
        "-i", "pipe:0",

        ...(hasAudio && audioPath
          ? [
              "-i",
              audioPath,
            ]
          : []),

        "-map", "0:v:0",
        ...(hasAudio ? ["-map", "1:a:0?"] : []),

        "-c:v", "copy",
        "-r", String(fps),

        ...(hasAudio
          ? buildAudioMuxOptions(safeAudioStartTime, safeAudioDuration, safePlaybackRate)
          : safeOutputDuration > 0 ? ["-t", safeOutputDuration.toFixed(6)] : []),

        "-movflags", "+faststart",
        "-progress", "pipe:1",
        outputPath,
      ];

      event.sender.setBackgroundThrottling(false);
      const ff = spawn(ffmpegPath, args, {
        stdio: ["pipe", "pipe", "pipe"],
      }) as ChildProcessWithoutNullStreams;

      const exitPromise = new Promise<void>((resolve, reject) => {
        ff.on("close", (code) => {
          if (code === 0 || code === null) {
            resolve();
          } else {
            reject(new Error(`FFmpeg exited with code ${code}`));
          }
        });
        ff.on("error", (err) => {
          reject(new Error(`Failed to spawn FFmpeg: ${err.message}`));
        });
      });

      const session: EncoderSession = {
        ff,
        outputPath,
        audioPath,
        tmpDir,
        startMs: Date.now(),
        bytesFed: 0,
        expectedOutputDuration: safeOutputDuration,
        hasAudio,
        isEncoding: true,
        finished: false,
        exitPromise,
      };

      ff.on("close", (code) => {
        console.info(`[ExportProcess] ${new Date().toISOString()} STOP ffmpeg encoded-video mux`, {
          pid: ff.pid ?? null,
          code,
          elapsedMs: Date.now() - session.startMs,
          bytesFed: session.bytesFed,
        });
        session.isEncoding = false;
      });

      ff.on("error", (err) => {
        console.error("[FFmpeg] Encoded-video mux process error:", err);
        session.isEncoding = false;
      });

      forwardFFmpegProgress(ff, event.sender);

      ff.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString();
        console.log("[FFmpeg STDERR]:", text.trimEnd());
      });

      _sessions.set(senderId, session);

      console.info(`[ExportProcess] ${new Date().toISOString()} START ffmpeg encoded-video mux`, {
        pid: ff.pid ?? null,
        width,
        height,
        fps,
        audio: hasAudio,
        audioSourceBytes: hasAudio ? (audioSource as ArrayBuffer).byteLength : 0,
        audioStartTime: safeAudioStartTime,
        audioDuration: safeAudioDuration,
        playbackRate: safePlaybackRate,
      });
      console.info(`[ExportProcess] ${new Date().toISOString()} COMMAND ffmpeg`, JSON.stringify([ffmpegPath, ...args]));
      console.log(`[Export] startEncodedVideoEncoding - ${width}x${height} @ ${fps}fps`);
      return { ok: true };
    }
  );

  ipcMain.handle(
    "export:encodeVideoChunk",
    async (event, chunkBuffer: ArrayBuffer): Promise<{ ok: boolean }> =>
      writeSessionBuffer(event.sender.id, chunkBuffer)
  );

  // Write a single raw RGBA frame directly to FFmpeg stdin.
  // Returns { ok: true } on success, { ok: false } when the pipeline is dead
  // so the renderer can abort early without exceptions.

  ipcMain.handle(
    "export:encodeFrame",
    async (event, frameBuffer: ArrayBuffer): Promise<{ ok: boolean }> => {
      const senderId = event.sender.id;
      const session = _sessions.get(senderId);

      // No active session — renderer will treat this as a hard stop
      if (!session) {
        return { ok: false };
      }

      // ── Guard 1: check isEncoding flag ────────────────────────────────────
      if (!session.isEncoding) {
        console.warn("[FFmpeg] Skipping frame — isEncoding is false");
        return { ok: false };
      }

      // ── Guard 2: check stream state ───────────────────────────────────────
      if (session.ff.stdin.destroyed || !session.ff.stdin.writable) {
        console.warn("[FFmpeg] Skipping frame — stdin not writable");
        session.isEncoding = false;
        return { ok: false };
      }

      const buf = Buffer.from(frameBuffer);

      // ── Backpressure-aware write with drain support ───────────────────────
      const writeOk = await new Promise<boolean>((resolve) => {
        // Final guard — isEncoding may have changed during async scheduling
        if (!session.isEncoding || session.ff.stdin.destroyed) {
          resolve(false);
          return;
        }

        let settled = false;
        const settle = (ok: boolean) => {
          if (!settled) { settled = true; resolve(ok); }
        };

        try {
          const canContinue = session.ff.stdin.write(buf, (err) => {
            if (err) {
              console.error("[FFmpeg] Write callback error:", err);
              session.isEncoding = false;
              // Resolve true so the frame loop can still reach finish()
              settle(true);
            } else if (canContinue) {
              settle(true);
            }
            // If !canContinue, resolution happens in the drain handler below
          });

          if (canContinue) {
            // Buffer not full — fast path, no need to wait for drain
            settle(true);
          } else {
            // ── Backpressure: wait for drain before accepting next frame ───
            const cleanup = () => {
              session.ff.stdin.removeListener("drain", onDrain);
              session.ff.stdin.removeListener("error", onError);
              session.ff.stdin.removeListener("close", onClose);
            };
            const onDrain = () => { cleanup(); settle(true); };
            const onError = (err: Error) => {
              cleanup();
              console.error("[FFmpeg] stdin error during drain wait:", err);
              session.isEncoding = false;
              settle(true); // allow finish() to still be called
            };
            const onClose = () => {
              cleanup();
              session.isEncoding = false;
              settle(false);
            };

            session.ff.stdin.once("drain", onDrain);
            session.ff.stdin.once("error", onError);
            session.ff.stdin.once("close", onClose);
          }
        } catch (err) {
          console.error("[FFmpeg] stdin.write() threw synchronously:", err);
          session.isEncoding = false;
          settle(false);
        }
      });

      return { ok: writeOk };
    }
  );

  // ── export:finishEncoding ────────────────────────────────────────────────
  //
  // Close FFmpeg stdin, wait for the process to finish, read the output
  // MP4 and return it as an ArrayBuffer.

  ipcMain.handle(
    "export:finishEncoding",
    async (event): Promise<EncodeResult> => {
      const senderId = event.sender.id;
      const session = _sessions.get(senderId);
      if (!session) {
        throw new Error("[Export] finishEncoding called without an active encoding session");
      }

      // ── Prevent double-finish ─────────────────────────────────────────────
      if (session.finished) {
        throw new Error("[Export] finishEncoding already called for this session");
      }
      session.finished = true;
      session.isEncoding = false;

      // Remove from sessions map — any subsequent encodeFrame calls will now
      // get { ok: false } immediately without touching the dying process
      _sessions.delete(senderId);

      const { ff, outputPath, audioPath, tmpDir, startMs, exitPromise } = session;

      try {
        // ── End stdin — guard against already-destroyed stream ────────────
        if (!ff.stdin.destroyed) {
          ff.stdin.end();
        } else {
          console.warn("[Export] finishEncoding — stdin already destroyed, skipping end()");
        }

        // Wait for FFmpeg to flush and write the complete MP4
        await exitPromise;

        if (session.expectedOutputDuration > 0) {
          await validateMuxTiming(
            outputPath,
            session.expectedOutputDuration,
            session.hasAudio,
          );
        }

        // Read output MP4
        const mp4Buffer = await fs.promises.readFile(outputPath);
        const mp4: ArrayBuffer = mp4Buffer.buffer.slice(
          mp4Buffer.byteOffset,
          mp4Buffer.byteOffset + mp4Buffer.byteLength
        ) as ArrayBuffer;

        console.info(`[ExportProcess] ${new Date().toISOString()} FINISHED ffmpeg mux`, {
          elapsedMs: Date.now() - startMs,
          inputBytes: session.bytesFed,
          outputBytes: mp4Buffer.byteLength,
        });
        console.log(`[Export] finishEncoding — done, ${(mp4Buffer.byteLength / 1024 / 1024).toFixed(1)} MB in ${Date.now() - startMs}ms`);

        return {
          mp4,
          fileSizeBytes: mp4Buffer.byteLength,
          durationMs: Date.now() - startMs,
        };
      } finally {
        event.sender.setBackgroundThrottling(true);
        try { await fs.promises.unlink(outputPath); } catch { /* ignore */ }
        if (audioPath) { try { await fs.promises.unlink(audioPath); } catch { /* ignore */ } }
        try { await fs.promises.rmdir(tmpDir); } catch { /* ignore */ }
      }
    }
  );

  // ── export:abortEncoding ─────────────────────────────────────────────────
  //
  // Kill any active FFmpeg session (used when the user cancels an export).

  ipcMain.handle(
    "export:abortEncoding",
    async (event): Promise<{ ok: true }> => {
      const senderId = event.sender.id;
      const session = _sessions.get(senderId);
      if (session) {
        session.isEncoding = false;
        try { session.ff.stdin.destroy(); } catch { /* ignore */ }
        try { session.ff.kill("SIGKILL"); } catch { /* ignore */ }
        _sessions.delete(senderId);

        // Wait for the child to release the partial output before removing it.
        await session.exitPromise.catch(() => {});

        // Cleanup
        try { await fs.promises.unlink(session.outputPath); } catch { /* ignore */ }
        if (session.audioPath) { try { await fs.promises.unlink(session.audioPath); } catch { /* ignore */ } }
        try { await fs.promises.rmdir(session.tmpDir); } catch { /* ignore */ }
      }
      event.sender.setBackgroundThrottling(true);
      return { ok: true };
    }
  );

}
