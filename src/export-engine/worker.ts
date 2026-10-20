/// <reference lib="webworker" />

import {
  buildStaticBackdropLayer,
  renderFrame,
  type ExportFrameRenderState,
} from "./frameRenderer";
import type {
  ExportWorkerInboundMessage,
  ExportWorkerOutboundMessage,
} from "./exportEngine";
import { renderShaderToBitmap } from "../lib/shaderSnapshot";
import type { SerializedCursorCleanup } from "./exportEngine";

declare const self: DedicatedWorkerGlobalScope;

let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;
let state: ExportFrameRenderState | null = null;
let cursorBitmap: ImageBitmap | null = null;
let outputMode: "rgba" | "video-frame" = "video-frame";
let staticLayer: OffscreenCanvas | null = null;
let staticLayerKey: string | null = null;
let cursorSearchHintObj: { idx: number } = { idx: 0 };
/**
 * Cursor glyphs, transferred from the main thread at init.
 *
 * `ImageBitmap` rather than `HTMLImageElement`: a worker has no DOM `Image`, and
 * `createImageBitmap` rejects SVG blobs in this Chromium build, so an
 * `HTMLImageElement` could neither be created here nor structured-cloned in.
 */
const cursorBitmapCache: Map<string, ImageBitmap> = new Map();
const packCursorBitmapCache: Map<string, ImageBitmap> = new Map();

function closeFrameSource(frame: ImageBitmap | VideoFrame | null | undefined): void {
  if (frame instanceof VideoFrame) {
    frame.close();
  } else {
    frame?.close();
  }
}

/**
 * Adopt the cursor glyphs the main thread decoded and transferred in.
 *
 * The worker deliberately does not decode artwork itself: it has no DOM `Image`,
 * and `createImageBitmap` rejects SVG blobs in this Chromium build, so decoding
 * here yielded nothing and every export silently lost its cursor. The main
 * thread decodes with `decodeSvgImage` and sends `ImageBitmap`s, which transfer
 * rather than clone.
 */
function adoptCursorBitmaps(payload: {
  cursorBitmapCache?: Map<string, ImageBitmap>;
  packCursorBitmapCache?: Map<string, ImageBitmap>;
}): void {
  for (const [type, bitmap] of payload.cursorBitmapCache ?? []) {
    cursorBitmapCache.set(type, bitmap);
  }
  for (const [key, bitmap] of payload.packCursorBitmapCache ?? []) {
    packCursorBitmapCache.set(key, bitmap);
  }
  cursorBitmap = cursorBitmapCache.get("default") ?? null;
}

function postMessageSafe(message: ExportWorkerOutboundMessage, transfer?: Transferable[]): void {
  self.postMessage(message, transfer ?? []);
}

function getStaticLayerKey(
  currentState: ExportFrameRenderState,
  screenWidth: number,
  screenHeight: number
): string {
  return JSON.stringify({
    canvas: [currentState.width, currentState.height],
    screen: [screenWidth, screenHeight],
    padding: currentState.scenePaddingPx,
    radius: currentState.borderRadius,
    shadow: currentState.shadowStrength,
    background: currentState.backgroundFill,
    // The backdrop bakes the card shadow, which now rides the card transform.
    // A worker is currently fresh per export (so this is constant), but leaving
    // it out of the key would silently serve a stale shadow if that ever changes.
    cardPanZoom: currentState.cardPanZoom,
  });
}

function ensureStaticLayer(
  currentState: ExportFrameRenderState,
  screenFrame: {
    image: CanvasImageSource;
    width: number;
    height: number;
  }
): OffscreenCanvas {
  const key = getStaticLayerKey(currentState, screenFrame.width, screenFrame.height);
  if (staticLayer && staticLayerKey === key) {
    return staticLayer;
  }

  const backdropCanvas = new OffscreenCanvas(currentState.width, currentState.height);
  const backdropCtx = backdropCanvas.getContext("2d", {
    alpha: false,
  });
  if (!backdropCtx) {
    throw new Error("Failed to create static export backdrop context");
  }

  backdropCtx.imageSmoothingEnabled = true;
  backdropCtx.imageSmoothingQuality = "medium";
  buildStaticBackdropLayer(backdropCtx, currentState, screenFrame);

  staticLayer = backdropCanvas;
  staticLayerKey = key;
  return backdropCanvas;
}

