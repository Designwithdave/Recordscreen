/**
 * ffmpegExport.ts
 *
 * Two export strategies:
 *
 *   1. Stream-based (PRIMARY — web):
 *      Canvas → captureStream() → MediaRecorder (VP9/WebM) → Blob
 *      ✅ True 1080p  ✅ Low RAM  ✅ No FFmpeg.wasm needed
 *
 *   2. Raw-frame (FALLBACK / Electron):
 *      Canvas → getImageData() → rawBuffer → FFmpeg (WASM or native IPC)
 *      Used when MediaRecorder is unavailable or running inside Electron.
 *
 * Flow (stream path):
 *   1. Create 1920×1080 canvas
 *   2. canvas.captureStream(fps) → MediaStream
 *   3. MediaRecorder encodes compressed WebM chunks in real-time
 *   4. Seek video frame-by-frame, drawCompositeFrame() onto canvas
 *   5. MediaRecorder.stop() → collect Blob chunks
 *   6. Return WebM Blob (or re-wrap as mp4 mime for compatibility)
 */

import { FFmpeg } from "@ffmpeg/ffmpeg";
import { toBlobURL } from "@ffmpeg/util";
import type { CursorDataset } from "./nativeBridge";
import type { ZoomKeyframe } from "./zoomKeyframes";
import { normalizeCardPanZoom } from "./cardPanZoom";
import {
  drawCompositeFrame,
  setupExportContext,
  type ExportCompositorOptions,
  type ExportProgress,
  preloadCursorBitmapsForExport,
  getCachedCursorBitmap,
  preloadPackCursorBitmaps,
  getCachedPackCursorBitmap,
} from "./videoExportCompositor";
import { cutoutMaskFor } from "./cutoutMask";
import {
  legacyEventsToReplay,
  type CursorReplayEvent,
} from "./cursorReplay";
import { isElectron, nativeBridge, type NativeEncodeResult } from "./nativeBridge";
import { exportVideoWithWorkerEngine } from "../export-engine/exportEngine";
import { EXPORT_QUALITY_CRF } from "./exportQuality";

// ─────────────────────────────────────────────────────────────────────────────
// Cursor smoothing helper — shared by every export path that does not go
// through the worker engine (web fallback + non-native Electron fallback).
// Mirrors the smoothing step performed inside exportEngine.ts for the native
// worker path so preview == export regardless of pipeline.
// ─────────────────────────────────────────────────────────────────────────────

function buildRawCursorEvents(dataset: CursorDataset): CursorReplayEvent[] {
  const rawPoints = dataset.samples.map((sample) => ({
    t: sample.t,
    x: sample.x,
    y: sample.y,
    click: sample.click,
    cursorType: sample.cursorType,
  }));
  return legacyEventsToReplay(rawPoints);
}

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
// Cursor bitmap cache — uses the new cursor magnification system
// ─────────────────────────────────────────────────────────────────────────────

let _cursorBitmap: ImageBitmap | null = null;

