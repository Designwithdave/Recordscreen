import { legacyEventsToReplay } from "../lib/cursorReplay";
import { normalizeCardPanZoom, type CardPanZoom } from "../lib/cardPanZoom";
import {
  nativeBridge,
  type CursorDataset,
  type NativeEncodeResult,
} from "../lib/nativeBridge";
import type { CameraKeyframe } from "../lib/cameraKeyframes";
import type { CameraMotionKeyframe } from "../features/editor/camera/cameraMotionTypes";
import type { SceneBackgroundFill, ShaderConfig, BackgroundMode } from "../lib/editorScene";
import type { ZoomKeyframe } from "../lib/zoomKeyframes";
import type {
  FFmpegExportResult,
  FFmpegExportOptions,
  FFmpegQualityPreset,
} from "../lib/ffmpegExport";
import type { ExportProgress } from "../lib/videoExportCompositor";
import type { CursorSettings } from "../lib/cursorSettings";
import { rasterizeSvgToBitmap } from "../lib/cursorDecode";
import { getCursorPack } from "../lib/cursorPack";
import { getCursorImageSpec } from "../lib/cursorImages";
import type { CursorType } from "../lib/cursorSettings";
import {
  harvestCleanupPatches,
  CLEANUP_CELL_SIZE,
  CURSOR_PATCH_SIZE,
  type CleanupSample,
} from "../lib/cursorCleanup";
import { createVideoCropReader } from "../lib/cursorCleanupCanvas";
import {
  NativeExportEncoder,
  WebCodecsExportEncoder,
  resolveWebCodecsEncodedConfig,
  type WebCodecsExportConfig,
} from "./encoder";

type ExportFrameSource = ImageBitmap | VideoFrame;

type ExportPerformanceMetrics = {
  pipeline: "webcodecs" | "rgba";
  framesRendered: number;
  totalRenderMs: number;
};

export interface ExportWorkerInitMessage {
  type: "init";
  payload: {
    width: number;
    height: number;
    cursorEvents: ReturnType<typeof legacyEventsToReplay>;
    zoomKeyframes: ZoomKeyframe[];
    cursorSizeFraction: number;
    showClickRipple: boolean;
    scenePaddingPx: number;
    backgroundFill: SceneBackgroundFill;
    backgroundMode?: BackgroundMode;
    shaderConfig?: ShaderConfig;
    shaderBackgroundImage?: ImageBitmap | null;
    shadowStrength: number;
    borderRadius: number;
    cameraShape: "circle" | "rounded";
    includeCamera: boolean;
    /** Free float: camera bubble may leave the card. Must match the editor toggle. */
    cameraFreeFloat?: boolean;
    /**
     * Card pan & zoom from the preview's "Free Pan & Zoom" mode. Normalised
     * before it crosses the worker boundary so the renderer never has to trust
     * the shape. Must match the preview or the export drops the user's framing.
     */
    cardPanZoom?: CardPanZoom;
    cameraKeyframes: CameraKeyframe[];
    cameraStartTime: number;
    cameraEndTime: number;
    outputMode?: "rgba" | "video-frame";
    exportQuality: FFmpegQualityPreset;
    /** Cursor appearance settings */
    cursorSettings?: CursorSettings;
    /** Cursor pack ID for themed cursor rendering */
    cursorPackId?: string | null;
    /**
     * Was the captured cursor the one the user asked for?
     *
     * Must be forwarded explicitly: `frameRenderer` gates its entire cursor pass
     * on this, and it arrived `undefined` before, so `!state.cursorCapturedInVideo`
     * was always true and the worker drew a studio cursor on top of footage that
     * already had one — the double cursor, in the one export path where nothing
     * about it was visible until the file was watched.
     */
    cursorCapturedInVideo?: boolean;
    /** Draw the studio cursor larger, to cover one already in the footage. */
    cursorCoverRecorded?: boolean;
  /** Erase a cursor baked into the footage with a median of clean frames. */
  cursorCleanupEnabled?: boolean;
    /** Patches erasing a cursor baked into the footage, rebuilt as ImageData on arrival. */
    cursorCleanup?: SerializedCursorCleanup;
    /** Camera motion keyframes for auto-focus cursor tracking */
    cameraMotionKeyframes?: CameraMotionKeyframe[];
    /**
     * Cursor glyphs decoded on the main thread and handed to the worker.
     *
     * A worker has no DOM, so it cannot build an `Image`, and this Chromium build
     * rejects SVG blobs through `createImageBitmap` there too. Decoding on the
     * main thread — where `decodeSvgImage` works — and transferring the resulting
     * `ImageBitmap`s is what makes the worker path draw a cursor at all. See
     * `cursorDecode.ts`.
     */
    cursorBitmapCache?: Map<string, ImageBitmap>;
    packCursorBitmapCache?: Map<string, ImageBitmap>;
  };
}

export interface ExportWorkerRenderMessage {
  type: "render-frame";
  payload: {
    frameIndex: number;
    time: number;
    prevTime: number;
    outputTimestampUs?: number;
    screenFrame: ExportFrameSource;
    screenWidth: number;
    screenHeight: number;
    cameraFrame?: ExportFrameSource | null;
    cameraWidth?: number;
    cameraHeight?: number;
  };
}

