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

import { ipcMain, app } from "electron";
import { spawn, ChildProcessWithoutNullStreams } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";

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

// Safety check — fail fast with a clear message instead of cryptic ENOENT
if (!fs.existsSync(ffmpegPath)) {
  throw new Error(
    `[FFmpeg] Binary not found at resolved path: "${ffmpegPath}". ` +
    (app.isPackaged
      ? "Ensure electron-builder extraResources is configured correctly."
      : "Try reinstalling ffmpeg-static: npm install ffmpeg-static")
  );
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface StartEncodingPayload {
  width: number;
  height: number;
  fps: number;
  /** CRF for libx264 (lower = higher quality). Default 14. */
  crf?: number;
  /** libx264 preset string. Default "medium". */
  preset?: string;
  /** Optional: raw bytes of the audio source (e.g. WebM blob) */
  audioSource?: ArrayBuffer | null;
  /** Trim offset in source-audio seconds before encoding. */
  audioStartTime?: number;
  /** Trim duration in source-audio seconds before encoding. */
  audioDuration?: number;
  /** Playback multiplier for speed-adjusted exports. */
  playbackRate?: number;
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
  /** True while FFmpeg stdin is open and accepting frames */
  isEncoding: boolean;
  /** True once finishEncoding() has been called — prevents double-finish */
  finished: boolean;
  /** Resolves/rejects when the FFmpeg process exits */
  exitPromise: Promise<void>;
}

// Key: WebContents id → active session
const _sessions = new Map<number, EncoderSession>();

function buildAtempoFilter(playbackRate: number): string {
  const safeRate = Number.isFinite(playbackRate) && playbackRate > 0
    ? playbackRate
    : 1;
  const filters: string[] = [];
  let remaining = safeRate;

  while (remaining > 2 + 0.0001) {
    filters.push("atempo=2");
    remaining /= 2;
  }

  while (remaining < 0.5 - 0.0001) {
    filters.push("atempo=0.5");
    remaining /= 0.5;
  }

  filters.push(`atempo=${remaining.toFixed(4)}`);
  return filters.join(",");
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
        _sessions.delete(senderId);
      }

      const {
        width,
        height,
        fps,
        crf = 14,
        preset = "medium",
        audioSource = null,
        audioStartTime = 0,
        audioDuration = 0,
        playbackRate = 1,
      } = payload;

      const tmpDir  = await fs.promises.mkdtemp(path.join(os.tmpdir(), "screenstudio-"));
      const outputPath = path.join(tmpDir, "output.mp4");
      let audioPath: string | null = null;

      // Write audio source now if provided so FFmpeg can read it later
      const hasAudio = audioSource != null && (audioSource as ArrayBuffer).byteLength > 0;
      if (hasAudio) {
        audioPath = path.join(tmpDir, "audio_source.webm");
        await fs.promises.writeFile(audioPath, Buffer.from(audioSource as ArrayBuffer));
      }
      const safePlaybackRate =
        Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
      const safeAudioStartTime =
        Number.isFinite(audioStartTime) && audioStartTime > 0 ? audioStartTime : 0;
      const safeAudioDuration =
        Number.isFinite(audioDuration) && audioDuration > 0 ? audioDuration : 0;

      const args: string[] = [
        "-y",
        // Input 0: raw RGB24 frames via stdin (pipe:0)
        "-f",            "rawvideo",
        "-pixel_format", "rgb24",
        "-video_size",   `${width}x${height}`,
        "-framerate",    String(fps),
        "-i",            "pipe:0",

        // Input 1: audio (optional)
        ...(hasAudio && audioPath
          ? [
              "-ss",
              String(safeAudioStartTime),
              ...(safeAudioDuration > 0 ? ["-t", String(safeAudioDuration)] : []),
              "-i",
              audioPath,
            ]
          : []),

        // Video encoding — high quality H.264
        "-c:v",       "libx264",
        "-preset",    preset,
        "-crf",       String(crf),
        "-pix_fmt",   "yuv420p",
        "-profile:v", "high",
        "-level",     "4.2",

        // Audio (when available)
        ...(hasAudio
          ? [
              ...(Math.abs(safePlaybackRate - 1) > 0.0001
                ? ["-filter:a", buildAtempoFilter(safePlaybackRate)]
                : []),
              "-c:a",
              "aac",
              "-b:a",
              "128k",
              "-shortest",
            ]
          : []),

        "-movflags", "+faststart",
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
        isEncoding: true,
        finished: false,
        exitPromise,
      };

      // ── Lifecycle guards: flip isEncoding off when process dies ──────────
      ff.on("close", (code) => {
        console.log(`[FFmpeg] exited with code: ${code}`);
        session.isEncoding = false;
      });

      ff.on("error", (err) => {
        console.error(`[FFmpeg] Process error:`, err);
        session.isEncoding = false;
      });

      // Passthrough stderr for debugging + encode-progress events
      ff.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString();
        const match = text.match(/frame=\s*(\d+)/);
        if (match) {
          const encodedFrame = parseInt(match[1], 10);
          try {
            event.sender.send("export:encodeProgress", { encodedFrame });
          } catch { /* renderer destroyed — ignore */ }
        }
      });

      _sessions.set(senderId, session);

      console.log(`[Export] startEncoding — ${width}x${height} @ ${fps}fps, CRF=${crf}, preset=${preset}`);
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
        _sessions.delete(senderId);
      }

      const {
        width,
        height,
        fps,
        audioSource = null,
        audioStartTime = 0,
        audioDuration = 0,
        playbackRate = 1,
      } = payload;

      const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "screenstudio-"));
      const outputPath = path.join(tmpDir, "output.mp4");
      let audioPath: string | null = null;

      const hasAudio = audioSource != null && (audioSource as ArrayBuffer).byteLength > 0;
      if (hasAudio) {
        audioPath = path.join(tmpDir, "audio_source.webm");
        await fs.promises.writeFile(audioPath, Buffer.from(audioSource as ArrayBuffer));
      }

      const safePlaybackRate =
        Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
      const safeAudioStartTime =
        Number.isFinite(audioStartTime) && audioStartTime > 0 ? audioStartTime : 0;
      const safeAudioDuration =
        Number.isFinite(audioDuration) && audioDuration > 0 ? audioDuration : 0;

      const args: string[] = [
        "-y",
        "-f", "h264",
        "-framerate", String(fps),
        "-i", "pipe:0",

        ...(hasAudio && audioPath
          ? [
              "-ss",
              String(safeAudioStartTime),
              ...(safeAudioDuration > 0 ? ["-t", String(safeAudioDuration)] : []),
              "-i",
              audioPath,
            ]
          : []),

        "-c:v", "copy",
        "-r", String(fps),

        ...(hasAudio
          ? [
              ...(Math.abs(safePlaybackRate - 1) > 0.0001
                ? ["-filter:a", buildAtempoFilter(safePlaybackRate)]
                : []),
              "-c:a",
              "aac",
              "-b:a",
              "128k",
              "-shortest",
            ]
          : []),

        "-movflags", "+faststart",
        outputPath,
      ];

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
        isEncoding: true,
        finished: false,
        exitPromise,
      };

      ff.on("close", (code) => {
        console.log(`[FFmpeg] encoded-video mux exited with code: ${code}`);
        session.isEncoding = false;
      });

      ff.on("error", (err) => {
        console.error("[FFmpeg] Encoded-video mux process error:", err);
        session.isEncoding = false;
      });

      ff.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString();
        console.log("[FFmpeg STDERR]:", text.trimEnd());

        const match = text.match(/frame=\s*(\d+)/);
        if (match) {
          const encodedFrame = parseInt(match[1], 10);
          try {
            event.sender.send("export:encodeProgress", { encodedFrame });
          } catch { /* renderer destroyed - ignore */ }
        }
      });

      _sessions.set(senderId, session);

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

        // Read output MP4
        const mp4Buffer = await fs.promises.readFile(outputPath);
        const mp4: ArrayBuffer = mp4Buffer.buffer.slice(
          mp4Buffer.byteOffset,
          mp4Buffer.byteOffset + mp4Buffer.byteLength
        ) as ArrayBuffer;

        console.log(`[Export] finishEncoding — done, ${(mp4Buffer.byteLength / 1024 / 1024).toFixed(1)} MB in ${Date.now() - startMs}ms`);

        return {
          mp4,
          fileSizeBytes: mp4Buffer.byteLength,
          durationMs: Date.now() - startMs,
        };
      } finally {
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

        // Cleanup
        try { fs.unlinkSync(session.outputPath); } catch { /* ignore */ }
        if (session.audioPath) { try { fs.unlinkSync(session.audioPath); } catch { /* ignore */ } }
        try { fs.rmdirSync(session.tmpDir); } catch { /* ignore */ }
      }
      return { ok: true };
    }
  );

}