async function getCursorBitmap(): Promise<ImageBitmap | null> {
  if (_cursorBitmap) return _cursorBitmap;
  try {
    await preloadCursorBitmapsForExport();
    _cursorBitmap = getCachedCursorBitmap("default");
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
  high:   { crf: EXPORT_QUALITY_CRF.high, preset: "medium" }, // Shader gradients benefit from the slower high-quality encode
  medium: { crf: EXPORT_QUALITY_CRF.medium, preset: "veryfast" }, // was: crf:18, preset:"medium"
  low:    { crf: EXPORT_QUALITY_CRF.low, preset: "ultrafast" }, // was: crf:23, preset:"fast"
};

// ─────────────────────────────────────────────────────────────────────────────
// Dimension & FPS safety helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Hard resolution ceiling for the RAW-FRAME path (getImageData → FFmpeg).
 * The stream path (captureStream) can handle 1920×1080 without OOM.
 */
export const MAX_EXPORT_WIDTH  = 1920;
export const MAX_EXPORT_HEIGHT = 1080;

/** Target resolution for the stream-based export path. */
export const STREAM_EXPORT_WIDTH  = 1920;
export const STREAM_EXPORT_HEIGHT = 1080;

/**
 * Scales `width × height` down so that neither axis exceeds the hard cap,
 * preserving aspect ratio. Returns integer-floored values.
 *
 * @throws never — always returns a valid pair (falls back to 1280×720).
 */
export function clampDimensions(
  width:  number,
  height: number
): { width: number; height: number } {
  if (!isFinite(width) || !isFinite(height) || width <= 0 || height <= 0) {
    return { width: MAX_EXPORT_WIDTH, height: MAX_EXPORT_HEIGHT };
  }

  let w = width;
  let h = height;

  if (w > MAX_EXPORT_WIDTH) {
    const ratio = MAX_EXPORT_WIDTH / w;
    w = MAX_EXPORT_WIDTH;
    h = h * ratio;
  }

  if (h > MAX_EXPORT_HEIGHT) {
    const ratio = MAX_EXPORT_HEIGHT / h;
    h = MAX_EXPORT_HEIGHT;
    w = w * ratio;
  }

  const clamped = {
    width:  Math.max(1, Math.floor(w)),
    height: Math.max(1, Math.floor(h)),
  };

  // Buffer size guard — should be unreachable after clamping but keeps things safe
  const bufferSize = clamped.width * clamped.height * 4;
  if (bufferSize > 20_000_000) {
    console.error(
      `[FFmpegExport] clampDimensions: buffer size ${bufferSize} still too large after clamp — forcing 1280×720`
    );
    return { width: MAX_EXPORT_WIDTH, height: MAX_EXPORT_HEIGHT };
  }

  return clamped;
}

function getSafeFrameCount(
  rawDuration: number | undefined,
  rawFps: number | undefined,
  context: string,
  zoom: number
): number {
  const duration = Number(rawDuration) || 0;
  const fps = Number(rawFps) || 30;
  // Keep the frame count bounded by JS' exact-integer range.  Long recordings
  // can legitimately contain hundreds of thousands of frames; silently
  // overflowing here makes the encoder wait forever or produces a truncated
  // file.
  const rawFrameCount = (duration || 0) * (fps || 0);
  if (!Number.isFinite(rawFrameCount) || rawFrameCount > Number.MAX_SAFE_INTEGER) {
    console.error(`[${context}] Frame count exceeds the safe encoder range:`, rawFrameCount);
    return 0;
  }
  const totalFrames = Math.floor(rawFrameCount);
  console.log(`[${context}] frame calculation`, {
    duration,
    fps,
    zoom,
    timelineLength: totalFrames,
  });
  if (totalFrames <= 0) {
    console.warn(`[${context}] Invalid frames:`, { duration, fps });
    return 0;
  }
  return totalFrames;
}

function createSafeUint8Array(length: number, context: string): Uint8Array {
  const safeLength = Math.floor(Number(length));
  if (!Number.isFinite(safeLength) || safeLength <= 0) {
    console.error(`[${context}] Invalid array length:`, length);
    return new Uint8Array(0);
  }
  return new Uint8Array(safeLength);
}

/**
 * Returns safe, integer-floored dimensions clamped to the hard resolution cap.
 * Falls back to 1280×720 if either value is missing, zero, or non-finite.
 */
function getSafeDimensions(
  w: number | undefined,
  h: number | undefined
): { width: number; height: number } {
  if (
    !w || !h ||
    !isFinite(w) || !isFinite(h) ||
    w <= 0 || h <= 0
  ) {
    console.warn(
      `[FFmpegExport] Invalid dimensions (${w}×${h}) — falling back to 1280×720`
    );
    return { width: MAX_EXPORT_WIDTH, height: MAX_EXPORT_HEIGHT };
  }
  // Apply hard cap — prevents OOM for 4K/original sources
  const clamped = clampDimensions(w, h);
  if (clamped.width !== Math.floor(w) || clamped.height !== Math.floor(h)) {
    console.warn(
      `[FFmpegExport] Dimensions clamped from ${Math.floor(w)}×${Math.floor(h)} → ${clamped.width}×${clamped.height}`
    );
  }
  return clamped;
}

/**
 * Returns a safe FPS value. Falls back to 30 if the value is missing,
 * zero, negative, or non-finite.
 */
function getSafeFps(fps: number | undefined): number {
  if (!fps || fps <= 0 || !isFinite(fps)) {
    console.warn(`[FFmpegExport] Invalid FPS (${fps}) — falling back to 30`);
    return 30;
  }
  return Math.floor(fps);
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function getFinitePositiveNumber(value: number | null | undefined): number | null {
  const safeValue = Number(value);
  return Number.isFinite(safeValue) && safeValue > 0 ? safeValue : null;
}

function getMaxFiniteNumber(
  ...values: Array<number | null | undefined>
): number | null {
  let maxValue: number | null = null;

  for (const value of values) {
    const safeValue = getFinitePositiveNumber(value);
    if (safeValue === null) continue;
    maxValue = maxValue === null ? safeValue : Math.max(maxValue, safeValue);
  }

  return maxValue;
}

function getCursorDatasetDuration(dataset: CursorDataset): number | null {
  const lastSample = dataset.samples[dataset.samples.length - 1];
  const lastClick = dataset.clicks[dataset.clicks.length - 1];
  const lastScroll = dataset.scrolls[dataset.scrolls.length - 1];

  return getMaxFiniteNumber(
    dataset.duration,
    lastSample?.t,
    lastClick?.t,
    lastScroll?.t,
  );
}

function getZoomKeyframeEndTime(keyframes: ZoomKeyframe[]): number | null {
  return getMaxFiniteNumber(
    ...keyframes.map((keyframe) => {
      const time = getFinitePositiveNumber(keyframe.time) ?? 0;
      const duration = getFinitePositiveNumber(keyframe.duration) ?? 0;
      return time + duration;
    }),
  );
}

function getCameraKeyframeEndTime(
  keyframes: ExportCompositorOptions["cameraKeyframes"] | undefined
): number | null {
  return getMaxFiniteNumber(...(keyframes ?? []).map((keyframe) => keyframe.time));
}

function resolveExportDuration(
  videoElement: HTMLVideoElement,
  dataset: CursorDataset,
  keyframes: ZoomKeyframe[],
  options: Pick<
    Required<ExportCompositorOptions>,
    "endTime" | "cameraEndTime" | "cameraKeyframes"
  >
): number | null {
  const mediaDuration = getFinitePositiveNumber(videoElement.duration);
  if (mediaDuration !== null) {
    // The media stream is authoritative. Telemetry and timeline metadata can
    // outlive the encoded track (especially after a long recording is paused
    // or trimmed); using them to extend duration causes seeks past EOF and a
    // long tail of black frames.
    return mediaDuration;
  }

  return getMaxFiniteNumber(
    getCursorDatasetDuration(dataset),
    options.endTime,
    options.cameraEndTime,
    getZoomKeyframeEndTime(keyframes),
    getCameraKeyframeEndTime(options.cameraKeyframes),
  );
}

function getClipWindow(
  rawDuration: number,
  startTime?: number,
  endTime?: number
): { start: number; end: number; duration: number } {
  const safeDuration = Number(rawDuration) || 0;
  const start = clampNumber(startTime ?? 0, 0, safeDuration);
  const end = clampNumber(
    endTime ?? safeDuration,
    Math.min(safeDuration, start + 0.05),
    safeDuration
  );

  return {
    start,
    end,
    duration: Math.max(0.05, end - start),
  };
}

function buildAtempoFilter(playbackRate: number): string {
  const safeRate = clampNumber(playbackRate, 0.25, 4);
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

async function waitForMediaTime(
  media: HTMLMediaElement,
  targetTime: number
): Promise<void> {
  if (Math.abs(media.currentTime - targetTime) < 0.001) return;

  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => resolve(), 200);
    const onSeeked = () => {
      clearTimeout(timeout);
      resolve();
    };

    media.addEventListener("seeked", onSeeked, { once: true });
    media.currentTime = targetTime;
  });
}

