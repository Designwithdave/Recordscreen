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

declare const self: DedicatedWorkerGlobalScope;

const CURSOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="white" stroke="black" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l7.07 17 2.51-7.39L21 11.07z"/></svg>`;

let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;
let state: ExportFrameRenderState | null = null;
let cursorBitmap: ImageBitmap | null = null;
let outputMode: "rgba" | "video-frame" = "video-frame";
let staticLayer: OffscreenCanvas | null = null;
let staticLayerKey: string | null = null;

function closeFrameSource(frame: ImageBitmap | VideoFrame | null | undefined): void {
  frame?.close();
}

async function getCursorBitmap(): Promise<ImageBitmap | null> {
  if (cursorBitmap) {
    return cursorBitmap;
  }

  try {
    const blob = new Blob([CURSOR_SVG], { type: "image/svg+xml" });
    cursorBitmap = await createImageBitmap(blob);
    return cursorBitmap;
  } catch {
    return null;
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
      await getCursorBitmap();
      postMessageSafe({ type: "ready" });
      return;
    }

    if (!state || !canvas || !ctx) {
      throw new Error("Export worker is not initialized");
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
    const backdrop = ensureStaticLayer(state, {
      image: screenFrame,
      width: screenWidth,
      height: screenHeight,
    });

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
    });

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
    postMessageSafe(
      {
        type: "frame-rendered",
        payload: {
          frameIndex,
          buffer: imageData.data.buffer,
        },
      },
      [imageData.data.buffer]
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
