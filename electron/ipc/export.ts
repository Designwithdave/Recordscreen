/**
 * Export IPC Handlers — Electron main process
 *
 * Handles native FFmpeg encoding. The renderer sends raw RGBA frame data
 * over IPC; this module spawns a native ffmpeg-static subprocess and
 * streams frames in via stdin → produces an MP4.
 *
 * This avoids the "Failed to fetch" error that occurs when FFmpeg.wasm
 * tries to load its core WASM from unpkg.com inside Electron.
 *
 * Architecture:
 *   Renderer  ──IPC──▶  export:encode  ──stdin──▶  ffmpeg-static
 *                                      ◀──stdout/stderr──  progress
 */

import { ipcMain } from "electron";
import { spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
// ffmpeg-static ships a native binary; the package exports its path as a string.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ffmpegPath: string = require("ffmpeg-static") as string;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface EncodePayload {
  /** Raw RGBA frame bytes, one frame after another */
  rawFrames: ArrayBuffer;
  width: number;
  height: number;
  fps: number;
  /** Optional: raw bytes of the audio source (e.g. WebM blob) */
  audioSource?: ArrayBuffer | null;
  /** CRF for libx264 (lower = higher quality). Default 18. */
  crf?: number;
  /** libx264 preset. Default "fast". */
  preset?: string;
}

interface EncodeResult {
  /** Encoded MP4 as raw bytes */
  mp4: ArrayBuffer;
  fileSizeBytes: number;
  durationMs: number;
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

export function registerExportHandlers(): void {
  /**
   * export:encodeNative
   *
   * Accepts raw RGBA frame data + optional audio and returns an MP4
   * ArrayBuffer. All encoding happens in a native ffmpeg-static subprocess.
   *
   * Progress events are emitted as `export:encodeProgress` on the sender.
   */
  ipcMain.handle(
    "export:encodeNative",
    async (event, payload: EncodePayload): Promise<EncodeResult> => {
      const {
        rawFrames,
        width,
        height,
        fps,
        audioSource = null,
        crf = 18,
        preset = "fast",
      } = payload;

      const startMs = Date.now();
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "screenstudio-"));
      const rawPath = path.join(tmpDir, "rawframes.bin");
      const audioPath = path.join(tmpDir, "audio_source.webm");
      const outputPath = path.join(tmpDir, "output.mp4");

      try {
        // ── 1. Write raw frame buffer to temp file ──────────────────────────
        fs.writeFileSync(rawPath, Buffer.from(rawFrames));

        // ── 2. Write audio source if provided ──────────────────────────────
        const hasAudio = audioSource != null && (audioSource as ArrayBuffer).byteLength > 0;
        if (hasAudio) {
          fs.writeFileSync(audioPath, Buffer.from(audioSource as ArrayBuffer));
        }

        // ── 3. Build FFmpeg args ────────────────────────────────────────────
        const args: string[] = [
          // Input 0: raw RGBA frames
          "-y",
          "-f", "rawvideo",
          "-pixel_format", "rgba",
          "-video_size", `${width}x${height}`,
          "-framerate", String(fps),
          "-i", rawPath,

          // Input 1: audio source (optional)
          ...(hasAudio ? ["-i", audioPath] : []),

          // Video encoding
          "-c:v", "libx264",
          "-preset", preset,
          "-crf", String(crf),
          "-pix_fmt", "yuv420p",

          // Audio encoding (when available)
          ...(hasAudio
            ? ["-c:a", "aac", "-b:a", "128k", "-shortest"]
            : []),

          "-movflags", "+faststart",
          outputPath,
        ];

        // ── 4. Spawn FFmpeg subprocess ──────────────────────────────────────
        await new Promise<void>((resolve, reject) => {
          const ff = spawn(ffmpegPath, args);

          // Parse frame progress from stderr and forward to renderer
          ff.stderr.on("data", (chunk: Buffer) => {
            const text = chunk.toString();
            const match = text.match(/frame=\s*(\d+)/);
            if (match) {
              const encodedFrame = parseInt(match[1], 10);
              try {
                event.sender.send("export:encodeProgress", { encodedFrame });
              } catch {
                // renderer may have been destroyed — ignore
              }
            }
          });

          ff.on("close", (code) => {
            if (code === 0) {
              resolve();
            } else {
              reject(new Error(`FFmpeg exited with code ${code}`));
            }
          });

          ff.on("error", (err) => {
            reject(new Error(`Failed to spawn FFmpeg: ${err.message}`));
          });
        });

        // ── 5. Read output MP4 ─────────────────────────────────────────────
        const mp4Buffer = fs.readFileSync(outputPath);
        const mp4: ArrayBuffer = mp4Buffer.buffer.slice(
          mp4Buffer.byteOffset,
          mp4Buffer.byteOffset + mp4Buffer.byteLength
        ) as ArrayBuffer;

        return {
          mp4,
          fileSizeBytes: mp4Buffer.byteLength,
          durationMs: Date.now() - startMs,
        };
      } finally {
        // ── 6. Cleanup temp files ──────────────────────────────────────────
        try { fs.unlinkSync(rawPath); } catch { /* ignore */ }
        try { fs.unlinkSync(audioPath); } catch { /* ignore */ }
        try { fs.unlinkSync(outputPath); } catch { /* ignore */ }
        try { fs.rmdirSync(tmpDir); } catch { /* ignore */ }
      }
    }
  );
}
