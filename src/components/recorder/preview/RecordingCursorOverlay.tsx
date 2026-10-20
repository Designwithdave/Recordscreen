/**
 * RecordingCursorOverlay — the pointer you see while recording, and nothing more.
 *
 * ── Why this exists ───────────────────────────────────────────────────────────
 * The recorder used to paint the cursor onto the same canvas that
 * `canvas.captureStream()`s, which put it permanently into `screen.webm`. That
 * defeated the `cursor.json` sidecar entirely: the telemetry exists precisely so
 * the cursor can be re-rendered later, and a baked copy can never be restyled.
 * The recorded canvas is now cursor-free (see `setupCanvasPipeline`), so the
 * preview needs its own layer — which is this.
 *
 * ── What it is not ────────────────────────────────────────────────────────────
 * Nothing drawn here reaches the file. The export renders the cursor from the
 * dataset in its own pass. This exists purely so the recording view still looks
 * like what is being recorded, because a preview with no pointer at all reads as
 * broken.
 *
 * ── Position source ───────────────────────────────────────────────────────────
 * The native telemetry feed (`onTelemetryBatch`) — the same samples that get
 * written to `cursor.json`. Deliberately not DOM mouse events: those would be a
 * second, disagreeing position source, and a preview cursor that lags or
 * disagrees with the export is worse than none.
 */

import React, { useEffect, useRef } from "react";
import { isElectron, nativeBridge, type NativeCursorSample } from "@/lib/nativeBridge";
import { LiveCursorTracker } from "@/lib/liveCursorTracker";
import { drawCursorWithEffects, drawVectorCursor } from "@/lib/cursorRenderer";
import { computeSpeedCursorScale } from "@/lib/cursorSettings";
import { computeContainedRect } from "@/lib/canvasCompositor";
import { Z_INDEX } from "@/lib/zIndex";

export interface RecordingCursorOverlayConfig {
  visible: boolean;
  size: number;
  style: "default" | "dot" | "ring" | "custom-svg";
  color: string;
  accentColor: string;
  spotlight: boolean;
  highlightRing: boolean;
  speedScale: boolean;
  svgWidth: number;
  svgHeight: number;
  hotspotX: number;
  hotspotY: number;
  trail: boolean;
  trailLength: number;
  trailFade: number;
  motionBlur: boolean;
  motionBlurStrength: number;
  motionBlurSamples: number;
}

export interface RecordingCursorOverlayProps {
  /** Cursor appearance, from the recorder's current settings. */
  config: RecordingCursorOverlayConfig;
  /** Cursor pack artwork (SVG data), or null for the built-in glyphs. */
  svg?: string | null;
  /** Only draw while a recording is actually running. */
  active: boolean;
  /**
   * The `<video>` showing the capture, used to resolve `object-contain`
   * letterboxing.
   *
   * Telemetry is a percentage of the capture region, but the preview video fits
   * inside its box rather than filling it. Without this the preview cursor
   * drifts toward the centre on any frame whose aspect ratio differs from
   * 16:9 — the exact discrepancy this component exists to avoid. Pass the
   * element the video is actually rendering into.
   */
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  className?: string;
}