export interface ExportWorkerAbortMessage {
  type: "abort";
}

// Keep enough frames in flight to overlap video extraction with worker
// compositing without creating a large transferable-memory backlog.
const BATCH_SIZE = 12;

interface BatchFrameRaw {
  frameIndex: number;
  time: number;
  prevTime: number;
  screenFrame: ExportFrameSource;
  screenWidth: number;
  screenHeight: number;
  cameraFrame: ExportFrameSource | null;
  cameraWidth: number;
  cameraHeight: number;
}

interface BatchFrameVideo {
  frameIndex: number;
  time: number;
  prevTime: number;
  outputTimestampUs: number;
  screenFrame: ExportFrameSource;
  screenWidth: number;
  screenHeight: number;
  cameraFrame: ExportFrameSource | null;
  cameraWidth: number;
  cameraHeight: number;
}

export interface ExportWorkerBatchRenderMessage {
  type: "render-batch";
  payload: {
    frames: {
      frameIndex: number;
      time: number;
      prevTime: number;
      screenFrame: ExportFrameSource;
      screenWidth: number;
      screenHeight: number;
      cameraFrame?: ExportFrameSource | null;
      cameraWidth?: number;
      cameraHeight?: number;
    }[];
  };
}

export interface ExportWorkerBatchVideoRenderMessage {
  type: "render-batch-video";
  payload: {
    frames: {
      frameIndex: number;
      time: number;
      prevTime: number;
      outputTimestampUs?: number;
      screenFrame: ExportFrameSource;
      screenWidth: number;
      screenHeight: number;
      cameraFrame?: ExportFrameSource | null;
      cameraWidth?: number;
      cameraHeight?: number;
    }[];
  };
}

export type ExportWorkerInboundMessage =
  | ExportWorkerInitMessage
  | ExportWorkerRenderMessage
  | ExportWorkerBatchRenderMessage
  | ExportWorkerBatchVideoRenderMessage
  | ExportWorkerAbortMessage;

export interface ExportWorkerReadyMessage {
  type: "ready";
}

export interface ExportWorkerFrameRenderedMessage {
  type: "frame-rendered";
  payload: {
    frameIndex: number;
    buffer: ArrayBuffer;
  };
}

export interface ExportWorkerVideoFrameRenderedMessage {
  type: "video-frame-rendered";
  payload: {
    frameIndex: number;
    frame: VideoFrame;
  };
}

export interface ExportWorkerBatchFramesRenderedMessage {
  type: "batch-frames-rendered";
  payload: {
    frames: {
      frameIndex: number;
      buffer: ArrayBuffer;
    }[];
  };
}

export interface ExportWorkerBatchVideoFramesRenderedMessage {
  type: "batch-video-frames-rendered";
  payload: {
    frames: {
      frameIndex: number;
      timestampUs: number;
      frame: VideoFrame;
    }[];
  };
}

export interface ExportWorkerErrorMessage {
  type: "error";
  payload: {
    message: string;
  };
}

export type ExportWorkerOutboundMessage =
  | ExportWorkerReadyMessage
  | ExportWorkerFrameRenderedMessage
  | ExportWorkerVideoFrameRenderedMessage
  | ExportWorkerBatchFramesRenderedMessage
  | ExportWorkerBatchVideoFramesRenderedMessage
  | ExportWorkerErrorMessage;

export interface NativeExportEngineConfig {
  videoElement: HTMLVideoElement;
  dataset: CursorDataset;
  keyframes: ZoomKeyframe[];
  options: FFmpegExportOptions;
  quality: FFmpegQualityPreset;
  totalFrames: number;
  fps: number;
  sourceClipStart: number;
  sourceClipDuration: number;
  playbackRate: number;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
  /**
   * Background patches erasing a cursor baked into the footage.
   *
   * Built once by `runCursorCleanupHarvest` before the render loop and handed to
   * whichever engine runs, because both draw the same source frames and must
   * agree about which pixels were repaired.
   */
  cursorCleanup?: SerializedCursorCleanup;
}

/**
 * A cleanup map in a form that survives `postMessage`.
 *
 * `ImageData` clones, but sending the raw buffers is smaller and lets the worker
 * decide how to materialise them for an `OffscreenCanvas` — and a transferable
 * `ArrayBuffer` costs nothing to move.
 */
export interface SerializedCursorCleanup {
  patches: Array<{ key: string; width: number; height: number; data: ArrayBuffer }>;
  cellSize: number;
  patchSize: number;
  unusableCells: number;
}

/**
 * Repair the cursor out of the recording, before anything is rendered.
 *
 * Runs as a short extra pass over the video: it seeks to frames where the pointer
 * was elsewhere and reads the background behind the cells it will later paint.
 * Stops as soon as every cell has enough evidence, which for a typical recording
 * is a fraction of the timeline.
 *
 * Skipped entirely when the user has not asked for it, so the extra pass costs
 * nothing in the common case. A failure here is swallowed and reported: repair is
 * an improvement, and a recording must still export without it.
 */
