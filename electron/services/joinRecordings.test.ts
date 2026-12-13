// @vitest-environment node
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { describe, expect, it } from "vitest";
import { joinCursorDatasets, joinRecordings, letterbox, probeVideo } from "./joinRecordings";

function findFfmpeg(): string | null {
  for (const candidate of [process.env.FFMPEG_PATH, "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"]) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  try {
    const p = require("ffmpeg-static") as string;
    if (p && fs.existsSync(p)) return p;
  } catch {
    // not installed
  }
  return null;
}
const ffmpeg = findFfmpeg();

describe("letterbox", () => {
  it("fits a 4:3 clip into 16:9 with side bars", () => {
    expect(letterbox(640, 480, 1280, 720)).toEqual({ sw: 960, sh: 720, padX: 160, padY: 0 });
  });
});

describe("joinCursorDatasets", () => {
  it("shifts time by offset, drops samples outside the trim, remaps position", () => {
    const base = { version: 2, duration: 3, sampleRate: 60, dpi: 1, region: { x: 0, y: 0, width: 1280, height: 720 } };
    const joined = joinCursorDatasets(
      [
        { ...base, samples: [{ t: 0.2, x: 10, y: 10 }, { t: 1, x: 50, y: 50, click: true }] },
        { ...base, samples: [{ t: 0.5, x: 0, y: 0 }, { t: 1.5, x: 100, y: 100 }] },
      ],
      [
        { trimStart: 0.5, length: 2, offset: 0, width: 1280, height: 720 },
        { trimStart: 0, length: 2, offset: 2, width: 640, height: 480 },
      ],
      1280,
      720,
      "merged"
    )!;
    expect(joined.samples.map((s) => +s.t.toFixed(2))).toEqual([0.5, 2.5, 3.5]);
    // 4:3 clip sits between x = 12.5% and 87.5%
    expect(joined.samples[1].x).toBeCloseTo(12.5);
    expect(joined.samples[2].x).toBeCloseTo(87.5);
    expect(joined.duration).toBe(4);
    expect((joined.clicks as unknown[]).length).toBe(1);
  });
});

describe.skipIf(!ffmpeg)("joinRecordings (real ffmpeg)", () => {
  it("joins trimmed clips of different sizes, with and without audio", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "join-test-"));
    const a = path.join(dir, "a.webm");
    const b = path.join(dir, "b.webm");
    execFileSync(ffmpeg!, ["-loglevel", "error", "-f", "lavfi", "-i", "color=red:s=1280x720:r=30:d=3", "-f", "lavfi", "-i", "sine=f=440:d=3", "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-c:a", "libopus", "-shortest", a]);
    execFileSync(ffmpeg!, ["-loglevel", "error", "-f", "lavfi", "-i", "color=blue:s=640x480:r=30:d=2", "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", b]);
    const cursorA = path.join(dir, "a.json");
    fs.writeFileSync(cursorA, JSON.stringify({ version: 2, duration: 3, sampleRate: 60, dpi: 1, region: { x: 0, y: 0, width: 1280, height: 720 }, samples: [{ t: 1, x: 50, y: 50 }] }));

    const progress: number[] = [];
    const out = path.join(dir, "out");
    const result = await joinRecordings({
      ffmpegPath: ffmpeg!,
      outputDir: out,
      sessionId: "merged-test",
      clips: [
        { screenPath: a, cursorDatasetPath: cursorA, trimStart: 0.5, trimEnd: 2.5 },
        { screenPath: b },
      ],
      onProgress: (f) => progress.push(f),
    });

    expect(result.offsets).toEqual([0, 2]);
    expect(result.durations[0]).toBeCloseTo(2, 1);
    expect(result.duration).toBeCloseTo(4, 1);
    const probe = await probeVideo(ffmpeg!, result.screenPath);
    expect(probe.width).toBe(1280);
    expect(probe.height).toBe(720);
    expect(probe.hasAudio).toBe(true);
    expect(probe.duration).toBeGreaterThan(3.8);
    expect(probe.duration).toBeLessThan(4.2);

    // Middle pixel: red during clip 1, blue during clip 2; clip 2 has side bars.
    const pixel = (t: number, x: number) =>
      [...execFileSync(ffmpeg!, ["-loglevel", "error", "-ss", String(t), "-i", result.screenPath, "-frames:v", "1", "-vf", `crop=2:2:${x}:360`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])].slice(0, 3);
    const [r1, , b1] = pixel(1, 640);
    const [r2, , b2] = pixel(3, 640);
    const bar = pixel(3, 20);
    expect(r1).toBeGreaterThan(200);
    expect(b1).toBeLessThan(60);
    expect(b2).toBeGreaterThan(200);
    expect(r2).toBeLessThan(60);
    expect(Math.max(...bar)).toBeLessThan(30);

    const cursor = JSON.parse(fs.readFileSync(result.cursorDatasetPath!, "utf8"));
    expect(cursor.samples[0].t).toBeCloseTo(0.5);
    expect(progress.at(-1)).toBe(1);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 120_000);
});