/**
 * Safely captures a frame from a canvas context.
 * Returns null if the frame data is empty or the call throws.
 */
function getSafeFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): ImageData | null {
  try {
    const frame = ctx.getImageData(0, 0, width, height);
    if (!frame || !frame.data || frame.data.length === 0) return null;
    const expected = width * height * 4;
    if (!isFinite(expected) || expected <= 0 || frame.data.length !== expected) {
      console.error(`[FFmpegExport] Unexpected frame data length: ${frame.data.length} (expected ${expected})`);
      return null;
    }
    return frame;
  } catch (err) {
    console.error("[FFmpegExport] Frame capture failed:", err);
    return null;
  }
}

/** Numeric aspect ratios for every supported key. */
const ASPECT_RATIO_MAP: Record<string, number> = {
  "16:9":  16 / 9,
  "9:16":  9  / 16,
  "1:1":   1,
  "4:3":   4  / 3,
  "21:9":  21 / 9,
  "native": 16 / 9, // treated as 16:9 in pixel-exact exports
};

/**
 * Returns a safe, finite, positive aspect ratio number.
 * Falls back to 16/9 if the key is unknown or the computed value is invalid.
 */
export function getSafeRatio(ratioKey: string | undefined): number {
  if (!ratioKey) return 16 / 9;
  const ratio = ASPECT_RATIO_MAP[ratioKey];
  if (!ratio || !isFinite(ratio) || ratio <= 0) {
    console.warn(`[AspectRatio] Unknown/invalid ratio key "${ratioKey}" — falling back to 16:9`);
    return 16 / 9;
  }
  return ratio;
}

/**
 * Given a container box and an aspect-ratio key, returns integer-floored
 * pixel dimensions that fit inside the container while honouring the ratio.
 * Falls back to 1280×720 if inputs are invalid.
 */
export function getSafeAspectDimensions(
  containerWidth:  number | undefined,
  containerHeight: number | undefined,
  ratioKey: string | undefined
): { width: number; height: number } {
  const FALLBACK = { width: 1280, height: 720 };

  const cw = containerWidth  ?? 0;
  const ch = containerHeight ?? 0;
  if (!isFinite(cw) || cw <= 0 || !isFinite(ch) || ch <= 0) {
    console.warn(`[AspectRatio] Invalid container (${cw}×${ch}) — falling back to 1280×720`);
    return FALLBACK;
  }

  const ratio = getSafeRatio(ratioKey);
  // Prevent division by zero (ratio is already guaranteed > 0 by getSafeRatio)
  if (ratio === 0) return FALLBACK;

  let width  = cw;
  let height = width / ratio;

  if (height > ch) {
    height = ch;
    width  = height * ratio;
  }

  if (!isFinite(width)  || width  <= 0) width  = 1280;
  if (!isFinite(height) || height <= 0) height = 720;

  console.log("[AspectRatio] getSafeAspectDimensions:", {
    containerWidth: cw, containerHeight: ch,
    ratioKey, ratio,
    width: Math.floor(width), height: Math.floor(height),
  });

  return { width: Math.floor(width), height: Math.floor(height) };
}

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
  /**
   * The exact blob the screen <video> element was loaded from. When given,
   * export decodes it front-to-back with WebCodecs instead of playing the
   * element and waiting for each frame (the main export speed-up).
   */
  screenSourceBlob?: Blob | null;
  /** Same as screenSourceBlob, for the camera video. */
  cameraSourceBlob?: Blob | null;
  /** Playback multiplier for speed-adjusted exports. */
  playbackRate?: number;
}

export interface FFmpegExportResult {
  blob: Blob;
  mimeType: "video/mp4";
  durationMs: number;
  fileSizeBytes: number;
  /** Output length ÷ wall-clock export time (11 = 11× real time). */
  realtimeFactor?: number;
  /** How source frames were read: sequential decode (fast) or playback. */
  frameSource?: "decoder" | "playback";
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
  // ── Validate & sanitise dimensions / FPS ────────────────────────────────
  const { width: safeCW, height: safeCH } = getSafeDimensions(opts.width, opts.height);
  const safeFps = getSafeFps(opts.fps);

  const options: Required<ExportCompositorOptions> = {
    width: safeCW,
    height: safeCH,
    fps: safeFps,
    cursorSizeFraction: opts.cursorSizeFraction ?? 0.025,
    showClickRipple: opts.showClickRipple ?? true,
    scenePaddingPx: opts.scenePaddingPx ?? opts.backgroundPadding ?? 0,
    backgroundFill: opts.backgroundFill ?? {
      kind: "solid",
      color: opts.backgroundColor ?? "#000000",
    },
    backgroundMode: opts.backgroundMode ?? "color",
    shaderConfig: opts.shaderConfig,
    shaderBackgroundImage: opts.shaderBackgroundImage ?? null,
    shadowStrength: opts.shadowStrength ?? 0,
    backgroundPadding: opts.backgroundPadding ?? 0,
    backgroundColor: opts.backgroundColor ?? "#000000",
    borderRadius: opts.borderRadius ?? 0,
    startTime: opts.startTime ?? 0,
    endTime: opts.endTime ?? videoElement.duration,
    cameraStartTime: opts.cameraStartTime ?? 0,
    cameraEndTime: opts.cameraEndTime ?? videoElement.duration,
    cameraVideoElement: opts.cameraVideoElement ?? null,
    cameraKeyframes: opts.cameraKeyframes ?? [],
    cameraLayouts: opts.cameraLayouts ?? [],
    cameraStyle: opts.cameraStyle ?? {},
    includeCamera: opts.includeCamera ?? false,
    includeAudio: opts.includeAudio ?? true,
    cameraShape: opts.cameraShape ?? "circle",
    cameraFreeFloat: opts.cameraFreeFloat ?? false,
    cardPanZoom: normalizeCardPanZoom(opts.cardPanZoom),
    cursorSettings: opts.cursorSettings,
    cursorPackId: opts.cursorPackId,
    cameraMotionKeyframes: opts.cameraMotionKeyframes,
    zoomMotionBlur: opts.zoomMotionBlur ?? false,
    captions: opts.captions ?? null,
  }; const quality = opts.quality ?? "high";
  const { crf, preset } = QUALITY_SETTINGS[quality];
  const { width: cw, height: ch, fps } = options;
  const audioSourceBlob = opts.audioSourceBlob ?? null;
  const playbackRate = clampNumber(opts.playbackRate ?? 1, 0.25, 4);
  const startMs = Date.now();