export async function runCursorCleanupHarvest(
  config: NativeExportEngineConfig,
  options: { enabled: boolean; signal?: AbortSignal },
): Promise<SerializedCursorCleanup | undefined> {
  if (!options.enabled) return undefined;
  if (config.totalFrames <= 0) return undefined;

  const video = config.videoElement;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw <= 0 || vh <= 0) return undefined;

  const reader = createVideoCropReader({ video });
  try {
    const samples: CleanupSample[] = config.dataset.samples
      .filter((sample) => sample.visible !== false)
      .map((sample) => ({
        t: sample.t,
        // Telemetry is a percentage of the capture region; the patches are in
        // frame pixels. Converting here keeps every later stage in one space.
        x: (sample.x / 100) * vw,
        y: (sample.y / 100) * vh,
        visible: true,
      }));

    const harvest = await harvestCleanupPatches({
      samples,
      frameCount: config.totalFrames,
      fps: config.fps,
      clipStart: config.sourceClipStart,
      playbackRate: config.playbackRate,
      readCrop: async (time, rect) => {
        // The crop reader reads whatever is currently decoded, so each read has
        // to seek first. Sequential and early-stopping, which is what keeps this
        // affordable.
        await waitForMediaTime(video, time);
        return reader(time, rect);
      },
      signal: options.signal,
    });

    if (harvest.usable === 0) return undefined;

    const patches: SerializedCursorCleanup["patches"] = [];
    for (const [key, cell] of harvest.cells) {
      if (!cell.patch) continue;
      // Copy out of the algorithm's buffer so the whole buffer transfers rather
      // than being cloned per patch.
      patches.push({
        key,
        width: cell.patch.width,
        height: cell.patch.height,
        data: new Uint8ClampedArray(cell.patch.data).buffer,
      });
    }

    return {
      patches,
      cellSize: CLEANUP_CELL_SIZE,
      patchSize: CURSOR_PATCH_SIZE,
      unusableCells: harvest.unusable,
    };
  } catch (error) {
    console.warn(
      "[ExportEngine] Cursor cleanup skipped — repair is best-effort:",
      error,
    );
    return undefined;
  } finally {
    reader.dispose();
  }
}

function waitForMediaTime(
  media: HTMLMediaElement,
  targetTime: number
): Promise<void> {
  if (Math.abs(media.currentTime - targetTime) < 0.001) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    const timeout = setTimeout(() => resolve(), 80);
    const onSeeked = () => {
      clearTimeout(timeout);
      resolve();
    };

    media.addEventListener("seeked", onSeeked, { once: true });
    media.currentTime = targetTime;
  });
}

async function frameFromVideo(
  video: HTMLVideoElement,
  time: number
): Promise<ExportFrameSource> {
  if (typeof VideoFrame !== "undefined") {
    try {
      return new VideoFrame(video, {
        timestamp: Math.max(0, Math.round(time * 1_000_000)),
      });
    } catch {
      // Fall back for runtimes that expose VideoFrame but cannot construct it
      // from an HTMLVideoElement in the current context.
    }
  }

  return createImageBitmap(video);
}

function createWorker(): Worker {
  return new Worker(new URL("./worker.ts", import.meta.url), {
    type: "module",
  });
}

const WORKER_CURSOR_TYPES: CursorType[] = [
  "default", "pointer", "text", "crosshair", "wait", "move",
  "resize-ns", "resize-ew", "resize-nesw", "resize-nwse",
  "not-allowed", "help", "progress", "zoom-in", "zoom-out",
  "grab", "grabbing", "custom",
];

/**
 * Rasterise the cursor glyphs the worker will need, on the main thread.
 *
 * The worker cannot do this itself: it has no DOM `Image`, and this Chromium
 * build rejects SVG blobs through `createImageBitmap` in a worker as well. So
 * decoding there silently yields nothing and the export draws no cursor even
 * though the editor preview is correct. Returning `ImageBitmap`s lets them be
 * transferred rather than cloned.
 */
async function buildWorkerCursorBitmaps(options: {
  cursorPackId?: string | null;
}): Promise<{
  cursorBitmapCache: Map<string, ImageBitmap>;
  packCursorBitmapCache: Map<string, ImageBitmap>;
}> {
  const cursorBitmapCache = new Map<string, ImageBitmap>();
  const packCursorBitmapCache = new Map<string, ImageBitmap>();

  await Promise.all(
    WORKER_CURSOR_TYPES.map(async (type) => {
      const spec = await getCursorImageSpec(type);
      if (!spec?.svg) return;
      const bitmap = await rasterizeSvgToBitmap(spec.svg);
      if (bitmap) cursorBitmapCache.set(type, bitmap);
    })
  );

  if (options.cursorPackId) {
    const pack = getCursorPack(options.cursorPackId);
    if (pack) {
      const types = Object.keys(pack.cursors) as CursorType[];
      await Promise.all(
        types.map(async (type) => {
          const svg = pack.cursors[type]?.svg;
          if (!svg) return;
          const bitmap = await rasterizeSvgToBitmap(svg);
          if (bitmap) packCursorBitmapCache.set(`${pack.id}:${type}`, bitmap);
        })
      );
    }
  }

  return { cursorBitmapCache, packCursorBitmapCache };
}

