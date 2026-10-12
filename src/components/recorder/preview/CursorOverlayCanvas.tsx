/**
 * CursorOverlayCanvas — the editor's cursor, drawn by the same code as the export.
 *
 * ── Why a canvas and not DOM ──────────────────────────────────────────────────
 * The overlay used to be four layers of DOM: an `<img>` holding a base64 SVG for
 * packs, a hardcoded inline `<svg>` arrow for everything else, a `<div>` for the
 * spotlight and another for the click ripple. None of that is the code the export
 * runs, so the two could disagree — and did:
 *
 *   • the DOM branch only had one shape, so a recorded I-beam or hand replayed as
 *     an arrow while the export drew the correct glyph;
 *   • size came from the pack's authored pixels instead of
 *     `cardWidth * CURSOR_CARD_FRACTION`, so the preview cursor was a different
 *     size from the exported one;
 *   • the hotspot was applied as CSS margins on the child while a scale was
 *     applied about the *parent's* top-left, so the hotspot drifted as the size
 *     changed;
 *   • motion blur and the dot trail — both live in the export — had no preview
 *     equivalent at all.
 *
 * Rendering through `drawCursorWithEffects` + `drawMotionBlurTrail` makes the
 * preview and the export the same functions reading the same numbers, which is
 * the invariant the rest of the cursor code is already built around
 * (see `cursorSpringConfig.ts` and `sprungSmoother.ts`).
 *
 * ── No React in the frame loop ───────────────────────────────────────────────
 * Position, visibility, speed scale and click progress all arrive as framer
 * MotionValues, read with `.get()` inside one `requestAnimationFrame` loop. This
 * component re-renders only when the *cursor type* or the card size changes.
 */

import { useEffect, useRef } from "react";
import type { MotionValue } from "framer-motion";
import {
  drawCursorWithEffects,
  drawVectorCursor,
  drawMotionBlurTrail,
  cursorStyleNeedsBitmap,
  computeMotionBlurTrail,
  type CursorTrailPoint,
} from "@/lib/cursorRenderer";
import { getCursorHotspotFraction, getCachedCursorBitmap, resolveCursorArtwork } from "@/lib/cursorArtwork";
import { CURSOR_CARD_FRACTION } from "@/lib/cursorSettings";
import type { CursorType } from "@/lib/cursorSettings";

/** Ring of recent cursor positions used to build the motion-blur trail. */
const TRAIL_CAPACITY = 24;

export interface CursorOverlayCanvasProps {
  /** Card box in CSS pixels. The overlay's percentage space maps onto this. */
  width: number;
  height: number;
  /** Cursor position as a 0..100 percentage of the card. */
  xPct: MotionValue<number>;
  yPct: MotionValue<number>;
  /** 0..1 — the live tracker's "the pointer is in frame" signal. */
  visible: MotionValue<number>;
  /** Velocity shrink, from `computeSpeedCursorScale`. */
  speedScale: MotionValue<number>;
  /** 0..1 ripple progress, or < 0 for none. */
  clickProgress: MotionValue<number>;
  /** Recorded cursor type; selects the glyph. */
  cursorType: CursorType;
  /** Pack to draw from, or null for the built-in glyph set. */
  packId: string | null;
  /** Sprite scale relative to the reference size. */
  scale: number;
  /**
   * Shape preset. `dot` and `ring` are drawn as vectors and honour the colours
   * below; `default` and `custom-svg` use artwork.
   *
   * This prop was missing entirely, which is why the Cursor Style buttons did
   * nothing in the preview while they worked in the export.
   */
  cursorStyle?: "default" | "dot" | "ring" | "custom-svg";
  /** Colour for the vector styles. Ignored when artwork is used. */
  cursorColor?: string;
  /** Accent (outline/ring) colour for the vector styles. */
  accentColor?: string;
  /** Fading dot trail behind the cursor — a vector-style effect. */
  showTrail?: boolean;
  trailFade?: number;
  shadowEnabled: boolean;
  spotlightEnabled: boolean;
  /**
   * Tracking ring around the cursor. Off by default.
   *
   * Optional rather than required: this component's props are read by
   * `Editor.tsx`, which changes independently, and a newly added effect flag
   * should degrade to "off" at an existing call site rather than break it.
   */
  highlightRingEnabled?: boolean;
  clickAnimationEnabled: boolean;
  motionBlurEnabled: boolean;
  motionBlurStrength?: number;
  motionBlurSamples?: number;
  /** Whether the overlay should paint at all. */
  enabled: boolean;
  /**
   * Ignore clicks for the ripple. Mirrors the export's respect for
   * `prefers-reduced-motion`.
   */
  reducedMotion?: boolean;
}