  // ── Abort guard ─────────────────────────────────────────────────────────
  const checkAbort = () => {
    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }
  };

  // ── Determine pipeline: ALWAYS native in Electron ───────────────────────
  // ❌ NEVER use captureStream/MediaRecorder inside Electron
  // ✅ ALWAYS use frame-by-frame deterministic rendering → native FFmpeg
  const useNative = isElectron() && nativeBridge.canEncodeNative();

  // ── Prepare canvas + cursor ──────────────────────────────────────────────
  const { width: safeCanvasW, height: safeCanvasH } = clampDimensions(cw, ch);
  const bufferSize = safeCanvasW * safeCanvasH * 4;
  if (bufferSize > 20_000_000) {
    throw new Error(
      `[FFmpegExport] Frame too large: ${safeCanvasW}×${safeCanvasH} = ${bufferSize} bytes`
    );
  }
  const canvas = document.createElement("canvas");
  canvas.width  = safeCanvasW;
  canvas.height = safeCanvasH;
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error("Failed to get 2D context for FFmpeg export");
  // ✅ Set once before the render loop — never inside the loop
  setupExportContext(ctx, quality === "high" ? "high" : "medium");

  const cursorBitmap = await getCursorBitmap();

  if (opts.cursorPackId) {
    await preloadPackCursorBitmaps(opts.cursorPackId);
  }

  checkAbort();

  // ── Convert cursor events ────────────────────────────────────────────────
  const cursorEvents: CursorReplayEvent[] = buildRawCursorEvents(dataset);

  // Duration — frame-accurate
  const rawDuration = resolveExportDuration(videoElement, dataset, keyframes, options);

  if (rawDuration === null) {
    throw new Error(
      `[FFmpegExport] Cannot determine video duration (videoElement.duration=${videoElement.duration}, dataset.duration=${dataset.duration})`
    );
  }

  const duration = Number(rawDuration) || 0;
  const {
    start: sourceClipStart,
    end: sourceClipEnd,
    duration: sourceClipDuration,
  } =
    getClipWindow(duration, options.startTime, options.endTime);
  const exportDuration = Math.max(0.05, sourceClipDuration / playbackRate);
  // Frame-accurate total frames — use Math.round for exact timing
  const totalFrames = getSafeFrameCount(exportDuration, fps, "FFmpegExport", keyframes.length);
  if (totalFrames <= 0) {
    throw new Error("[FFmpegExport] Invalid frame count for export");
  }

  // The Electron path below is a streaming export: frames are rendered in
  // bounded batches and written directly to FFmpeg. Do not impose a
  // duration-based frame cap here; the old 9,000-frame guard rejected any
  // recording longer than ~5 minutes at 30 fps even though the native
  // encoder does not retain the rendered frames in memory.

  const frameInterval = 1 / fps; // EXACT per-frame time step — never wall-clock
  const bytesPerFrame = cw * ch * 4;

  console.log("[FFmpegExport] Export parameters:", {
    width: cw, height: ch, fps, duration: exportDuration, totalFrames,
    sourceClipStart,
    sourceClipEnd,
    playbackRate,
    pipeline: useNative ? "Electron native FFmpeg" : "Web WASM FFmpeg",
    totalMB: ((totalFrames * bytesPerFrame) / 1024 / 1024).toFixed(1) + " MB",
  });

  // Ensure video is at beginning and paused
  videoElement.pause();
  videoElement.currentTime = sourceClipStart;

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

  // ── ELECTRON PATH — native FFmpeg streaming (MANDATORY, no captureStream/MediaRecorder) ──
  if (useNative) {
    const nativeProgressStartedAt = Date.now();
    const nativeProgress = (data: { encodedFrame: number; outTimeMs: number; speed: number | null }) => {
      const percentComplete = exportDuration > 0
        ? Math.min(100, (data.outTimeMs / (exportDuration * 1000)) * 100)
        : Math.min(100, (data.encodedFrame / totalFrames) * 100);
      const remainingMediaMs = Math.max(0, exportDuration * 1000 - data.outTimeMs);
      onProgress?.({
        currentFrame: data.encodedFrame,
        totalFrames,
        percentComplete,
        ffmpegPercentComplete: percentComplete,
        elapsedMs: Date.now() - nativeProgressStartedAt,
        estimatedRemainingMs: data.speed && data.speed > 0 ? remainingMediaMs / data.speed : 0,
        ffmpegFrame: data.encodedFrame,
        outTimeMs: data.outTimeMs,
        speed: data.speed,
        phase: "encoding",
      });
    };
    nativeBridge.onEncodeProgress(nativeProgress);
    try {
      return await exportVideoWithWorkerEngine({
        videoElement,
        dataset,
        keyframes,
        options: {
          ...options,
          audioSourceBlob,
          width: Math.min(cw, 1920),
          height: Math.min(ch, 1080),
        },
        quality,
        totalFrames,
        fps,
        sourceClipStart,
        sourceClipDuration,
        playbackRate,
        onProgress: (progress) => onProgress?.({
          ...progress,
          renderedFrame: progress.currentFrame,
          phase: "rendering",
        }),
        signal,
      });
    } finally {
      nativeBridge.offEncodeProgress(nativeProgress);
    }

    // Cap resolution at 1080p for the native path
    const nativeW = Math.min(cw, 1920);
    const nativeH = Math.min(ch, 1080);

    // Create canvas at native resolution (may differ from cw/ch)
    let nativeCtx = ctx;
    if (nativeW !== cw || nativeH !== ch) {
      const nativeCanvas = document.createElement("canvas");
      nativeCanvas.width  = nativeW;
      nativeCanvas.height = nativeH;
      nativeCtx = nativeCanvas.getContext("2d", { alpha: false, willReadFrequently: true })!;
      // ✅ Set once for the native canvas too
      setupExportContext(nativeCtx, quality === "high" ? "high" : "medium");
    }

    // Read audio from blob if available (small — safe to buffer)
    let audioSource: ArrayBuffer | null = null;
    if (audioSourceBlob && audioSourceBlob.size > 0) {
      try {
        audioSource = await audioSourceBlob.arrayBuffer();
      } catch (err) {
        console.warn("[FFmpegExport] Failed to read audio blob for native encode:", err);
      }
    }

    // ── STEP 1: Start the streaming encoder ──────────────────────────────
    await nativeBridge.startStreamEncoding({
      width:       nativeW,
      height:      nativeH,
      fps,
      crf,
      preset,
      audioSource,
      audioStartTime: sourceClipStart,
      audioDuration: sourceClipDuration,
      playbackRate,
    });

    checkAbort();

    // ── STEP 2: Stream frames one-by-one — no large buffer ever allocated ──
    let prevTime = -1;
    const nativeBytesPerFrame = nativeW * nativeH * 4;
    const chunkFrameCapacity = nativeBytesPerFrame >= 6_000_000 ? 2 : 4;
    const frameChunk = new Uint8Array(nativeBytesPerFrame * chunkFrameCapacity);
    let chunkFrameCount = 0;

    const flushFrameChunk = async (): Promise<boolean> => {
      if (chunkFrameCount <= 0) return true;

      const chunkLength = nativeBytesPerFrame * chunkFrameCount;
      const { ok } = await nativeBridge.encodeFrameWithStatus(
        frameChunk.subarray(0, chunkLength)
      );
      chunkFrameCount = 0;
      return ok;
    };

    // Step 6: double-finish guard — finishEncoding() must only be called once
    let finishCalled = false;
    const safeFinish = async (): Promise<NativeEncodeResult> => {
      if (finishCalled) {
        throw new Error("[FFmpegExport] finishEncoding already called");
      }
      finishCalled = true;
      return nativeBridge.finishEncoding();
    };

    try {
      for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
        checkAbort();

        // EXACT source frame time — output time mapped through playbackRate
        const targetTime = sourceClipStart + (frameIndex / fps) * playbackRate;

        // Seek video to exact frame position
        await waitForMediaTime(videoElement, targetTime);
        if (
          options.includeCamera &&
          options.cameraVideoElement &&
          targetTime >= options.cameraStartTime &&
          targetTime <= options.cameraEndTime
        ) {
          await waitForMediaTime(options.cameraVideoElement, targetTime);
        }

        // Camera cutout: person mask for this camera frame (null otherwise).
        const camEl = options.cameraVideoElement;
        const cutoutMask =
          options.includeCamera && camEl && camEl.readyState >= 2
            ? await cutoutMaskFor(options.cameraLayouts, targetTime, camEl, camEl.videoWidth, camEl.videoHeight)
            : null;

        // Render composited frame (cursor + zoom) onto canvas
        drawCompositeFrame(
          nativeCtx, videoElement, cursorEvents, keyframes,
          targetTime, prevTime, cursorBitmap,
          { ...options, width: nativeW, height: nativeH },
          nativeW, nativeH,
          cutoutMask ? { image: cutoutMask, width: cutoutMask.width, height: cutoutMask.height } : null
        );
        cutoutMask?.close();
        prevTime = targetTime;

        // Capture frame pixels and stream directly to FFmpeg stdin
        const nativeFrame = getSafeFrame(nativeCtx, nativeW, nativeH);
        const frameData = nativeFrame
          ? new Uint8Array(nativeFrame.data.buffer, nativeFrame.data.byteOffset, nativeFrame.data.byteLength)
          : createSafeUint8Array(nativeBytesPerFrame, "FFmpegExport native blank frame");

        frameChunk.set(
          frameData,
          nativeBytesPerFrame * chunkFrameCount
        );
        chunkFrameCount += 1;

        // Step 5: check ok — if the pipeline died, stop the frame loop
        // and fall through to safeFinish() so FFmpeg can flush what it has
        if (
          chunkFrameCount >= chunkFrameCapacity ||
          frameIndex === totalFrames - 1
        ) {
          const ok = await flushFrameChunk();
          if (!ok) {
            console.warn(`[FFmpegExport] Frame ${frameIndex}: encoder reported not-ok — stopping frame loop`);
            break;
          }
        }

        // Yield control every 10 frames to keep UI responsive (was 5 — halves overhead)
        if (frameIndex % 10 === 0) {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
        }

        // Progress: 0–80%
        const pct = ((frameIndex + 1) / totalFrames) * 80;
        const elapsedMs = Date.now() - startMs;
        onProgress?.({
          currentFrame: frameIndex + 1,
          totalFrames,
          percentComplete: pct,
          elapsedMs,
          estimatedRemainingMs: pct > 0 ? (elapsedMs / pct) * (100 - pct) : 0,
        });
      }
    } catch (err) {
      // Abort the FFmpeg process if rendering is interrupted by an exception
      await nativeBridge.abortEncoding().catch(() => {});
      throw err;
    }

    checkAbort();

    onProgress?.({
      currentFrame: totalFrames,
      totalFrames,
      percentComplete: 82,
      elapsedMs: Date.now() - startMs,
      estimatedRemainingMs: 3000,
    });

    // ── STEP 3: Finish encoding — close stdin, wait for MP4 ─────────────

    // Subscribe to FFmpeg encode-phase progress
    const progressCb = (data: { encodedFrame: number; outTimeMs: number; speed: number | null }) => {
      const pct = exportDuration > 0
        ? Math.min(100, (data.outTimeMs / (exportDuration * 1000)) * 100)
        : Math.min(100, (data.encodedFrame / totalFrames) * 100);
      onProgress?.({
        currentFrame: data.encodedFrame,
        totalFrames,
        percentComplete: pct,
        elapsedMs: Date.now() - startMs,
        estimatedRemainingMs: data.speed && data.speed > 0
          ? Math.max(0, exportDuration * 1000 - data.outTimeMs) / data.speed
          : 0,
        ffmpegFrame: data.encodedFrame,
        outTimeMs: data.outTimeMs,
        speed: data.speed,
        phase: "encoding",
      });
    };
    nativeBridge.onEncodeProgress(progressCb);

    let result: NativeEncodeResult;
    try {
      result = await safeFinish();
    } finally {
      nativeBridge.offEncodeProgress(progressCb);
    }

    checkAbort();

    const mp4BlobNative = new Blob([result.mp4], { type: "video/mp4" });

    onProgress?.({
      currentFrame: totalFrames,
      totalFrames,
      percentComplete: 100,
      elapsedMs: Date.now() - startMs,
      estimatedRemainingMs: 0,
    });

    console.log(
      `[FFmpegExport] Native streaming encode complete — ${nativeW}×${nativeH} @ ${fps}fps · ` +
      `${totalFrames} frames · ${(mp4BlobNative.size / 1024 / 1024).toFixed(1)} MB · ` +
      `CRF ${crf} / ${preset}`
    );

    return {
      blob: mp4BlobNative,
      mimeType: "video/mp4",
      durationMs: Date.now() - startMs,
      fileSizeBytes: mp4BlobNative.size,
    };
  }

  // ── WEB PATH — FFmpeg.wasm (only used outside Electron) ──────────────────
  opts.onFFmpegLoad?.();
  const ff = await getFFmpeg();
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

  let prevTime = -1;

  // ── Web frame render loop ─────────────────────────────────────────────────
  // ✅ Frame timing is exact: frameIndex / fps (never wall-clock)
  // ✅ Pre-allocate the full raw frame buffer ONCE — no per-frame allocations
  // ✅ Copy each frame directly into the pre-allocated buffer — no WASM FS file-per-frame
  // ✅ Yields every 10 frames (reduced from 5) to keep UI responsive

  // Pre-allocate the ENTIRE raw frame buffer once — avoids O(n) WASM FS writes
  const totalRawBytes = Math.floor((Number(totalFrames) || 0) * (Number(bytesPerFrame) || 0));
  if (!Number.isFinite(totalRawBytes) || totalRawBytes <= 0) {
    throw new Error(`[FFmpegExport] Invalid array length: ${totalRawBytes}`);
  }
  if (totalRawBytes > 512 * 1024 * 1024) {
    throw new Error(
      `[FFmpegExport] Raw frame buffer too large (${(totalRawBytes / 1024 / 1024).toFixed(1)} MB).`
    );
  }
  const rawframes = createSafeUint8Array(totalRawBytes, "FFmpegExport rawframes");

  for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
    checkAbort();

    const targetTime = sourceClipStart + (frameIndex / fps) * playbackRate; // EXACT source frame time

    await new Promise<void>((resolve) => {
      if (Math.abs(videoElement.currentTime - targetTime) < 0.001) {
        resolve(); return;
      }
      // Tighter 200 ms timeout — sufficient for all modern decoders
      const timeout = setTimeout(() => resolve(), 200);
      videoElement.currentTime = targetTime;
      videoElement.addEventListener("seeked", () => { clearTimeout(timeout); resolve(); }, { once: true });
    });
    if (
      options.includeCamera &&
      options.cameraVideoElement &&
      targetTime >= options.cameraStartTime &&
      targetTime <= options.cameraEndTime
    ) {
      await waitForMediaTime(options.cameraVideoElement, targetTime);
    }

    drawCompositeFrame(
      ctx, videoElement, cursorEvents, keyframes,
      targetTime, prevTime, cursorBitmap, options, cw, ch
    );
    prevTime = targetTime;

    const imageData = getSafeFrame(ctx, cw, ch);
    if (!imageData) {
      // blank frame — region is already zero-initialized from allocation
    } else {
      // Copy directly into the pre-allocated buffer at the correct frame offset
      rawframes.set(imageData.data, frameIndex * bytesPerFrame);
    }

    // Yield every 10 frames — prevents main thread blocking (halved overhead vs. 5)
    if (frameIndex % 10 === 0) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }

    const percentComplete = ((frameIndex + 1) / totalFrames) * 75;
    const elapsedMs = Date.now() - startMs;
    onProgress?.({
      currentFrame: frameIndex + 1,
      totalFrames,
      percentComplete,
      elapsedMs,
      estimatedRemainingMs: percentComplete > 0 ? (elapsedMs / percentComplete) * (100 - percentComplete) : 0,
    });
  }

  checkAbort();

  onProgress?.({
    currentFrame: totalFrames,
    totalFrames,
    percentComplete: 75,
    elapsedMs: Date.now() - startMs,
    estimatedRemainingMs: 2000,
  });

  // ── Write pre-assembled raw frames directly to WASM FS (single write) ─────
  // The old approach wrote N individual .bin files then read them back — O(n) WASM FS I/O.
  // Now: all frames are already in `rawframes` (pre-allocated in the loop above).
  // One single writeFile call is all that's needed.
  await ff.writeFile("rawframes.bin", rawframes);
  checkAbort();

  onProgress?.({
    currentFrame: totalFrames,
    totalFrames,
    percentComplete: 83,
    elapsedMs: Date.now() - startMs,
    estimatedRemainingMs: 2500,
  });

  // ── FFmpeg encode ─────────────────────────────────────────────────────────
  ff.on("log", ({ message }) => {
    const match = message.match(/frame=\s*(\d+)/);
    if (match) {
      const encodedFrame = parseInt(match[1], 10);
      const pct = 83 + (encodedFrame / totalFrames) * 15;
      onProgress?.({
        currentFrame: encodedFrame,
        totalFrames,
        percentComplete: Math.min(98, pct),
        elapsedMs: Date.now() - startMs,
        estimatedRemainingMs: 1000,
      });
    }
  });

  await ff.exec([
    "-f",            "rawvideo",
    "-pixel_format", "rgba",
    "-video_size",   `${cw}x${ch}`,
    "-framerate",    String(fps),
    "-i",            "rawframes.bin",

    ...(hasAudio
      ? [
          "-ss",
          String(sourceClipStart),
          "-t",
          String(sourceClipDuration),
          "-i",
          "audio_source.webm",
        ]
      : []),

    // Optimized H.264 — veryfast/ultrafast preset for 3–5× encode speed improvement
    "-c:v",       "libx264",
    "-preset",    preset,      // "veryfast" or "ultrafast" — set by QUALITY_SETTINGS
    "-crf",       String(crf),
    "-pix_fmt",   "yuv420p",

    ...(hasAudio
      ? [
          ...(Math.abs(playbackRate - 1) > 0.0001
            ? ["-filter:a", buildAtempoFilter(playbackRate)]
            : []),
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          "-shortest",
        ]
      : []),

    "-movflags",  "+faststart",
    "output.mp4",
  ]);

  checkAbort();

  const mp4Data = await ff.readFile("output.mp4") as Uint8Array;
  const mp4Blob = new Blob([mp4Data.buffer as ArrayBuffer], { type: "video/mp4" });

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