/**
 * Build the worker's init payload.
 *
 * ── Why this exists ───────────────────────────────────────────────────────────
 * The raw-worker and WebCodecs engines each inlined their own copy of this 40-
 * field literal, differing only in `outputMode`. That duplication is not
 * cosmetic: `cursorCapturedInVideo` was added to *neither*, so
 * `frameRenderer`'s gate `!state.cursorCapturedInVideo` was permanently true and
 * the worker drew a studio cursor over footage that already had one — the double
 * cursor, in the only export path where it was invisible until someone watched the
 * file.
 *
 * The parity tests could not catch it. They call `renderFrame` directly, so the
 * renderer was correctly asserted while the plumbing that supplies it went
 * untested. One builder means one place to change, and a pure function that a
 * unit test can inspect.
 */
export function buildWorkerInitPayload(
  options: FFmpegExportOptions,
  args: {
    cursorEvents: ExportWorkerInitMessage["payload"]["cursorEvents"];
    zoomKeyframes: ZoomKeyframe[];
    exportQuality: FFmpegQualityPreset;
    outputMode: "rgba" | "video-frame";
    cursorCleanup?: SerializedCursorCleanup;
  },
): ExportWorkerInitMessage["payload"] {
  return {
    width: options.width,
    height: options.height,
    cursorEvents: args.cursorEvents,
    zoomKeyframes: args.zoomKeyframes,
    cursorSizeFraction: options.cursorSizeFraction,
    showClickRipple: options.showClickRipple,
    scenePaddingPx: options.scenePaddingPx,
    backgroundFill: options.backgroundFill,
    backgroundMode: options.backgroundMode,
    shaderConfig: options.shaderConfig,
    shaderBackgroundImage: options.shaderBackgroundImage,
    shadowStrength: options.shadowStrength,
    borderRadius: options.borderRadius,
    cameraShape: options.cameraShape,
    includeCamera: options.includeCamera,
    cameraFreeFloat: options.cameraFreeFloat,
    cardPanZoom: normalizeCardPanZoom(options.cardPanZoom),
    cameraKeyframes: options.cameraKeyframes,
    cameraStartTime: options.cameraStartTime,
    cameraEndTime: options.cameraEndTime,
    exportQuality: args.exportQuality,
    outputMode: args.outputMode,
    cursorSettings: options.cursorSettings,
    cursorPackId: options.cursorPackId,
    // Forwarded, not defaulted away. `frameRenderer` gates the whole cursor pass
    // on the first and sizes the cover on the second; dropping either silently
    // restores the double cursor.
    cursorCapturedInVideo: options.cursorCapturedInVideo ?? false,
    cursorCoverRecorded:
      options.cursorCoverRecorded ?? options.cursorCapturedInVideo ?? false,
    cursorCleanup: args.cursorCleanup,
    cameraMotionKeyframes: options.cameraMotionKeyframes,
  };
}

/**
 * Exposed for the cursor self-check, which renders a frame through a real worker
 * to prove the transferred bitmaps actually arrive and draw.
 */
export async function buildWorkerCursorBitmapsForTest(options: {
  cursorPackId?: string | null;
}): Promise<{
  cursorBitmapCache: Map<string, ImageBitmap>;
  packCursorBitmapCache: Map<string, ImageBitmap>;
}> {
  return buildWorkerCursorBitmaps(options);
}

function awaitWorkerReady(worker: Worker): Promise<void> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<ExportWorkerOutboundMessage>) => {
      const message = event.data;
      if (message.type === "ready") {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        resolve();
      } else if (message.type === "error") {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        reject(new Error(message.payload.message));
      }
    };

    const onError = (event: ErrorEvent) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      reject(event.error ?? new Error(event.message));
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
  });
}

function renderFrameInWorker(
  worker: Worker,
  message: ExportWorkerRenderMessage
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<ExportWorkerOutboundMessage>) => {
      const data = event.data;
      if (data.type === "frame-rendered") {
        if (data.payload.frameIndex !== message.payload.frameIndex) {
          return;
        }
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        resolve(new Uint8Array(data.payload.buffer));
      } else if (data.type === "error") {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        reject(new Error(data.payload.message));
      }
    };

    const onError = (event: ErrorEvent) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      reject(event.error ?? new Error(event.message));
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);

    const transferables: Transferable[] = [
      message.payload.screenFrame as Transferable,
    ];
    if (message.payload.cameraFrame) {
      transferables.push(message.payload.cameraFrame as Transferable);
    }
    worker.postMessage(message, transferables);
  });
}

function renderVideoFrameInWorker(
  worker: Worker,
  message: ExportWorkerRenderMessage
): Promise<VideoFrame> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<ExportWorkerOutboundMessage>) => {
      const data = event.data;
      if (data.type === "video-frame-rendered") {
        if (data.payload.frameIndex !== message.payload.frameIndex) {
          return;
        }
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        resolve(data.payload.frame);
      } else if (data.type === "error") {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        reject(new Error(data.payload.message));
      }
    };

    const onError = (event: ErrorEvent) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      reject(event.error ?? new Error(event.message));
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);

    const transferables: Transferable[] = [
      message.payload.screenFrame as Transferable,
    ];
    if (message.payload.cameraFrame) {
      transferables.push(message.payload.cameraFrame as Transferable);
    }
    worker.postMessage(message, transferables);
  });
}