function stripAlphaToRGB24(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): ArrayBuffer {
  const pixelCount = width * height;
  const rgb = new Uint8Array(pixelCount * 3);
  for (let i = 0; i < pixelCount; i++) {
    const s = i * 4;
    const d = i * 3;
    rgb[d] = rgba[s];
    rgb[d + 1] = rgba[s + 1];
    rgb[d + 2] = rgba[s + 2];
  }
  return rgb.buffer;
}

/**
 * Shader background frame.
 *
 * Deliberately still an `ImageBitmap`: unlike the cursor glyphs, this comes from
 * `renderShaderToBitmap` and really is a bitmap. Cursor decoding is the only
 * thing that had to move to `<img>`.
 */
async function renderShaderFrame(time: number): Promise<ImageBitmap | null> {
  if (state?.backgroundMode !== "shader" || !state.shaderConfig) return null;
  const snapshot = await renderShaderToBitmap(state.shaderConfig, {
    width: state.width,
    height: state.height,
    // Export time is the source video time, making shader motion deterministic
    // and aligned with the same clock used by the live compositor.
    time,
    quality: state.exportQuality ?? "high",
  });
  return snapshot.fallback ? null : snapshot.bitmap;
}

self.onmessage = async (event: MessageEvent<ExportWorkerInboundMessage>) => {
  try {
    const message = event.data;

    if (message.type === "abort") {
      self.close();
      return;
    }

    if (message.type === "init") {
      /*
       * Rebuild the cursor-cleanup map from its serialised form.
       *
       * The transferred form is raw buffers because that is what `postMessage`
       * moves cheaply; `ImageData` is what `putImageData` needs. Done once at init
       * rather than per frame — the patch set is small and fixed, and rebuilding it
       * every frame would dominate the export.
       *
       * Detached first so the serialised shape never meets the renderer's
       * `Map<string, ImageData>` type, which would otherwise make the conversion
       * look like a type error rather than a deliberate boundary.
       */
      const incomingCleanup = (
        message.payload as { cursorCleanup?: unknown }
      ).cursorCleanup as SerializedCursorCleanup | undefined;
      state = { ...message.payload, cursorCleanup: undefined };
      if (incomingCleanup && Array.isArray(incomingCleanup.patches)) {
        const patches = new Map<string, ImageData>();
        for (const entry of incomingCleanup.patches) {
          patches.set(
            entry.key,
            new ImageData(new Uint8ClampedArray(entry.data), entry.width, entry.height),
          );
        }
        state.cursorCleanup = {
          patches,
          cellSize: incomingCleanup.cellSize,
          patchSize: incomingCleanup.patchSize,
          unusableCells: incomingCleanup.unusableCells,
        };
      }
      outputMode = message.payload.outputMode ?? "video-frame";
      staticLayer = null;
      staticLayerKey = null;
      cursorSearchHintObj = { idx: 0 };
      canvas = new OffscreenCanvas(state.width, state.height);
      ctx = canvas.getContext("2d", {
        alpha: false,
        willReadFrequently: outputMode === "rgba",
      });
      if (!ctx) {
        throw new Error("Failed to create export canvas context");
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality =
        message.payload.exportQuality === "high" ? "high" : "medium";
      adoptCursorBitmaps(message.payload);
      if (state) state.packCursorBitmapCache = packCursorBitmapCache;

      postMessageSafe({ type: "ready" });
      return;
    }

    if (!state || !canvas || !ctx) {
      throw new Error("Export worker is not initialized");
    }

    if (message.type === "render-batch") {
      const frames = message.payload.frames;
      const results: Array<{ frameIndex: number; buffer: ArrayBuffer }> = [];

      for (const frameData of frames) {
        const {
          frameIndex,
          time,
          prevTime,
          screenFrame: sf,
          screenWidth: sw,
          screenHeight: sh,
          cameraFrame: cf,
          cameraWidth: cw,
          cameraHeight: ch,
        } = frameData;

        const shaderFrame = await renderShaderFrame(time);
        const backdrop = state.backgroundMode === "shader" ? null : ensureStaticLayer(state, {
          image: sf,
          width: sw,
          height: sh,
        });

        renderFrame({
          ctx,
          time,
          prevTime,
          state,
          screenFrame: { image: sf, width: sw, height: sh },
          cameraFrame:
            cf && cw && ch
              ? { image: cf, width: cw, height: ch }
              : null,
          cursorBitmap,
          cursorSearchHint: cursorSearchHintObj,
          staticLayer: backdrop,
          shaderFrame,
        });

        shaderFrame?.close();

        closeFrameSource(sf);
        closeFrameSource(cf);

        const imageData = ctx.getImageData(0, 0, state.width, state.height);
        results.push({
          frameIndex,
          buffer: stripAlphaToRGB24(imageData.data, state.width, state.height),
        });
      }

      const transfers = results.map((r) => r.buffer);
      postMessageSafe(
        { type: "batch-frames-rendered", payload: { frames: results } },
        transfers
      );
      return;
    }

    if (message.type === "render-batch-video") {
      if (typeof VideoFrame === "undefined") {
        throw new Error("VideoFrame is not available in export worker");
      }

      const frames = message.payload.frames;
      const results: Array<{
        frameIndex: number;
        timestampUs: number;
        frame: VideoFrame;
      }> = [];

      for (const frameData of frames) {
        const {
          frameIndex,
          time,
          prevTime,
          screenFrame: sf,
          screenWidth: sw,
          screenHeight: sh,
          cameraFrame: cf,
          cameraWidth: cw,
          cameraHeight: ch,
        } = frameData;
        const outputTimestampUs = frameData.outputTimestampUs ?? 0;

        const shaderFrame = await renderShaderFrame(time);
        const backdrop = state.backgroundMode === "shader" ? null : ensureStaticLayer(state, {
          image: sf,
          width: sw,
          height: sh,
        });

        renderFrame({
          ctx,
          time,
          prevTime,
          state,
          screenFrame: { image: sf, width: sw, height: sh },
          cameraFrame:
            cf && cw && ch
              ? { image: cf, width: cw, height: ch }
              : null,
          cursorBitmap,
          cursorSearchHint: cursorSearchHintObj,
          staticLayer: backdrop,
          shaderFrame,
        });

        shaderFrame?.close();

        closeFrameSource(sf);
        closeFrameSource(cf);

        const frame = new VideoFrame(canvas, {
          timestamp: outputTimestampUs,
        });
        results.push({ frameIndex, timestampUs: outputTimestampUs, frame });
      }

      const transfers = results.map((r) => r.frame as Transferable);
      postMessageSafe(
        { type: "batch-video-frames-rendered", payload: { frames: results } },
        transfers
      );
      return;
    }

    const {
      frameIndex,
      time,
      prevTime,
      screenFrame,
      screenWidth,
      screenHeight,
      cameraFrame,
      cameraWidth,
      cameraHeight,
    } = message.payload;
    const shaderFrame = await renderShaderFrame(time);
    const backdrop = state.backgroundMode === "shader" ? null : ensureStaticLayer(state, {
      image: screenFrame,
      width: screenWidth,
      height: screenHeight,
    });

    if (!state.cursorBitmapCache) {
      state.cursorBitmapCache = cursorBitmapCache;
    }
    if (!state.packCursorBitmapCache && packCursorBitmapCache.size > 0) {
      state.packCursorBitmapCache = packCursorBitmapCache;
    }

    renderFrame({
      ctx,
      time,
      prevTime,
      state,
      screenFrame: {
        image: screenFrame,
        width: screenWidth,
        height: screenHeight,
      },
      cameraFrame:
        cameraFrame && cameraWidth && cameraHeight
          ? {
              image: cameraFrame,
              width: cameraWidth,
              height: cameraHeight,
            }
          : null,
      cursorBitmap,
      staticLayer: backdrop,
      shaderFrame,
    });

    shaderFrame?.close();

    closeFrameSource(screenFrame);
    closeFrameSource(cameraFrame);

    if (outputMode === "video-frame") {
      if (typeof VideoFrame === "undefined") {
        throw new Error("VideoFrame is not available in export worker");
      }

      const frame = new VideoFrame(canvas, {
        timestamp: message.payload.outputTimestampUs ?? 0,
      });
      postMessageSafe(
        {
          type: "video-frame-rendered",
          payload: {
            frameIndex,
            frame,
          },
        },
        [frame]
      );
      return;
    }

    const imageData = ctx.getImageData(0, 0, state.width, state.height);
    const rgbBuffer = stripAlphaToRGB24(imageData.data, state.width, state.height);
    postMessageSafe(
      {
        type: "frame-rendered",
        payload: {
          frameIndex,
          buffer: rgbBuffer,
        },
      },
      [rgbBuffer]
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown export worker error";
    postMessageSafe({ type: "error", payload: { message } });
  }
};