export default function RecordingCursorOverlay({
  config,
  svg = null,
  active,
  videoRef,
  className,
}: RecordingCursorOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // The interpolator must outlive re-renders and never be rebuilt: recreating it
  // mid-recording discards its velocity estimate and the cursor visibly stalls.
  const trackerRef = useRef<LiveCursorTracker | null>(null);
  if (trackerRef.current === null) trackerRef.current = new LiveCursorTracker();

  // Read inside the frame loop, so settings changes apply on the next frame
  // without tearing down the loop or the telemetry subscription.
  const configRef = useRef(config);
  configRef.current = config;

  const artworkRef = useRef<{ url: string | null; image: HTMLImageElement | null }>({
    url: null,
    image: null,
  });

  useEffect(() => {
    if (!svg) {
      artworkRef.current = { url: null, image: null };
      return;
    }
    if (artworkRef.current.url === svg) return;

    const image = new Image();
    artworkRef.current = { url: svg, image: null };
    image.onload = () => {
      // A slower earlier decode must not clobber a newer selection.
      if (artworkRef.current.url === svg) artworkRef.current.image = image;
    };
    image.onerror = () => {
      if (artworkRef.current.url === svg) artworkRef.current.image = null;
    };
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }, [svg]);

  // ── Telemetry subscription ──────────────────────────────────────────────────
  useEffect(() => {
    if (!active || !isElectron()) return;
    const tracker = trackerRef.current;
    tracker?.reset();

    // The unsubscribe API matches on callback identity, so the handler has to
    // be the *same* reference that was subscribed — a fresh arrow in cleanup
    // would leave the listener attached for the life of the window.
    const handleBatch = (batch: NativeCursorSample[]) => {
      if (!batch || batch.length === 0) return;
      const now = performance.now();
      for (const sample of batch) {
        if (sample.x == null || sample.y == null) continue;
        tracker?.push({
          x: sample.x,
          y: sample.y,
          at: now,
          click: sample.click,
          visible: sample.visible,
        });
      }
    };

    nativeBridge.onTelemetryBatch(handleBatch);
    return () => {
      nativeBridge.offTelemetryBatch(handleBatch);
      tracker?.reset();
    };
  }, [active]);

  // ── Draw loop ───────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!active) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let raf: number | null = null;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();

    // Optional: jsdom and older WebViews have no ResizeObserver, and the initial
    // size is already correct for a fixed-size preview.
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    ro?.observe(canvas);

    const tick = () => {
      raf = requestAnimationFrame(tick);

      const c = configRef.current;
      const canvasNow = canvasRef.current;
      if (!canvasNow) return;
      const ctxNow = canvasNow.getContext("2d");
      if (!ctxNow) return;

      ctxNow.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctxNow.clearRect(0, 0, canvasNow.width, canvasNow.height);

      const frame = trackerRef.current?.sample(performance.now());
      if (!c.visible || !frame?.hasTarget || !frame.visible) return;

      const boxW = canvasNow.width / dpr;
      const boxH = canvasNow.height / dpr;

      // Map the capture region's percentages onto the video's *displayed* rect,
      // so letterboxing is accounted for. Falls back to the whole overlay box
      // when the intrinsic size is not known yet — a one-frame imprecision while
      // the video is still opening, not a persistent offset.
      const video = videoRef?.current;
      const rect =
        video && video.videoWidth > 0 && video.videoHeight > 0
          ? computeContainedRect(video.videoWidth, video.videoHeight, boxW, boxH)
          : { x: 0, y: 0, width: boxW, height: boxH };

      if (!rect || rect.width <= 0 || rect.height <= 0) return;

      const x = rect.x + (frame.x / 100) * rect.width;
      const y = rect.y + (frame.y / 100) * rect.height;

      const speedScale = computeSpeedCursorScale(frame.speed, c.speedScale);
      const image = artworkRef.current.image;

      // Motion blur and the dot trail are intentionally omitted: both are
      // export-time effects computed from the whole dataset, and a live
      // approximation would look subtly different from the file — exactly the
      // preview/export drift this codebase keeps working to eliminate.
      if (image) {
        drawCursorWithEffects(
          ctxNow,
          image,
          x,
          y,
          speedScale,
          {
            shadowEnabled: true,
            spotlightEnabled: c.spotlight,
            highlightRingEnabled: c.highlightRing,
            clickAnimationEnabled: frame.clickProgress >= 0,
          },
          frame.clickProgress,
          c.hotspotX,
          c.hotspotY,
          c.size
        );
        return;
      }

      drawVectorCursor(ctxNow, x, y, {
        style: c.style === "custom-svg" ? "default" : c.style,
        size: c.size * speedScale,
        color: c.color,
        accentColor: c.accentColor,
        trail: undefined,
        trailFade: c.trailFade,
      });
    };

    raf = requestAnimationFrame(tick);
    return () => {
      if (raf !== null) cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [active, videoRef]);

  if (!active) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className={`pointer-events-none absolute inset-0 ${className ?? ""}`}
      style={{ zIndex: Z_INDEX.previewCursorOverlay }}
    />
  );
}