async function extractBatch(
  videoElement: HTMLVideoElement,
  cameraVideoElement: HTMLVideoElement | undefined,
  cameraOptions: {
    includeCamera: boolean;
    cameraStartTime: number;
    cameraEndTime: number;
    width: number;
  },
  batchStart: number,
  batchSize: number,
  sourceClipStart: number,
  fps: number,
  playbackRate: number,
  prevTimeStart: number,
  signal?: AbortSignal
): Promise<{ frames: BatchFrameRaw[]; lastTime: number }> {
  const frames: BatchFrameRaw[] = [];
  let prevTime = prevTimeStart;

  for (let i = 0; i < batchSize; i++) {
    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }

    const frameIndex = batchStart + i;
    const targetTime = sourceClipStart + (frameIndex / fps) * playbackRate;
    await waitForMediaTime(videoElement, targetTime);

    let cameraBitmap: ExportFrameSource | null = null;
    let cameraWidth = 0;
    let cameraHeight = 0;

    if (
      cameraOptions.includeCamera &&
      cameraVideoElement &&
      targetTime >= cameraOptions.cameraStartTime &&
      targetTime <= cameraOptions.cameraEndTime
    ) {
      await waitForMediaTime(cameraVideoElement, targetTime);
      cameraBitmap = await frameFromVideo(cameraVideoElement, targetTime);
      cameraWidth = cameraVideoElement.videoWidth || cameraOptions.width;
      cameraHeight = cameraVideoElement.videoHeight || cameraOptions.width;
    }

    const screenBitmap = await frameFromVideo(videoElement, targetTime);
    frames.push({
      frameIndex,
      time: targetTime,
      prevTime,
      screenFrame: screenBitmap,
      screenWidth: videoElement.videoWidth || cameraOptions.width,
      screenHeight: videoElement.videoHeight || cameraOptions.width,
      cameraFrame: cameraBitmap,
      cameraWidth,
      cameraHeight,
    });
    prevTime = targetTime;
  }

  return { frames, lastTime: prevTime };
}

async function extractBatchVideo(
  videoElement: HTMLVideoElement,
  cameraVideoElement: HTMLVideoElement | undefined,
  cameraOptions: {
    includeCamera: boolean;
    cameraStartTime: number;
    cameraEndTime: number;
    width: number;
  },
  batchStart: number,
  batchSize: number,
  sourceClipStart: number,
  fps: number,
  playbackRate: number,
  prevTimeStart: number,
  signal?: AbortSignal
): Promise<{ frames: BatchFrameVideo[]; lastTime: number }> {
  const frames: BatchFrameVideo[] = [];
  let prevTime = prevTimeStart;

  for (let i = 0; i < batchSize; i++) {
    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }

    const frameIndex = batchStart + i;
    const targetTime = sourceClipStart + (frameIndex / fps) * playbackRate;
    const outputTimestampUs = Math.round((frameIndex / fps) * 1_000_000);
    await waitForMediaTime(videoElement, targetTime);

    let cameraBitmap: ExportFrameSource | null = null;
    let cameraWidth = 0;
    let cameraHeight = 0;

    if (
      cameraOptions.includeCamera &&
      cameraVideoElement &&
      targetTime >= cameraOptions.cameraStartTime &&
      targetTime <= cameraOptions.cameraEndTime
    ) {
      await waitForMediaTime(cameraVideoElement, targetTime);
      cameraBitmap = await frameFromVideo(cameraVideoElement, targetTime);
      cameraWidth = cameraVideoElement.videoWidth || cameraOptions.width;
      cameraHeight = cameraVideoElement.videoHeight || cameraOptions.width;
    }

    const screenBitmap = await frameFromVideo(videoElement, targetTime);
    frames.push({
      frameIndex,
      time: targetTime,
      prevTime,
      outputTimestampUs,
      screenFrame: screenBitmap,
      screenWidth: videoElement.videoWidth || cameraOptions.width,
      screenHeight: videoElement.videoHeight || cameraOptions.width,
      cameraFrame: cameraBitmap,
      cameraWidth,
      cameraHeight,
    });
    prevTime = targetTime;
  }

  return { frames, lastTime: prevTime };
}