// ─────────────────────────────────────────────────────────────────────────────
// Stream-based export (PRIMARY for web — no getImageData, no FFmpeg.wasm)
// ─────────────────────────────────────────────────────────────────────────────

export interface StreamExportOptions extends ExportCompositorOptions {
  /** Called periodically with 0-100 progress. */
  onProgress?: (p: ExportProgress) => void;
  /** Abort signal to cancel mid-export. */
  signal?: AbortSignal;
}

export interface StreamExportResult {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  fileSizeBytes: number;
}

/**
 * Export using canvas.captureStream() + MediaRecorder.
 *
 * Pipeline:
 *   canvas (1920×1080) → captureStream(fps) → MediaRecorder (VP9/WebM)
 *   ↕ (parallel)
 *   Seek video → drawCompositeFrame → canvas updates → stream chunks
 *
 * ✅ True 1080p  ✅ ~10× lower RAM than getImageData  ✅ No FFmpeg.wasm
 */
export async function exportWithCaptureStream(
  videoElement: HTMLVideoElement,
  dataset: CursorDataset,
  keyframes: ZoomKeyframe[],
  opts: StreamExportOptions = {}
): Promise<StreamExportResult> {
  const { onProgress, signal } = opts;
  const startMs = Date.now();

  const checkAbort = () => {
    if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
  };

  // ── Resolve dimensions ────────────────────────────────────────────────────
  const reqW = opts.width  && opts.width  > 0 ? opts.width  : STREAM_EXPORT_WIDTH;
  const reqH = opts.height && opts.height > 0 ? opts.height : STREAM_EXPORT_HEIGHT;
  const { width: cw, height: ch } = clampDimensions(reqW, reqH);
  const fps = getSafeFps(opts.fps);

  const compositorOpts: Required<ExportCompositorOptions> = {
    width: cw,
    height: ch,
    fps,
    cursorSizeFraction: opts.cursorSizeFraction ?? 0.025,
    showClickRipple:    opts.showClickRipple    ?? true,
    scenePaddingPx:     opts.scenePaddingPx     ?? opts.backgroundPadding ?? 0,
    backgroundFill:     opts.backgroundFill     ?? {
      kind: "solid",
      color: opts.backgroundColor ?? "#000000",
    },
    backgroundMode:     opts.backgroundMode     ?? "color",
    shaderConfig:       opts.shaderConfig,
    shaderBackgroundImage: opts.shaderBackgroundImage ?? null,
    shadowStrength:     opts.shadowStrength     ?? 0,
    backgroundPadding:  opts.backgroundPadding  ?? 0,
    backgroundColor:    opts.backgroundColor   ?? "#000000",
    borderRadius:       opts.borderRadius       ?? 0,
    startTime:          opts.startTime          ?? 0,
    endTime:            opts.endTime            ?? videoElement.duration,
    cameraStartTime:    opts.cameraStartTime    ?? 0,
    cameraEndTime:      opts.cameraEndTime      ?? videoElement.duration,
    cameraVideoElement: opts.cameraVideoElement ?? null,
    cameraKeyframes:    opts.cameraKeyframes    ?? [],
    cameraLayouts:      opts.cameraLayouts      ?? [],
    cameraStyle:        opts.cameraStyle        ?? {},
    includeCamera:      opts.includeCamera      ?? false,
    includeAudio:       opts.includeAudio       ?? true,
    cameraShape:        opts.cameraShape        ?? "circle",
    cameraFreeFloat:    opts.cameraFreeFloat    ?? false,
    cardPanZoom:        normalizeCardPanZoom(opts.cardPanZoom),
    cursorSettings:     opts.cursorSettings,
    cursorPackId:       opts.cursorPackId,
    cameraMotionKeyframes: opts.cameraMotionKeyframes,
    zoomMotionBlur: opts.zoomMotionBlur ?? false,
    captions: opts.captions ?? null,
  };

  // ── Duration ──────────────────────────────────────────────────────────────
  const rawDuration = resolveExportDuration(
    videoElement,
    dataset,
    keyframes,
    compositorOpts
  );

  if (rawDuration === null) {
    throw new Error(
      `[StreamExport] Cannot determine video duration (videoElement=${videoElement.duration}, dataset=${dataset.duration})`
    );
  }

  const duration = Number(rawDuration) || 0;
  const { start: clipStart, duration: exportDuration } =
    getClipWindow(duration, compositorOpts.startTime, compositorOpts.endTime);
  const totalFrames = getSafeFrameCount(exportDuration, fps, "StreamExport", keyframes.length);
  if (totalFrames <= 0) {
    throw new Error("[StreamExport] Invalid frame count for export");
  }
  const frameInterval = 1 / fps;

  // ── Canvas + 2D context ───────────────────────────────────────────────────
  const canvas = document.createElement("canvas");
  canvas.width  = cw;
  canvas.height = ch;
  // willReadFrequently is NOT needed for stream path, but alpha:false speeds up draws
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("[StreamExport] Failed to get 2D canvas context");
  // ✅ Set once before the render loop — never inside the loop
  setupExportContext(ctx, "medium");

  const cursorBitmap = await getCursorBitmap();

  if (opts.cursorPackId) {
    await preloadPackCursorBitmaps(opts.cursorPackId);
  }

  checkAbort();

  const cursorEvents: CursorReplayEvent[] = buildRawCursorEvents(dataset);

  // ── Capture stream + MediaRecorder ───────────────────────────────────────
  const stream = canvas.captureStream(fps);

  const mimeType =
    MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
      ? "video/webm;codecs=vp9"
      : MediaRecorder.isTypeSupported("video/webm;codecs=vp8")
        ? "video/webm;codecs=vp8"
        : "video/webm";

  // Bitrate: ~8 Mbps for 1080p — good quality without OOM
  const mr = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 8_000_000,
  });

  const chunks: Blob[] = [];
  mr.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };

  // ── Ensure video is ready ─────────────────────────────────────────────────
  videoElement.pause();
  videoElement.currentTime = clipStart;

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("[StreamExport] Video seek timeout")), 10000);
    const onReady = () => { clearTimeout(timeout); resolve(); };
    if (videoElement.readyState >= 2) {
      onReady();
    } else {
      videoElement.addEventListener("canplay", onReady, { once: true });
      videoElement.addEventListener("error",   () => reject(new Error("[StreamExport] Video error")), { once: true });
    }
  });

  checkAbort();

  // ── Render loop ───────────────────────────────────────────────────────────
  let prevTime = -1;

  const renderResult = await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException("Export cancelled", "AbortError")); return; }
    signal?.addEventListener("abort", () => { mr.stop(); reject(new DOMException("Export cancelled", "AbortError")); });

    mr.onstop  = () => resolve();
    mr.onerror = (e) => reject(new Error(`[StreamExport] MediaRecorder error: ${e}`));

    // Start recording — emit chunks every 200 ms
    mr.start(200);

    let frameIndex = 0;

    const renderNextFrame = () => {
      if (signal?.aborted) { mr.stop(); return; }
      if (frameIndex >= totalFrames) { mr.stop(); return; }

      const targetTime = clipStart + frameIndex * frameInterval;

      const seekAndDraw = () => {
        try {
          drawCompositeFrame(
            ctx,
            videoElement,
            cursorEvents,
            keyframes,
            targetTime,
            prevTime,
            cursorBitmap,
            compositorOpts,
            cw,
            ch
          );
          prevTime = targetTime;

          const elapsed = Date.now() - startMs;
          const pct     = ((frameIndex + 1) / totalFrames) * 100;
          onProgress?.({
            currentFrame:         frameIndex + 1,
            totalFrames,
            percentComplete:      pct,
            elapsedMs:            elapsed,
            estimatedRemainingMs: pct > 0 ? (elapsed / pct) * (100 - pct) : 0,
          });

          frameIndex++;
          // Use requestAnimationFrame so the browser can flush the stream chunk
          requestAnimationFrame(renderNextFrame);
        } catch (err) {
          reject(err);
        }
      };

      const syncCameraAndDraw = () => {
        if (
          compositorOpts.includeCamera &&
          compositorOpts.cameraVideoElement &&
          targetTime >= compositorOpts.cameraStartTime &&
          targetTime <= compositorOpts.cameraEndTime
        ) {
          void waitForMediaTime(compositorOpts.cameraVideoElement, targetTime)
            .then(seekAndDraw)
            .catch(reject);
          return;
        }

        seekAndDraw();
      };

      if (Math.abs(videoElement.currentTime - targetTime) < 0.001) {
        syncCameraAndDraw();
        return;
      }

      videoElement.currentTime = targetTime;
      const onSeeked = () => {
        videoElement.removeEventListener("error", onError);
        syncCameraAndDraw();
      };
      const onError = () => {
        videoElement.removeEventListener("seeked", onSeeked);
        // Soft-fail: draw whatever is on the canvas and continue
        syncCameraAndDraw();
      };
      videoElement.addEventListener("seeked", onSeeked, { once: true });
      videoElement.addEventListener("error",  onError,  { once: true });
    };

    renderNextFrame();
  });

  void renderResult; // consumed above

  // ── Collect chunks → Blob ─────────────────────────────────────────────────
  const outputBlob = new Blob(chunks, { type: mimeType.split(";")[0] });

  onProgress?.({
    currentFrame:         totalFrames,
    totalFrames,
    percentComplete:      100,
    elapsedMs:            Date.now() - startMs,
    estimatedRemainingMs: 0,
  });

  console.log(
    `[StreamExport] Done — ${cw}×${ch} @ ${fps}fps · ${totalFrames} frames · ${(outputBlob.size / 1024 / 1024).toFixed(1)} MB · mimeType=${mimeType}`
  );

  return {
    blob:          outputBlob,
    mimeType:      mimeType.split(";")[0],
    durationMs:    Date.now() - startMs,
    fileSizeBytes: outputBlob.size,
  };
}
