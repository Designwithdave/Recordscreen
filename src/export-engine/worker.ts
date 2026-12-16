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
import { getCursorImageBitmap } from "../lib/cursorImages";
import { rasterizeCursorSvg } from "../lib/cursorRaster";
import type { CursorType } from "../lib/cursorSettings";
import { getCursorPack, type CursorPack } from "../lib/cursorPack";
import { renderShaderToBitmap } from "../lib/shaderSnapshot";

declare const self: DedicatedWorkerGlobalScope;

let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;
let state: ExportFrameRenderState | null = null;
let cursorBitmap: ImageBitmap | null = null;
let outputMode: "rgba" | "jpeg" | "video-frame" = "video-frame";
let staticLayer: OffscreenCanvas | null = null;
let staticLayerKey: string | null = null;
let cursorSearchHintObj: { idx: number } = { idx: 0 };
const cursorBitmapCache: Map<string, ImageBitmap> = new Map();
const packCursorBitmapCache: Map<string, ImageBitmap> = new Map();

function closeFrameSource(frame: ImageBitmap | VideoFrame | null | undefined): void {
  frame?.close();
}

async function preloadCursorBitmaps(): Promise<void> {
  const types: CursorType[] = [
    "default", "pointer", "text", "crosshair", "wait", "move",
    "resize-ns", "resize-ew", "resize-nesw", "resize-nwse",
    "not-allowed", "help", "progress", "zoom-in", "zoom-out",
    "grab", "grabbing", "custom",
  ];
  await Promise.all(
    types.map(async (t) => {
      const bmp = await getCursorImageBitmap(t);
      if (bmp) cursorBitmapCache.set(t, bmp);
    })
  );
  cursorBitmap = cursorBitmapCache.get("default") ?? null;
}

async function preloadPackCursorBitmaps(packId: string, suppliedPack?: CursorPack | null): Promise<void> {
  const pack = suppliedPack ?? getCursorPack(packId);
  if (!pack) return;

  const types = Object.keys(pack.cursors) as CursorType[];
  for (const type of types) {
    const cursor = pack.cursors[type];
    if (!cursor?.svg) continue;
    const bitmap = await rasterizeCursorSvg(cursor.svg);
    if (bitmap) packCursorBitmapCache.set(`${packId}:${type}`, bitmap);
  }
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
      state = message.payload;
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
      // Prefer the bitmaps the engine rasterized on the main thread: Chromium
      // can't decode SVG in a worker, so the worker's own preload comes back
      // empty there and the export used to draw a stock arrow instead.
      const supplied = message.payload.cursorBitmaps;
      if (supplied && Object.keys(supplied.system).length > 0) {
        cursorBitmapCache.clear();
        for (const [type, bitmap] of Object.entries(supplied.system)) {
          cursorBitmapCache.set(type, bitmap);
        }
        cursorBitmap = cursorBitmapCache.get("default") ?? null;
      } else {
        await preloadCursorBitmaps();
      }
      if (state) state.cursorBitmapCache = cursorBitmapCache;

      packCursorBitmapCache.clear();
      if (message.payload.cursorPackId) {
        if (supplied && Object.keys(supplied.pack).length > 0) {
          for (const [key, bitmap] of Object.entries(supplied.pack)) {
            packCursorBitmapCache.set(key, bitmap);
          }
        } else {
          await preloadPackCursorBitmaps(message.payload.cursorPackId, message.payload.cursorPack);
        }
        if (state) state.packCursorBitmapCache = packCursorBitmapCache;
      }

      postMessageSafe({ type: "ready" });
      return;
    }

    if (!state || !canvas || !ctx) {
      throw new Error("Export worker is not initialized");
    }

    if (message.type === "render-batch") {
      const frames = message.payload.frames;
      const results: Array<{ frameIndex: number; buffer: ArrayBuffer }> = [];
      let compositeMs = 0;
      let jpegEncodeMs = 0;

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
          cameraMask: cm,
        } = frameData;

        const shaderFrame = await renderShaderFrame(time);
        const backdrop = state.backgroundMode === "shader" ? null : ensureStaticLayer(state, {
          image: sf,
          width: sw,
          height: sh,
        });

        const compositeStartedAt = performance.now();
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
          cameraMask: cm ? { image: cm, width: cm.width, height: cm.height } : null,
          cursorBitmap,
          cursorSearchHint: cursorSearchHintObj,
          staticLayer: backdrop,
          shaderFrame,
        });
        compositeMs += performance.now() - compositeStartedAt;

        shaderFrame?.close();

        closeFrameSource(sf);
        closeFrameSource(cf);
        cm?.close();

        if (outputMode === "jpeg") {
          const jpegStartedAt = performance.now();
          const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.94 });
          results.push({ frameIndex, buffer: await blob.arrayBuffer() });
          jpegEncodeMs += performance.now() - jpegStartedAt;
        } else {
          const imageData = ctx.getImageData(0, 0, state.width, state.height);
          results.push({
            frameIndex,
            // Transfer the canvas RGBA buffer directly without a per-pixel copy.
            buffer: imageData.data.buffer as ArrayBuffer,
          });
        }
      }

      const transfers = results.map((r) => r.buffer);
      postMessageSafe(
        {
          type: "batch-frames-rendered",
          payload: { frames: results, timings: { compositeMs, jpegEncodeMs } },
        },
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
          cameraMask: cm,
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
          cameraMask: cm ? { image: cm, width: cm.width, height: cm.height } : null,
          cursorBitmap,
          cursorSearchHint: cursorSearchHintObj,
          staticLayer: backdrop,
          shaderFrame,
        });

        shaderFrame?.close();

        closeFrameSource(sf);
        closeFrameSource(cf);
        cm?.close();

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
      cameraMask,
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
      cameraMask: cameraMask ? { image: cameraMask, width: cameraMask.width, height: cameraMask.height } : null,
      cursorBitmap,
      staticLayer: backdrop,
      shaderFrame,
    });

    shaderFrame?.close();

    closeFrameSource(screenFrame);
    closeFrameSource(cameraFrame);
    cameraMask?.close();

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

    if (outputMode === "jpeg") {
      if (!canvas) throw new Error("Export canvas is not initialized");
      const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.94 });
      const buffer = await jpeg.arrayBuffer();
      postMessageSafe(
        {
          type: "frame-rendered",
          payload: { frameIndex, buffer },
        },
        [buffer],
      );
      return;
    }

    const imageData = ctx.getImageData(0, 0, state.width, state.height);
    const rgbaBuffer = imageData.data.buffer as ArrayBuffer;
    postMessageSafe(
      {
        type: "frame-rendered",
        payload: {
          frameIndex,
          buffer: rgbaBuffer,
        },
      },
      [rgbaBuffer]
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown export worker error";
    postMessageSafe({
      type: "error",
      payload: { message },
    });
  }
};
