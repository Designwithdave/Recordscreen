/// <reference lib="webworker" />

import {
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

self.onmessage = async (event: MessageEvent<ExportWorkerInboundMessage>) => {
  try {
    const message = event.data;

    if (message.type === "abort") {
      self.close();
      return;
    }

    if (message.type === "init") {
      state = message.payload;
      canvas = new OffscreenCanvas(state.width, state.height);
      ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
      if (!ctx) {
        throw new Error("Failed to create export canvas context");
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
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
    });

    screenFrame.close();
    cameraFrame?.close();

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
