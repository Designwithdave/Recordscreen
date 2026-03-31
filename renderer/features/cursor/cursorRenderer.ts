/**
 * Cursor Renderer — renderer feature
 *
 * React hook that draws a custom cursor overlay on a canvas element,
 * positioned from cursor telemetry data.
 *
 * The rendered cursor is:
 *   - A hardware-accurate circle at the cursor's recorded position
 *   - Click-pulse animation on click samples
 *   - Composited on top of the video (preview) or into the video (export)
 *
 * Usage:
 *   const { canvasRef, renderAtTime } = useCursorRenderer({ samples });
 *   // Attach canvasRef to a <canvas> element overlaid on the video
 *   // Call renderAtTime(currentTime) in your video timeupdate handler
 */

import { useRef, useCallback } from "react";
import type { CursorSample } from "../../../../shared/types";
import { bisectLeft, interpolateCursorPosition } from "../../../../shared/utils/interpolation";
import { recordingPercentToPixels } from "../../lib/mapping";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CursorRenderOptions {
  /** Cursor circle radius in canvas pixels */
  radius?: number;
  /** Cursor fill color */
  color?: string;
  /** Click pulse ring color */
  pulseColor?: string;
  /** Show click pulse animation */
  showPulse?: boolean;
  /** Scale factor for HiDPI canvases */
  dpr?: number;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useCursorRenderer(options: CursorRenderOptions = {}) {
  const {
    radius = 8,
    color = "rgba(255, 255, 255, 0.95)",
    pulseColor = "rgba(120, 80, 255, 0.7)",
    showPulse = true,
    dpr = typeof window !== "undefined" ? window.devicePixelRatio : 1,
  } = options;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFrameRef = useRef<number | null>(null);

  /**
   * Render the cursor at a specific video time.
   *
   * @param samples  - sorted cursor samples from the dataset
   * @param time     - current video time in seconds
   * @param width    - canvas logical width (CSS pixels)
   * @param height   - canvas logical height (CSS pixels)
   */
  const renderAtTime = useCallback(
    (
      samples: CursorSample[],
      time: number,
      width: number,
      height: number
    ) => {
      const canvas = canvasRef.current;
      if (!canvas || samples.length < 2) return;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      // HiDPI canvas
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.scale(dpr, dpr);

      // Clear
      ctx.clearRect(0, 0, width, height);

      // Find surrounding samples
      const times = samples.map((s) => s.t);
      const idx = bisectLeft(times, time);

      if (idx < 0) return;

      const before = samples[idx];
      const after = samples[Math.min(idx + 1, samples.length - 1)];

      const { x: pctX, y: pctY } = interpolateCursorPosition(
        before.x,
        before.y,
        before.t,
        after.x,
        after.y,
        after.t,
        time
      );

      const [cx, cy] = recordingPercentToPixels(pctX, pctY, width, height);

      // Is there a click near this time? (within 0.1s)
      const nearClick = samples.some((s) => s.click && Math.abs(s.t - time) < 0.1);

      // Click pulse ring
      if (showPulse && nearClick) {
        const pulseRadius = radius * 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, pulseRadius, 0, Math.PI * 2);
        ctx.strokeStyle = pulseColor;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Outer ring (white with shadow for visibility on any background)
      ctx.shadowColor = "rgba(0,0,0,0.6)";
      ctx.shadowBlur = 4;

      ctx.beginPath();
      ctx.arc(cx, cy, radius + 1.5, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(0,0,0,0.5)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Cursor dot
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    },
    [radius, color, pulseColor, showPulse, dpr]
  );

  /**
   * Clear the canvas.
   */
  const clear = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  }, []);

  return { canvasRef, renderAtTime, clear };
}
