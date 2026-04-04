/**
 * ffmpegExport.ts
 *
 * Canvas → Raw RGBA frames → FFmpeg → MP4
 *
 * Two backends depending on the runtime environment:
 *
 *   Electron (native):
 *     Raw RGBA frames are sent over IPC to the Electron main process, which
 *     runs ffmpeg-static natively.  No "Failed to fetch" / CDN dependency.
 *
 *   Web (WASM):
 *     Raw RGBA frames are written to the FFmpeg.wasm virtual FS and encoded
 *     in-process.  Unchanged from the original implementation.
 *
 * Flow (both backends):
 *   1. Seek video frame-by-frame at target FPS
 *   2. Draw each composited frame onto canvas (cursor + zoom)
 *   3. Extract raw RGBA pixel data via getImageData()
 *   4. Concatenate all frames into a single Uint8Array buffer
 *   5. Send/write buffer to FFmpeg (native IPC OR WASM FS)
 *   6. Encode as libx264 MP4
 *   7. Return the final MP4 blob
 */

import { FFmpeg } from "@ffmpeg/ffmpeg";
import { toBlobURL } from "@ffmpeg/util";
import type { CursorDataset } from "./nativeBridge";
import type { ZoomKeyframe } from "./zoomKeyframes";
import {
  drawCompositeFrame,
  type ExportCompositorOptions,
  type ExportProgress,
} from "./videoExportCompositor";
import {
  legacyEventsToReplay,
  type CursorReplayEvent,
} from "./cursorReplay";
import { isElectron, nativeBridge } from "./nativeBridge";

// ─────────────────────────────────────────────────────────────────────────────
// Singleton FFmpeg instance — loaded once, reused
// ─────────────────────────────────────────────────────────────────────────────

let _ffmpeg: FFmpeg | null = null;
let _ffmpegLoading: Promise<FFmpeg> | null = null;

/**
 * Load and return the FFmpeg.wasm instance.
 * Uses multi-threaded core if SharedArrayBuffer is available, otherwise single-threaded.
 */
async function getFFmpeg(): Promise<FFmpeg> {
  if (_ffmpeg) return _ffmpeg;
  if (_ffmpegLoading) return _ffmpegLoading;

  _ffmpegLoading = (async () => {
    const ff = new FFmpeg();

    const canUseSharedArrayBuffer =
      typeof SharedArrayBuffer !== "undefined" &&
      typeof crossOriginIsolated !== "undefined" &&
      crossOriginIsolated;

    const baseURL = canUseSharedArrayBuffer
      ? "https://unpkg.com/@ffmpeg/core-mt@0.12.6/dist/esm"
      : "https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm";

    await ff.load({
      coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, "text/javascript"),
      wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, "application/wasm"),
      ...(canUseSharedArrayBuffer
        ? {
            workerURL: await toBlobURL(
              `${baseURL}/ffmpeg-core.worker.js`,
              "text/javascript"
            ),
          }
        : {}),
    });

    _ffmpeg = ff;
    return ff;
  })();

  return _ffmpegLoading;
}

// ─────────────────────────────────────────────────────────────────────────────
// Cursor bitmap cache
// ─────────────────────────────────────────────────────────────────────────────

const CURSOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="white" stroke="black" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
  <path d="M4 4l7.07 17 2.51-7.39L21 11.07z"/>
