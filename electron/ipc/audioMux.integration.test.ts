import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import ffmpegPath from "ffmpeg-static";
import { buildAudioMuxOptions } from "./audioFilter";

const require = createRequire(import.meta.url);
const ffprobePath = (require("@ffprobe-installer/ffprobe") as { path: string }).path;
const root = process.cwd();
const sourceAudioVideo = path.join(root, "dev-samples", "editor-sample.mp4");
const workDir = mkdtempSync(path.join(tmpdir(), "screenrec-audio-mux-"));
const videoPath = path.join(workDir, "video.h264");

const cases = [
  { name: "full recording", start: 0, duration: 15, rate: 1, expected: 15 },
  { name: "trimmed start and end", start: 2.5, duration: 7.5, rate: 1, expected: 7.5 },
  { name: "second split segment", start: 7, duration: 4.5, rate: 1, expected: 4.5 },
  { name: "half speed", start: 1, duration: 6, rate: 0.5, expected: 12 },
  { name: "double speed", start: 1, duration: 6, rate: 2, expected: 3 },
] as const;

function run(executable: string, args: string[]): string {
  return execFileSync(executable, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

beforeAll(() => {
  if (!ffmpegPath) throw new Error("ffmpeg-static did not provide an FFmpeg binary");
  run(ffmpegPath, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-i", sourceAudioVideo, "-map", "0:v:0", "-an",
    "-c:v", "copy", "-bsf:v", "h264_mp4toannexb", "-f", "h264", videoPath,
  ]);
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe("final audio mux timing (FFmpeg + ffprobe)", () => {
  it.each(cases)("keeps $name audio aligned with video", ({ name, start, duration, rate, expected }) => {
    const outputPath = path.join(workDir, `${name.replaceAll(/[^a-z0-9]+/gi, "-")}.mp4`);
    const args = [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "h264", "-framerate", "30", "-i", videoPath,
      "-i", sourceAudioVideo,
      "-map", "0:v:0", "-map", "1:a:0?",
      "-c:v", "copy", "-r", "30",
      ...buildAudioMuxOptions(start, duration, rate),
      "-movflags", "+faststart", outputPath,
    ];
    run(ffmpegPath as string, args);

    const metadata = JSON.parse(run(ffprobePath, [
      "-v", "error",
      "-show_entries", "format=duration:stream=codec_type,start_time,duration",
      "-of", "json", outputPath,
    ])) as {
      streams: Array<{ codec_type: string; start_time?: string; duration?: string }>;
      format: { duration: string };
    };
    const video = metadata.streams.find((stream) => stream.codec_type === "video");
    const audio = metadata.streams.filter((stream) => stream.codec_type === "audio");
    expect(audio).toHaveLength(1);
    const videoDuration = Number(video?.duration ?? metadata.format.duration);
    const audioDuration = Number(audio[0]?.duration);
    expect(Number(audio[0]?.start_time ?? 0)).toBeCloseTo(0, 3);
    expect(Math.abs(audioDuration - videoDuration)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(videoDuration - expected)).toBeLessThanOrEqual(0.05);
  }, 60_000);
});
