import { useEffect, useRef, type RefObject } from "react";
import type { ZoomEngineConfig, ZoomEngineState } from "./types";

/**
 * Paints a spotlight overlay onto a canvas:
 * 1. Fills the whole canvas with `rgba(0,0,0,dimAmount)`.
 * 2. Uses `destination-out` to punch a radial-gradient hole around the cursor so
 *    the halo (inner radius `radius * 0.6`) stays fully transparent while the
 *    dim fades back in by the outer radius.
 *
 * The result is a soft pool of light around the cursor with a dimmed surround.
 */
export function renderSpotlightOverlay(
  ctx: CanvasRenderingContext2D,
  cursorX: number,
  cursorY: number,
  radius: number,
  dimAmount: number,
  screenWidth: number,
  screenHeight: number
): void {
  if (screenWidth <= 0 || screenHeight <= 0 || radius <= 0) return;
  const dim = Math.min(1, Math.max(0, dimAmount));
  const inner = Math.max(1, radius * 0.6);
  const outer = Math.max(inner + 1, radius);

  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = `rgba(0, 0, 0, ${dim})`;
  ctx.fillRect(0, 0, screenWidth, screenHeight);

  ctx.globalCompositeOperation = "destination-out";
  const gradient = ctx.createRadialGradient(cursorX, cursorY, inner, cursorX, cursorY, outer);
  gradient.addColorStop(0, "rgba(0, 0, 0, 1)");
  gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, screenWidth, screenHeight);
  ctx.restore();
}

/**
 * Drives a canvas with a `requestAnimationFrame` loop that re-renders the
 * spotlight overlay on every frame. It draws nothing (and clears the canvas)
 * while the active preset is not `spotlight`, and can be disabled entirely via
 * `enabled` — e.g. during recording, when the {@link ZoomRecordingBridge} owns
 * the output canvas instead.
 */
export function useSpotlightOverlay(
  canvasRef: RefObject<HTMLCanvasElement | null> | null,
  engineState: ZoomEngineState,
  config: ZoomEngineConfig,
  enabled = true
): void {
  const stateRef = useRef(engineState);
  stateRef.current = engineState;
  const configRef = useRef(config);
  configRef.current = config;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    let raf = 0;
    const render = () => {
      raf = requestAnimationFrame(render);
      const canvas = canvasRef?.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d", { willReadFrequently: false });
      if (!ctx) return;
      const state = stateRef.current;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (enabledRef.current && state.activePreset === "spotlight") {
        renderSpotlightOverlay(
          ctx,
          state.cursorScreenX,
          state.cursorScreenY,
          configRef.current.spotlightRadius,
          configRef.current.spotlightDim,
          canvas.width,
          canvas.height
        );
      }
    };
    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [canvasRef]);
}