function renderBatchRaw(
  worker: Worker,
  batchFrames: BatchFrameRaw[]
): Promise<Uint8Array[]> {
  const firstIndex = batchFrames[0]?.frameIndex ?? -1;
  const lastIndex = batchFrames[batchFrames.length - 1]?.frameIndex ?? -1;

  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<ExportWorkerOutboundMessage>) => {
      const data = event.data;
      if (data.type === "batch-frames-rendered") {
        if (
          data.payload.frames.length !== batchFrames.length ||
          data.payload.frames[0].frameIndex !== firstIndex ||
          data.payload.frames[data.payload.frames.length - 1].frameIndex !==
            lastIndex
        ) {
          return;
        }
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        const sorted = [...data.payload.frames].sort(
          (a, b) => a.frameIndex - b.frameIndex
        );
        resolve(sorted.map((f) => new Uint8Array(f.buffer)));
      } else if (data.type === "error") {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        reject(new Error(data.payload.message));
      }
    };

    const onError = (event: ErrorEvent) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      reject(event.error ?? new Error(event.message));
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);

    const transferables: Transferable[] = [];
    for (const f of batchFrames) {
      transferables.push(f.screenFrame as Transferable);
      if (f.cameraFrame) {
        transferables.push(f.cameraFrame as Transferable);
      }
    }

    worker.postMessage(
      {
        type: "render-batch",
        payload: { frames: batchFrames },
      } satisfies ExportWorkerBatchRenderMessage,
      transferables
    );
  });
}

function renderBatchVideo(
  worker: Worker,
  batchFrames: BatchFrameVideo[]
): Promise<VideoFrame[]> {
  const firstIndex = batchFrames[0]?.frameIndex ?? -1;
  const lastIndex = batchFrames[batchFrames.length - 1]?.frameIndex ?? -1;

  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<ExportWorkerOutboundMessage>) => {
      const data = event.data;
      if (data.type === "batch-video-frames-rendered") {
        if (
          data.payload.frames.length !== batchFrames.length ||
          data.payload.frames[0].frameIndex !== firstIndex ||
          data.payload.frames[data.payload.frames.length - 1].frameIndex !==
            lastIndex
        ) {
          return;
        }
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        const sorted = [...data.payload.frames].sort(
          (a, b) => a.frameIndex - b.frameIndex
        );
        resolve(sorted.map((f) => f.frame));
      } else if (data.type === "error") {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        reject(new Error(data.payload.message));
      }
    };

    const onError = (event: ErrorEvent) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      reject(event.error ?? new Error(event.message));
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);

    const transferables: Transferable[] = [];
    for (const f of batchFrames) {
      transferables.push(f.screenFrame as Transferable);
      if (f.cameraFrame) {
        transferables.push(f.cameraFrame as Transferable);
      }
    }

    worker.postMessage(
      {
        type: "render-batch-video",
        payload: { frames: batchFrames },
      } satisfies ExportWorkerBatchVideoRenderMessage,
      transferables
    );
  });
}

export async function exportVideoWithWorkerEngine(
  config: NativeExportEngineConfig
): Promise<FFmpegExportResult> {
  const webCodecsConfig = await resolveWebCodecsEncodedConfig(
    config.options.width,
    config.options.height,
    config.fps,
    config.quality
  );

  /*
   * Repair the cursor out of the footage before anything is rendered.
   *
   * Run here, once, rather than inside either engine: both draw the same source
   * frames and must agree about which pixels were repaired, and the harvest must
   * finish before the first frame is drawn. It is also the natural place for it to
   * be skippable — a no-op unless the user asked, so the extra pass costs nothing
   * in the common case.
   */
  config.cursorCleanup = await runCursorCleanupHarvest(config, {
    enabled: config.options.cursorCleanupEnabled === true,
    signal: config.signal,
  });

  if (webCodecsConfig) {
    try {
      return await exportVideoWithWebCodecsEngine(config, webCodecsConfig);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw error;
      }
      console.warn(
        "[ExportEngine] WebCodecs encoded export failed; falling back to raw RGBA export",
        error
      );
      await nativeBridge.abortEncoding();
    }
  }

  return exportVideoWithRawWorkerEngine(config);
}

async function exportVideoWithRawWorkerEngine(
  config: NativeExportEngineConfig
): Promise<FFmpegExportResult> {
  const {
    videoElement,
    dataset,
    keyframes,
    options,
    quality,
    totalFrames,
    fps,
    sourceClipStart,
    sourceClipDuration,
    playbackRate,
    onProgress,
    signal,
  } = config;
  const startMs = Date.now();
  const worker = createWorker();

  const audioSource =
    options.includeAudio && options.audioSourceBlob
      ? await options.audioSourceBlob.arrayBuffer().catch(() => null)
      : null;

  const encoder = new NativeExportEncoder({
    width: options.width,
    height: options.height,
    fps,
    quality,
    playbackRate,
    audioSource,
    audioStartTime: sourceClipStart,
    audioDuration: sourceClipDuration,
  });

  const abort = async () => {
    worker.postMessage({ type: "abort" satisfies ExportWorkerAbortMessage["type"] });
    worker.terminate();
    await encoder.cancel();
  };

  const checkAbort = () => {
    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }
  };