</svg>`;

let _cursorBitmap: ImageBitmap | null = null;

async function getCursorBitmap(): Promise<ImageBitmap | null> {
  if (_cursorBitmap) return _cursorBitmap;
  try {
    const blob = new Blob([CURSOR_SVG], { type: "image/svg+xml" });
    _cursorBitmap = await createImageBitmap(blob);
    return _cursorBitmap;
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Quality presets
// ─────────────────────────────────────────────────────────────────────────────

export type FFmpegQualityPreset = "high" | "medium" | "low";

const QUALITY_SETTINGS: Record<
  FFmpegQualityPreset,
  { crf: number; preset: string }
> = {
  high:   { crf: 16, preset: "slow" },
  medium: { crf: 20, preset: "medium" },
  low:    { crf: 23, preset: "fast" },
};

// ─────────────────────────────────────────────────────────────────────────────
// Main export function
// ─────────────────────────────────────────────────────────────────────────────

export interface FFmpegExportOptions extends ExportCompositorOptions {
  quality?: FFmpegQualityPreset;
  /** Called when FFmpeg is loading (before rendering begins) */
  onFFmpegLoad?: () => void;
  /**
   * Optional: the original recorded blob (WebM with audio track).
   * When provided, the audio track from this blob is muxed into the
   * final MP4 output so the export includes microphone/system audio.
   */
  audioSourceBlob?: Blob | null;
}

export interface FFmpegExportResult {
  blob: Blob;
  mimeType: "video/mp4";
  durationMs: number;
  fileSizeBytes: number;
}

/**
 * Export a composited video.
 *
 * In Electron: raw RGBA frames are sent via IPC to the main process where
 *   ffmpeg-static encodes them natively. No CDN fetch, works offline.
 *
 * In web: falls back to FFmpeg.wasm (original behaviour).
 */
export async function exportWithFFmpeg(
  videoElement: HTMLVideoElement,
  dataset: CursorDataset,
  keyframes: ZoomKeyframe[],
  opts: FFmpegExportOptions = {},
  onProgress?: (p: ExportProgress) => void,
  signal?: AbortSignal
): Promise<FFmpegExportResult> {
  const options: Required<ExportCompositorOptions> = {
    width: opts.width ?? 1280,
    height: opts.height ?? 720,
    fps: opts.fps ?? 30,
    cursorSizeFraction: opts.cursorSizeFraction ?? 0.025,
    showClickRipple: opts.showClickRipple ?? true,
    backgroundPadding: opts.backgroundPadding ?? 0,
    backgroundColor: opts.backgroundColor ?? "#000000",
    borderRadius: opts.borderRadius ?? 0,
  };

  const quality = opts.quality ?? "high";
  const { crf, preset } = QUALITY_SETTINGS[quality];
  const { width: cw, height: ch, fps } = options;
  const audioSourceBlob = opts.audioSourceBlob ?? null;
  const startMs = Date.now();

  // ── Abort guard ─────────────────────────────────────────────────────────
  const checkAbort = () => {
    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }
  };

  // ── Prepare canvas + cursor ──────────────────────────────────────────────
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  // willReadFrequently=true is critical: hints browser to optimise for getImageData()
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error("Failed to get 2D context for FFmpeg export");

  const cursorBitmap = await getCursorBitmap();
  checkAbort();

  // ── Convert cursor events ────────────────────────────────────────────────
  const cursorEvents: CursorReplayEvent[] = legacyEventsToReplay(
    dataset.samples.map((s) => ({ t: s.t, x: s.x, y: s.y, click: s.click }))
  );

  // ── Seek and render frames → accumulate raw RGBA ─────────────────────────
  const duration = videoElement.duration || dataset.duration;
  const totalFrames = Math.ceil(duration * fps);
  const frameInterval = 1 / fps;

  // RGBA = 4 bytes per pixel — pre-allocate the full frame buffer up-front
  const bytesPerFrame = cw * ch * 4;
  const rawBuffer = new Uint8Array(totalFrames * bytesPerFrame);

  // Ensure video is at beginning and paused
  videoElement.pause();
  videoElement.currentTime = 0;

  // Wait until ready
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Video seek timeout")), 10000);
    const onReady = () => { clearTimeout(timeout); resolve(); };
    if (videoElement.readyState >= 2) {
      onReady();
    } else {
      videoElement.addEventListener("canplay", onReady, { once: true });
      videoElement.addEventListener("error", () => reject(new Error("Video error")), { once: true });
    }
  });

  checkAbort();

  let prevTime = -1;

  for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
    checkAbort();

    const targetTime = frameIndex * frameInterval;

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => resolve(), 500); // soft timeout — still proceed
      if (Math.abs(videoElement.currentTime - targetTime) < 0.001) {
        clearTimeout(timeout);
        resolve();
        return;
      }
      videoElement.currentTime = targetTime;
      videoElement.addEventListener(
        "seeked",
        () => { clearTimeout(timeout); resolve(); },
        { once: true }
      );
      videoElement.addEventListener(
        "error",
        () => { clearTimeout(timeout); reject(new Error(`Video seek error at frame ${frameIndex}`)); },
        { once: true }
      );
    });

    // Draw composited frame (cursor + zoom applied)
    drawCompositeFrame(
      ctx,
      videoElement,
      cursorEvents,
      keyframes,
      targetTime,
      prevTime,
      cursorBitmap,
      options,
      cw,
      ch
    );
    prevTime = targetTime;

    const imageData = ctx.getImageData(0, 0, cw, ch);
    rawBuffer.set(imageData.data, frameIndex * bytesPerFrame);

    // Report frame capture progress (0–80%)
    const percentComplete = ((frameIndex + 1) / totalFrames) * 80;
    const elapsedMs = Date.now() - startMs;
    const estimatedRemainingMs =
      percentComplete > 0
        ? (elapsedMs / percentComplete) * (100 - percentComplete)
        : 0;

    onProgress?.({
      currentFrame: frameIndex + 1,
      totalFrames,
      percentComplete,
      elapsedMs,
      estimatedRemainingMs,
    });
  }

  checkAbort();

  onProgress?.({
    currentFrame: totalFrames,
    totalFrames,
    percentComplete: 80,
    elapsedMs: Date.now() - startMs,
    estimatedRemainingMs: 5000,
  });

  // ── Branch: Electron (native) vs Web (WASM) ──────────────────────────────

  if (isElectron() && nativeBridge.canEncodeNative()) {
    // ──────────────────────────────────────────────────────────────────────
    // ELECTRON PATH — native ffmpeg-static in the main process
    // ✅ No "Failed to fetch"  ✅ Works offline  ✅ Much faster
    // ──────────────────────────────────────────────────────────────────────
    let audioSource: ArrayBuffer | null = null;
    if (audioSourceBlob && audioSourceBlob.size > 0) {
      try {
        audioSource = await audioSourceBlob.arrayBuffer();
      } catch (err) {
        console.warn("[FFmpegExport] Failed to read audio blob for native encode:", err);
      }
    }

    const result = await nativeBridge.encodeNative(
      {
        rawFrames: rawBuffer.buffer.slice(
          rawBuffer.byteOffset,
          rawBuffer.byteOffset + rawBuffer.byteLength
        ) as ArrayBuffer,
        width: cw,
        height: ch,
        fps,
        audioSource,
        crf,
        preset,
      },
      (encodedFrame) => {
        const pct = 80 + (encodedFrame / totalFrames) * 20;
        onProgress?.({
          currentFrame: encodedFrame,
          totalFrames,
          percentComplete: Math.min(99, pct),
          elapsedMs: Date.now() - startMs,
          estimatedRemainingMs: 1000,
        });
      }
    );

    checkAbort();

    const mp4BlobNative = new Blob([result.mp4], { type: "video/mp4" });

    onProgress?.({
      currentFrame: totalFrames,
      totalFrames,
      percentComplete: 100,
      elapsedMs: Date.now() - startMs,
      estimatedRemainingMs: 0,
    });

    return {
      blob: mp4BlobNative,
      mimeType: "video/mp4",
      durationMs: Date.now() - startMs,
      fileSizeBytes: mp4BlobNative.size,
    };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // WEB PATH — FFmpeg.wasm (unchanged from original implementation)
  // ──────────────────────────────────────────────────────────────────────────
  opts.onFFmpegLoad?.();
  const ff = await getFFmpeg();
  checkAbort();

  // Write raw frame buffer to FFmpeg FS (single write)
  await ff.writeFile("rawframes.bin", rawBuffer);
  checkAbort();

  // Write audio source if available
  let hasAudio = false;
  if (audioSourceBlob && audioSourceBlob.size > 0) {
    try {
      const audioArrayBuffer = await audioSourceBlob.arrayBuffer();
      await ff.writeFile("audio_source.webm", new Uint8Array(audioArrayBuffer));
      hasAudio = true;
    } catch (err) {
      console.warn("[FFmpegExport] Failed to write audio source:", err);
    }
  }

  ff.on("log", ({ message }) => {
    const match = message.match(/frame=\s*(\d+)/);
    if (match) {
      const encodedFrame = parseInt(match[1], 10);
      const pct = 80 + (encodedFrame / totalFrames) * 20;
      onProgress?.({
        currentFrame: encodedFrame,
        totalFrames,
        percentComplete: Math.min(99, pct),
        elapsedMs: Date.now() - startMs,
        estimatedRemainingMs: 1000,
      });
    }
  });

  await ff.exec([
    // Input 0: raw RGBA frames
    "-f",            "rawvideo",
    "-pixel_format", "rgba",
    "-video_size",   `${cw}x${ch}`,
    "-framerate",    String(fps),
    "-i",            "rawframes.bin",

    // Input 1: audio source (original recorded WebM, if available)
    ...(hasAudio ? ["-i", "audio_source.webm"] : []),

    // 🔥 High-quality lanczos scaling
    "-vf",        `scale=${cw}:${ch}:flags=lanczos`,

    // Output encoding — high quality
    "-c:v",       "libx264",
    "-preset",    preset,
    "-crf",       String(crf),
    "-pix_fmt",   "yuv420p",
    "-profile:v", "high",
    "-level",     "4.2",

    // Audio encoding (only when audio input is present)
    ...(hasAudio
      ? ["-c:a", "aac", "-b:a", "128k", "-shortest"]
      : []),

    "-movflags",  "+faststart",
    "output.mp4",
  ]);

  checkAbort();

  const mp4Data = await ff.readFile("output.mp4") as Uint8Array;
  const mp4Blob = new Blob([mp4Data], { type: "video/mp4" });

  // Cleanup FFmpeg FS
  try {
    await ff.deleteFile("rawframes.bin");
    await ff.deleteFile("output.mp4");
    if (hasAudio) await ff.deleteFile("audio_source.webm");
  } catch {
    // Non-fatal cleanup — ignore
  }

  onProgress?.({
    currentFrame: totalFrames,
    totalFrames,
    percentComplete: 100,
    elapsedMs: Date.now() - startMs,
    estimatedRemainingMs: 0,
  });

  return {
    blob: mp4Blob,
    mimeType: "video/mp4",
    durationMs: Date.now() - startMs,
    fileSizeBytes: mp4Blob.size,
  };
}

/**
 * Preload FFmpeg.wasm in the background so the first web export is faster.
 * No-op in Electron (native FFmpeg needs no preloading).
 */
export function preloadFFmpeg(): void {
  if (isElectron()) return; // native path — no preload needed
  getFFmpeg().catch(() => {
    // Silent fail — will retry on next export
  });
}