export default function CursorOverlayCanvas({
  width,
  height,
  xPct,
  yPct,
  visible,
  speedScale,
  clickProgress,
  cursorType,
  packId,
  scale,
  cursorStyle = "default",
  cursorColor,
  accentColor,
  showTrail = false,
  trailFade = 0.18,
  shadowEnabled,
  spotlightEnabled,
  highlightRingEnabled = false,
  clickAnimationEnabled,
  motionBlurEnabled,
  motionBlurStrength,
  motionBlurSamples,
  enabled,
  reducedMotion = false,
}: CursorOverlayCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const trailRef = useRef<CursorTrailPoint[]>([]);
  const lastTimeRef = useRef<number>(0);

  // Effects are read inside the frame loop, which must not re-subscribe per
  // change — they are read from this ref so a toggle takes effect on the next
  // frame without restarting the loop.
  const settingsRef = useRef({
    scale,
    cursorStyle,
    cursorColor,
    accentColor,
    showTrail,
    trailFade,
    shadowEnabled,
    spotlightEnabled,
    highlightRingEnabled,
    clickAnimationEnabled,
    motionBlurEnabled,
    motionBlurStrength,
    motionBlurSamples,
    reducedMotion,
  });
  settingsRef.current = {
    scale,
    cursorStyle,
    cursorColor,
    accentColor,
    showTrail,
    trailFade,
    shadowEnabled,
    spotlightEnabled,
    highlightRingEnabled,
    clickAnimationEnabled,
    motionBlurEnabled,
    motionBlurStrength,
    motionBlurSamples,
    reducedMotion,
  };

  const identityRef = useRef({ cursorType, packId });
  identityRef.current = { cursorType, packId };

  // Resolve the glyph ahead of the first paint so playback does not open with a
  // missing cursor. Bitmaps are cached by `cursorArtwork`, so this is a map read
  // for every frame after the first.
  useEffect(() => {
    let cancelled = false;
    void resolveCursorArtwork(packId, cursorType).then(() => {
      if (cancelled) return;
      trailRef.current = [];
    });
    return () => {
      cancelled = true;
    };
  }, [packId, cursorType]);

  // Resize the backing store on box or DPR change.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    trailRef.current = [];
  }, [width, height]);

  useEffect(() => {
    if (!enabled || width <= 0 || height <= 0) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let raf: number | null = null;

    const tick = (nowMs: number) => {
      raf = requestAnimationFrame(tick);

      const canvasNow = canvasRef.current;
      if (!canvasNow) return;
      const ctxNow = canvasNow.getContext("2d");
      if (!ctxNow) return;

      const s = settingsRef.current;
      const { cursorType: type, packId: pack } = identityRef.current;

      ctxNow.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctxNow.clearRect(0, 0, canvasNow.width, canvasNow.height);

      if (s.reducedMotion) return;

      // `visible` is the live tracker's in-frame signal; during playback the hook
      // pins it to 1 for a loaded take.
      const opacity = visible.get();
      if (opacity <= 0.001) {
        trailRef.current = [];
        return;
      }

      const bitmap = getCachedCursorBitmap(pack, type);

      const px = (xPct.get() / 100) * width;
      const py = (yPct.get() / 100) * height;

      // Reference sprite size: a fraction of the card, the same relationship the
      // export uses (`baseSize = cardRect.width * cursorSizeFraction`). Sizing
      // from the pack's authored pixels instead is what made the preview cursor a
      // different size from the exported one.
      const baseSize = width * CURSOR_CARD_FRACTION;
      const appliedScale = s.scale * speedScale.get();
      const { x: hotspotX, y: hotspotY } = getCursorHotspotFraction(pack, type);

      /*
       * ── Shape, colour and artwork ───────────────────────────────────────────
       * Mirrors the export's branch (`frameRenderer`, `cursorStyleNeedsBitmap`)
       * exactly. It used to be absent here, which is why the Cursor Style,
       * Cursor Color and Accent Color controls in the inspector did nothing in
       * the preview while still working in the exported file — the definition of
       * a control that appears broken.
       *
       * `dot` and `ring` are vector presets and take the chosen colours.
       * Everything else is artwork, where the colours belong to the image.
       */
      const wantsArtwork = cursorStyleNeedsBitmap(s.cursorStyle);
      if (!wantsArtwork) {
        drawVectorCursor(ctxNow, px, py, {
          style: s.cursorStyle === "custom-svg" ? "default" : s.cursorStyle,
          size: baseSize * appliedScale,
          color: s.cursorColor,
          accentColor: s.accentColor,
          trail: s.showTrail ? trailRef.current : [],
          trailFade: s.trailFade,
        });
        return;
      }

      // Artwork wanted but not decoded yet (first frame of a freshly picked
      // pack). Fall back to the vector arrow rather than drawing nothing: an
      // invisible cursor is indistinguishable from a broken one, and this
      // resolves within a frame or two on its own.
      if (!bitmap) {
        drawVectorCursor(ctxNow, px, py, {
          style: "default",
          size: baseSize * appliedScale,
          color: s.cursorColor ?? "#ffffff",
          accentColor: s.accentColor ?? "#fbbf24",
        });
        return;
      }

      // ── Motion blur trail ────────────────────────────────────────────────
      // Fed whenever *either* effect needs history. `showTrail` is a separate
      // setting from motion blur, and clearing the buffer whenever blur was off
      // left the dot trail with nothing to draw.
      const nowSec = nowMs / 1000;
      if (s.motionBlurEnabled || s.showTrail) {
        const trail = trailRef.current;
        // The reference position changes, not the clock: during playback the
        // video is the clock, so a wall-clock gap says nothing about speed.
        const last = trail[trail.length - 1];
        const moved = !last || Math.abs(last.x - px) > 0.01 || Math.abs(last.y - py) > 0.01;
        if (moved) {
          if (lastTimeRef.current > 0) {
            trail.push({ x: px, y: py, t: nowSec });
            if (trail.length > TRAIL_CAPACITY) trail.shift();
          }
          lastTimeRef.current = nowSec;
        }

        if (s.motionBlurEnabled && bitmap) {
          const ghosts = computeMotionBlurTrail(trail, {
            strength: s.motionBlurStrength,
            sampleCount: s.motionBlurSamples,
            regionWidthPx: width,
            regionHeightPx: height,
          });
          if (ghosts.length > 0) {
            drawMotionBlurTrail(
              ctxNow,
              bitmap,
              ghosts,
              { x: hotspotX, y: hotspotY },
              baseSize * appliedScale
            );
          }
        }
      } else {
        trailRef.current = [];
        lastTimeRef.current = 0;
      }

      // ── Spotlight, click ripple, sprite + shadow ─────────────────────────
      // Exactly the call the export makes, with the same argument order.
      drawCursorWithEffects(
        ctxNow,
        bitmap,
        px,
        py,
        appliedScale,
        {
          shadowEnabled: s.shadowEnabled,
          spotlightEnabled: s.spotlightEnabled,
          highlightRingEnabled: s.highlightRingEnabled,
          clickAnimationEnabled: s.clickAnimationEnabled,
        },
        s.clickAnimationEnabled ? clickProgress.get() : -1,
        hotspotX,
        hotspotY,
        baseSize
      );

      // `visible` is a 0..1 fade in the live path; honour it as an alpha so an
      // off-canvas pointer fades rather than snapping.
      if (opacity < 1) ctxNow.globalAlpha = opacity;
    };

    raf = requestAnimationFrame(tick);
    return () => {
      if (raf !== null) cancelAnimationFrame(raf);
    };
  }, [enabled, width, height, xPct, yPct, visible, speedScale, clickProgress]);

  if (!enabled || width <= 0 || height <= 0) return null;

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0"
      aria-hidden="true"
    />
  );
}