try {
    const initMessage: ExportWorkerInitMessage = {
      type: "init",
      payload: buildWorkerInitPayload(options, {
        cursorEvents: legacyEventsToReplay(
          dataset.samples.map((sample) => ({
            t: sample.t,
            x: sample.x,
            y: sample.y,
            click: sample.click,
            cursorType: sample.cursorType,
          }))
        ),
        zoomKeyframes: keyframes,
        exportQuality: quality,
        outputMode: "rgba",
        cursorCleanup: config.cursorCleanup,
      }),
    };

    const { cursorBitmapCache, packCursorBitmapCache } = await buildWorkerCursorBitmaps({
      cursorPackId: initMessage.payload.cursorPackId,
    });
    initMessage.payload.cursorBitmapCache = cursorBitmapCache;
    initMessage.payload.packCursorBitmapCache = packCursorBitmapCache;
    // ImageBitmaps transfer cheaply and cannot be cloned, so they must be listed.
    const cursorTransfers = [
      ...cursorBitmapCache.values(),
      ...packCursorBitmapCache.values(),
      ...(initMessage.payload.cursorCleanup?.patches.map((p) => p.data) ?? []),
    ];
    worker.postMessage(initMessage, cursorTransfers);
    await awaitWorkerReady(worker);
    checkAbort();

    await encoder.start();

    const cameraOptions = {
      includeCamera: options.includeCamera,
      cameraStartTime: options.cameraStartTime,
      cameraEndTime: options.cameraEndTime,
      width: options.width,
    };

    let currentBatch: BatchFrameRaw[] = [];
    let nextBatchPromise: Promise<{
      frames: BatchFrameRaw[];
      lastTime: number;
    }> | null = null;
    let prevTime = -1;
    let completedFrames = 0;

    const initialBatchSize = Math.min(BATCH_SIZE, totalFrames);
    const first = await extractBatch(
      videoElement,
      options.cameraVideoElement,
      cameraOptions,
      0,
      initialBatchSize,
      sourceClipStart,
      fps,
      playbackRate,
      prevTime,
      signal
    );
    currentBatch = first.frames;
    prevTime = first.lastTime;

    while (currentBatch.length > 0) {
      checkAbort();

      const batchFrameIndex = completedFrames + currentBatch.length;

      if (batchFrameIndex < totalFrames) {
        const nextSize = Math.min(BATCH_SIZE, totalFrames - batchFrameIndex);
        nextBatchPromise = extractBatch(
          videoElement,
          options.cameraVideoElement,
          cameraOptions,
          batchFrameIndex,
          nextSize,
          sourceClipStart,
          fps,
          playbackRate,
          prevTime,
          signal
        );
      }

      const rendered = await renderBatchRaw(worker, currentBatch);

      for (const frameBytes of rendered) {
        const ok = await encoder.addFrame(frameBytes);
        if (!ok) break;
      }

      completedFrames += currentBatch.length;
      currentBatch = [];

      if (nextBatchPromise) {
        const result = await nextBatchPromise;
        currentBatch = result.frames;
        prevTime = result.lastTime;
        nextBatchPromise = null;
      }

      const percentComplete = (completedFrames / totalFrames) * 80;
      const elapsedMs = Date.now() - startMs;
      onProgress?.({
        currentFrame: completedFrames,
        totalFrames,
        percentComplete,
        elapsedMs,
        estimatedRemainingMs:
          percentComplete > 0
            ? (elapsedMs / percentComplete) * (80 - percentComplete)
            : 0,
      });
    }

    const result: NativeEncodeResult = await encoder.finalize();
    const blob = new Blob([result.mp4], { type: "video/mp4" });
    const durationMs = Date.now() - startMs;

    onProgress?.({
      currentFrame: totalFrames,
      totalFrames,
      percentComplete: 100,
      elapsedMs: durationMs,
      estimatedRemainingMs: 0,
    });

    return {
      blob,
      mimeType: "video/mp4",
      durationMs,
      fileSizeBytes: blob.size,
    };
  } catch (error) {
    await abort();
    throw error;
  } finally {
    worker.terminate();
  }
}

async function exportVideoWithWebCodecsEngine(
  config: NativeExportEngineConfig,
  webCodecsConfig: WebCodecsExportConfig
): Promise<FFmpegExportResult> {
  const {
    videoElement,
    dataset,
    keyframes,
    options,
    quality,
    totalFrames,
    fps,
    sourceClipStart,
    sourceClipDuration,
    playbackRate,
    onProgress,
    signal,
  } = config;
  const startMs = Date.now();
  const worker = createWorker();
  let encoder: WebCodecsExportEncoder | null = null;
  const metrics: ExportPerformanceMetrics = {
    pipeline: "webcodecs",
    framesRendered: 0,
    totalRenderMs: 0,
  };

  const audioSource =
    options.includeAudio && options.audioSourceBlob
      ? await options.audioSourceBlob.arrayBuffer().catch(() => null)
      : null;

  const abort = async () => {
    worker.postMessage({ type: "abort" satisfies ExportWorkerAbortMessage["type"] });
    worker.terminate();
    await encoder?.cancel();
  };

  const checkAbort = () => {
    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }
  };

try {
    const initMessage: ExportWorkerInitMessage = {
      type: "init",
      payload: buildWorkerInitPayload(options, {
        cursorEvents: legacyEventsToReplay(
          dataset.samples.map((sample) => ({
            t: sample.t,
            x: sample.x,
            y: sample.y,
            click: sample.click,
            cursorType: sample.cursorType,
          }))
        ),
        zoomKeyframes: keyframes,
        exportQuality: quality,
        outputMode: "video-frame",
        cursorCleanup: config.cursorCleanup,
      }),
    };

    const { cursorBitmapCache, packCursorBitmapCache } = await buildWorkerCursorBitmaps({
      cursorPackId: initMessage.payload.cursorPackId,
    });
    initMessage.payload.cursorBitmapCache = cursorBitmapCache;
    initMessage.payload.packCursorBitmapCache = packCursorBitmapCache;
    // ImageBitmaps transfer cheaply and cannot be cloned, so they must be listed.
    const cursorTransfers = [
      ...cursorBitmapCache.values(),
      ...packCursorBitmapCache.values(),
      ...(initMessage.payload.cursorCleanup?.patches.map((p) => p.data) ?? []),
    ];
    worker.postMessage(initMessage, cursorTransfers);
    await awaitWorkerReady(worker);
    checkAbort();

    encoder = new WebCodecsExportEncoder(
      {
        width: options.width,
        height: options.height,
        fps,
        quality: config.quality,
        playbackRate,
        audioSource,
        audioStartTime: sourceClipStart,
        audioDuration: sourceClipDuration,
      },
      webCodecsConfig
    );
    await encoder.start();

    const cameraOptions = {
      includeCamera: options.includeCamera,
      cameraStartTime: options.cameraStartTime,
      cameraEndTime: options.cameraEndTime,
      width: options.width,
    };

    const keyFrameInterval = Math.max(1, Math.round(fps * 2));
    let currentBatch: BatchFrameVideo[] = [];
    let nextBatchPromise: Promise<{
      frames: BatchFrameVideo[];
      lastTime: number;
    }> | null = null;
    let prevTime = -1;
    let completedFrames = 0;

    const initialBatchSize = Math.min(BATCH_SIZE, totalFrames);
    const first = await extractBatchVideo(
      videoElement,
      options.cameraVideoElement,
      cameraOptions,
      0,
      initialBatchSize,
      sourceClipStart,
      fps,
      playbackRate,
      prevTime,
      signal
    );
    currentBatch = first.frames;
    prevTime = first.lastTime;

    while (currentBatch.length > 0) {
      checkAbort();

      const batchFrameIndex = completedFrames + currentBatch.length;

      if (batchFrameIndex < totalFrames) {
        const nextSize = Math.min(BATCH_SIZE, totalFrames - batchFrameIndex);
        nextBatchPromise = extractBatchVideo(
          videoElement,
          options.cameraVideoElement,
          cameraOptions,
          batchFrameIndex,
          nextSize,
          sourceClipStart,
          fps,
          playbackRate,
          prevTime,
          signal
        );
      }

      const renderStart = performance.now();
      const rendered = await renderBatchVideo(worker, currentBatch);
      metrics.totalRenderMs += performance.now() - renderStart;
      metrics.framesRendered += currentBatch.length;

      await encoder.addFrameBatch(rendered, (i) => {
        const fi = completedFrames + i;
        return { keyFrame: fi === 0 || fi % keyFrameInterval === 0 };
      });

      completedFrames += currentBatch.length;
      currentBatch = [];

      if (nextBatchPromise) {
        const result = await nextBatchPromise;
        currentBatch = result.frames;
        prevTime = result.lastTime;
        nextBatchPromise = null;
      }

      const percentComplete = (completedFrames / totalFrames) * 80;
      const elapsedMs = Date.now() - startMs;
      onProgress?.({
        currentFrame: completedFrames,
        totalFrames,
        percentComplete,
        elapsedMs,
        estimatedRemainingMs:
          percentComplete > 0
            ? (elapsedMs / percentComplete) * (80 - percentComplete)
            : 0,
      });
    }

    const result: NativeEncodeResult = await encoder.finalize();
    const blob = new Blob([result.mp4], { type: "video/mp4" });
    const durationMs = Date.now() - startMs;
    const encoderMetrics = encoder.getMetrics();

    console.info("[ExportEngine] WebCodecs export metrics", {
      codec: encoder.codec,
      bitrate: encoder.bitrate,
      durationMs,
      averageRenderMs:
        metrics.framesRendered > 0
          ? metrics.totalRenderMs / metrics.framesRendered
          : 0,
      averageEncodeEnqueueMs:
        encoderMetrics.framesEncoded > 0
          ? encoderMetrics.totalEncodeEnqueueMs / encoderMetrics.framesEncoded
          : 0,
      chunksMuxed: encoderMetrics.chunksMuxed,
      encodedMB: encoderMetrics.encodedBytes / 1024 / 1024,
      totalMuxWaitMs: encoderMetrics.totalMuxWaitMs,
      maxEncodeQueueSize: encoderMetrics.maxEncodeQueueSize,
      maxMuxQueueDepth: encoderMetrics.maxMuxQueueDepth,
      backpressureWaits: encoderMetrics.backpressureWaits,
    });

    onProgress?.({
      currentFrame: totalFrames,
      totalFrames,
      percentComplete: 100,
      elapsedMs: durationMs,
      estimatedRemainingMs: 0,
    });

    return {
      blob,
      mimeType: "video/mp4",
      durationMs,
      fileSizeBytes: blob.size,
    };
  } catch (error) {
    await abort();
    throw error;
  } finally {
    encoder?.close();
    worker.terminate();
  }
}
