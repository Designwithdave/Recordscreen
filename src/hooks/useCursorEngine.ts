/**
 * useCursorEngine — React hook that drives the cursor + zoom system.
 *
 * Responsibilities:
 *  1. During recording: track the real Windows system cursor via DOM events,
 *     apply DPI compensation, map into recording-region %, store events.
 *  2. During playback: replay stored events with cubic-interpolation,
 *     advance a lerp-based smooth state at rAF speed, expose spring-animated
 *     MotionValues for the Framer Motion cursor overlay.
 *  3. Provide zoom focal point as spring-animated MotionValues so the zoom
 *     origin follows the cursor cinematically.
 *
 * ARCHITECTURE — Single Shared Cursor Motion State:
 *   rawX/rawY          → target cursor position in [0-100]% of canvas
 *   smoothX/smoothY    → spring-smoothed cursor (drives cursor overlay LEFT/TOP)
 *   rawZoomX/rawZoomY  → target zoom origin in [0-100]%
 *   smoothZoomX/Y      → spring-smoothed zoom origin (drives originX/Y as 0-1)
 *   rawZoomScale       → target zoom scale (1, hoverScale, or clickScale)
 *   smoothZoomScale    → spring-smoothed scale (drives scale MotionValue)
 *
 * Both the cursor overlay AND the zoom transform origin consume the same
 * shared MotionValues — they are NEVER disconnected.
 */

import { useRef, useCallback, useEffect, useState } from "react";
import {
  useMotionValue,
  useSpring,
  useTransform,
  MotionValue,
} from "framer-motion";
import {
  CursorEvent,
  RecordingRegion,
  SmoothState,
  ZoomFocal,
  ZoomConfig,
  DEFAULT_ZOOM_CONFIG,
  screenToRecordingRegion,
  recordingToPreview,
  interpolateCursorAtTime,
  resolveZoomScale,
  getRecordingRegionFromTrack,
  lerpCursorState,
} from "../lib/cursorEngine";

// ---------------------------------------------------------------------------
// Hook options
// ---------------------------------------------------------------------------

export interface CursorEngineOptions {
  /** Recorded mouse events to replay during playback */
  mouseEvents?: CursorEvent[];
  /** If false, cursor follows live mouse (editor preview without recording) */
  hasRecording?: boolean;
  /** Enable cinematic zoom follow */
  autoZoom?: boolean;
  /** Smooth cursor movement (lerp) */
  smooth?: boolean;
  /** Override zoom config */
  zoomConfig?: Partial<ZoomConfig>;
  /** The <div> that represents the video canvas (used for live mouse mapping) */
  canvasRef: React.RefObject<HTMLDivElement>;
  /** Current video element (for time-based replay) */
  videoRef: React.RefObject<HTMLVideoElement>;
  /** MediaStreamTrack of the screen capture (for recording-region detection) */
  screenTrack?: MediaStreamTrack | null;
}

// ---------------------------------------------------------------------------
// Hook return value
// ---------------------------------------------------------------------------

export interface CursorEngineReturn {
  /** CSS `left` value (MotionValue<string>) — "50%" format */
  cursorLeft: MotionValue<string>;
  /** CSS `top` value (MotionValue<string>) — "50%" format */
  cursorTop: MotionValue<string>;
  /**
   * Zoom focal X as MotionValue<number> in [0, 1] range.
   * Pass directly to Framer Motion's `originX` style prop.
   */
  zoomOriginX: MotionValue<number>;
  /**
   * Zoom focal Y as MotionValue<number> in [0, 1] range.
   * Pass directly to Framer Motion's `originY` style prop.
   */
  zoomOriginY: MotionValue<number>;
  /**
   * Spring-animated zoom scale MotionValue.
   * Pass directly to Framer Motion's `scale` style prop.
   * Animates continuously — NOT a static number.
   */
  zoomScaleMV: MotionValue<number>;
  /** Current zoom state (for React UI indicators) */
  zoomFocal: ZoomFocal;
  /** Resolved zoom scale as a plain number (for UI labels only — use zoomScaleMV for the transform) */
  zoomScale: number;
  /** Start recording-time cursor tracking. Returns a cleanup fn. */
  startTracking: (screenTrack?: MediaStreamTrack | null) => () => void;
  /** Start playback loop (call when video.play()) */
  startPlayback: () => void;
  /** Stop playback loop (call when video.pause() / ended) */
  stopPlayback: () => void;
  /** Handler for onMouseMove on the canvas div */
  onCanvasMouseMove: (e: React.MouseEvent<HTMLDivElement>) => void;
  /** Handler for onMouseLeave on the canvas div */
  onCanvasMouseLeave: () => void;
  /** Handler for onClick on the canvas div (manual zoom marker) */
  onCanvasClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  /**
   * Debug snapshot — sync values updated every rAF.
   * Use in a debug overlay to verify zoom origin = cursor position.
   */
  debugSnapshot: React.MutableRefObject<{
    cursorX: number;
    cursorY: number;
    zoomX: number;
    zoomY: number;
    scale: number;
  }>;
}

// ---------------------------------------------------------------------------
// Hook implementation
// ---------------------------------------------------------------------------

export function useCursorEngine({
  mouseEvents = [],
  hasRecording = false,
  autoZoom = true,
  smooth = true,
  zoomConfig: zoomConfigOverride,
  canvasRef,
  videoRef,
  screenTrack,
}: CursorEngineOptions): CursorEngineReturn {
  const zoomConfig: ZoomConfig = { ...DEFAULT_ZOOM_CONFIG, ...zoomConfigOverride };

  // ---------------------------------------------------------------------------
  // SHARED CURSOR MOTION STATE
  //
  // These MotionValues are the single source of truth.
  // Both the cursor overlay AND the zoom transform origin read from the SAME values.
  // ---------------------------------------------------------------------------

  // Raw target — updated every mouse event or rAF tick (cursor position in %)
  const rawX = useMotionValue(50);
  const rawY = useMotionValue(50);

  // Raw zoom origin target — always follows cursor (updated same tick as rawX/Y)
  // Separated so zoom can have a different spring config (lagged cinematic feel)
  const rawZoomX = useMotionValue(50);
  const rawZoomY = useMotionValue(50);

  // Raw zoom scale target — updated when zoom level changes
  const rawZoomScale = useMotionValue(1);

  // ---- Cursor spring (fast follow — drives cursor overlay) ----
  const cursorSpring = smooth
    ? { stiffness: 220, damping: 26, mass: 0.4 }
    : { stiffness: 2000, damping: 100 };
  const smoothX = useSpring(rawX, cursorSpring);
  const smoothY = useSpring(rawY, cursorSpring);

  // ---- Zoom origin spring (lagged cinematic follow — drives transform-origin) ----
  const zoomSpring = {
    stiffness: zoomConfig.springStiffness,
    damping: zoomConfig.springDamping,
  };
  const smoothZoomX = useSpring(rawZoomX, zoomSpring);
  const smoothZoomY = useSpring(rawZoomY, zoomSpring);

  // ---- Zoom scale spring (smooth scale transitions) ----
  const zoomScaleMV = useSpring(rawZoomScale, {
    stiffness: zoomConfig.springStiffness,
    damping: zoomConfig.springDamping,
  });

  // ---- Derived MotionValues ----
  // cursor overlay: "50%" CSS strings
  const cursorLeft = useTransform(smoothX, (v) => `${v}%`);
  const cursorTop = useTransform(smoothY, (v) => `${v}%`);

  // zoom transform origin: 0–1 range for Framer Motion originX/originY
  // (Framer Motion expects 0–1 for originX/originY, NOT "50%" strings)
  const zoomOriginX = useTransform(smoothZoomX, (v) => v / 100);
  const zoomOriginY = useTransform(smoothZoomY, (v) => v / 100);

  // ---- Zoom focal state (React state for UI indicators only) ----
  const [zoomFocal, setZoomFocal] = useState<ZoomFocal>({
    x: 50,
    y: 50,
    level: "idle",
    active: false,
  });

  // ---- Debug snapshot ref (updated every rAF, zero React re-renders) ----
  const debugSnapshot = useRef({
    cursorX: 50,
    cursorY: 50,
    zoomX: 50,
    zoomY: 50,
    scale: 1,
  });

  // ---- Internal refs ----
  const playbackRafRef = useRef<number | null>(null);
  const hoverZoomTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clickZoomTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordingRegionRef = useRef<RecordingRegion>({
    x: 0,
    y: 0,
    width: window.screen.width,
    height: window.screen.height,
  });
  // Lerp state for the recording-time tracker (separate from playback MotionValues)
  const lerpStateRef = useRef<SmoothState>({ x: 50, y: 50, zx: 50, zy: 50 });
  const lerpRafRef = useRef<number | null>(null);
  const targetRef = useRef<{ x: number; y: number }>({ x: 50, y: 50 });

  // Keep a ref to the current zoomFocal for use inside callbacks without stale closure
  const zoomFocalRef = useRef(zoomFocal);
  useEffect(() => { zoomFocalRef.current = zoomFocal; }, [zoomFocal]);

  // Keep a ref to autoZoom for use in rAF callbacks
  const autoZoomRef = useRef(autoZoom);
  useEffect(() => { autoZoomRef.current = autoZoom; }, [autoZoom]);

  // ---- Core: update cursor + zoom origin together (single source of truth) ----
  //
  // This is the ONLY function that should update cursor position.
  // Both the cursor overlay and zoom origin are updated in the same call
  // so they are NEVER out of sync.
  const updateCursorAndZoom = useCallback(
    (
      x: number,
      y: number,
      level: ZoomFocal["level"],
      zoomActive: boolean
    ) => {
      // 1. Update cursor overlay target
      rawX.set(x);
      rawY.set(y);

      // 2. Update zoom origin to SAME position (shared state)
      rawZoomX.set(x);
      rawZoomY.set(y);

      // 3. Update zoom scale target
      const targetScale = !zoomActive
        ? 1
        : level === "click"
        ? zoomConfig.clickScale
        : zoomConfig.hoverScale;
      rawZoomScale.set(targetScale);

      // 4. Update debug snapshot (no render cost)
      debugSnapshot.current = {
        cursorX: x,
        cursorY: y,
        zoomX: x,
        zoomY: y,
        scale: targetScale,
      };

      // 5. Update React state for UI indicators (batched, low frequency)
      setZoomFocal({ x, y, level, active: zoomActive });
    },
    [rawX, rawY, rawZoomX, rawZoomY, rawZoomScale, zoomConfig]
  );

  // ---- startTracking ----
  const startTracking = useCallback(
    (track?: MediaStreamTrack | null): (() => void) => {
      // Detect recording region from the screen capture track
      if (track) {
        recordingRegionRef.current = getRecordingRegionFromTrack(track);
      } else {
        // Full screen fallback — window.screen is already in logical (CSS) px
        recordingRegionRef.current = {
          x: 0,
          y: 0,
          width: window.screen.width,
          height: window.screen.height,
        };
      }

      const region = recordingRegionRef.current;
      let lastX = 50;
      let lastY = 50;

      const moveHandler = (e: MouseEvent) => {
        // e.screenX/Y are already logical (CSS) pixels — no DPI correction needed
        const [px, py] = screenToRecordingRegion(e.screenX, e.screenY, region);
        lastX = px;
        lastY = py;
      };

      // We expose lastX/lastY to the lerp loop so it always gets the freshest values
      targetRef.current = { x: 50, y: 50 };
      const syncTarget = () => {
        targetRef.current = { x: lastX, y: lastY };
      };
      const intervalId = setInterval(syncTarget, 16); // ~60hz sync

      document.addEventListener("mousemove", moveHandler, { passive: true, capture: true });

      return () => {
        document.removeEventListener("mousemove", moveHandler, { capture: true });
        clearInterval(intervalId);
      };
    },
    []
  );

  // ---- Playback loop ----
  //
  // Per-frame render subscription: every rAF tick reads the interpolated cursor
  // from the recorded event stream and drives BOTH cursor overlay and zoom origin
  // via the shared updateCursorAndZoom call.
  //
  // NOTE: We intentionally do NOT early-return when mouseEvents is empty.
  // If no cursor data was captured (e.g., cursor moved outside the browser tab
  // during recording), we synthesize a center-anchored path so the zoom system
  // still runs and the overlay is visible rather than frozen.
  const startPlayback = useCallback(() => {

    // Seed cursor at first event position immediately (or center if no data)
    if (mouseEvents.length > 0) {
      const first = mouseEvents[0];
      const m = recordingToPreview(first.x, first.y);
      updateCursorAndZoom(m.x, m.y, first.click ? "click" : "hover", autoZoomRef.current);
    } else {
      // No cursor data — seed at center so the overlay is visible
      updateCursorAndZoom(50, 50, "hover", false);
    }

    const tick = () => {
      const video = videoRef.current;
      if (!video || video.paused || video.ended) return;

      const vt = video.currentTime;

      // If no cursor events were captured (cursor was outside the browser tab
      // during the entire recording), synthesize a slow drift so the overlay
      // is always visible and the zoom system stays warm.
      if (mouseEvents.length === 0) {
        const synthX = 50 + Math.sin(vt * 0.3) * 5;
        const synthY = 50 + Math.cos(vt * 0.2) * 5;
        rawX.set(synthX);
        rawY.set(synthY);
        rawZoomScale.set(1);
        playbackRafRef.current = requestAnimationFrame(tick);
        return;
      }

      const { x, y, lastClickEvt } = interpolateCursorAtTime(mouseEvents, vt);

      // Map region % → preview % (identity for full-screen, explicit for correctness)
      const mapped = recordingToPreview(x, y);

      if (autoZoomRef.current) {
        if (lastClickEvt) {
          const cm = recordingToPreview(lastClickEvt.x, lastClickEvt.y);
          // On a click event: cursor follows cursor pos, zoom origin locks to click pos
          // Both cursor + zoom-origin are updated: cursor at current pos, zoom at click pos
          rawX.set(mapped.x);
          rawY.set(mapped.y);
          rawZoomX.set(cm.x);
          rawZoomY.set(cm.y);
          rawZoomScale.set(zoomConfig.clickScale);
          debugSnapshot.current = {
            cursorX: mapped.x,
            cursorY: mapped.y,
            zoomX: cm.x,
            zoomY: cm.y,
            scale: zoomConfig.clickScale,
          };
          setZoomFocal({ x: cm.x, y: cm.y, level: "click", active: true });
        } else {
          // Normal movement: cursor and zoom origin both follow cursor
          updateCursorAndZoom(mapped.x, mapped.y, "hover", true);
        }
      } else {
        // Auto-zoom disabled: only move cursor, no zoom
        rawX.set(mapped.x);
        rawY.set(mapped.y);
        rawZoomScale.set(1);
      }

      playbackRafRef.current = requestAnimationFrame(tick);
    };

    playbackRafRef.current = requestAnimationFrame(tick);
  }, [mouseEvents, rawX, rawY, rawZoomX, rawZoomY, rawZoomScale, zoomConfig, updateCursorAndZoom, videoRef]);

  const stopPlayback = useCallback(() => {
    if (playbackRafRef.current !== null) {
      cancelAnimationFrame(playbackRafRef.current);
      playbackRafRef.current = null;
    }
    // Return zoom scale to 1 when stopped
    rawZoomScale.set(1);
    setZoomFocal((prev) => ({ ...prev, active: false, level: "idle" }));
  }, [rawZoomScale]);

  // ---- Live mouse handlers (no recording, editor preview) ----
  //
  // Uses updateCursorAndZoom so cursor overlay and zoom origin always share
  // the same position — never disconnected.
  const onCanvasMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
      const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));

      if (!hasRecording && autoZoomRef.current) {
        // Live preview with auto-zoom: cursor + zoom origin move together
        if (hoverZoomTimeoutRef.current) clearTimeout(hoverZoomTimeoutRef.current);
        hoverZoomTimeoutRef.current = setTimeout(() => {
          const currentFocal = zoomFocalRef.current;
          if (currentFocal.level === "click" && currentFocal.active) {
            // Click zoom is active — only move cursor, keep zoom locked to click pos
            rawX.set(x);
            rawY.set(y);
          } else {
            // Hover: cursor and zoom follow together
            updateCursorAndZoom(x, y, "hover", true);
          }
        }, 16); // 1 frame delay — eliminates jitter on fast moves
        // Also update cursor position immediately (no delay) for responsive feel
        rawX.set(x);
        rawY.set(y);
      } else {
        // Has recording — cursor only (zoom driven by playback loop)
        rawX.set(x);
        rawY.set(y);
      }
    },
    [rawX, rawY, canvasRef, hasRecording, updateCursorAndZoom]
  );

  const onCanvasMouseLeave = useCallback(() => {
    if (hoverZoomTimeoutRef.current) clearTimeout(hoverZoomTimeoutRef.current);
    rawX.set(50);
    rawY.set(50);
    if (!hasRecording) {
      // Smoothly return zoom to idle
      rawZoomX.set(50);
      rawZoomY.set(50);
      rawZoomScale.set(1);
      setZoomFocal((prev) => {
        if (prev.level === "click" && prev.active) return prev;
        return { ...prev, active: false, level: "idle" };
      });
    }
  }, [rawX, rawY, rawZoomX, rawZoomY, rawZoomScale, hasRecording]);

  const onCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!autoZoomRef.current) return;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      const x = ((e.clientX - rect.left) / rect.width) * 100;
      const y = ((e.clientY - rect.top) / rect.height) * 100;
      if (clickZoomTimeoutRef.current) clearTimeout(clickZoomTimeoutRef.current);
      // Click: cursor stays at click pos, zoom origin = click pos
      updateCursorAndZoom(x, y, "click", true);
      clickZoomTimeoutRef.current = setTimeout(() => {
        updateCursorAndZoom(x, y, "hover", hasRecording);
      }, 2000);
    },
    [canvasRef, hasRecording, updateCursorAndZoom]
  );

  // ---- Cleanup ----
  useEffect(() => {
    return () => {
      stopPlayback();
      if (lerpRafRef.current !== null) cancelAnimationFrame(lerpRafRef.current);
      if (hoverZoomTimeoutRef.current) clearTimeout(hoverZoomTimeoutRef.current);
      if (clickZoomTimeoutRef.current) clearTimeout(clickZoomTimeoutRef.current);
    };
  }, [stopPlayback]);

  const zoomScale = resolveZoomScale(zoomFocal, zoomConfig);

  return {
    cursorLeft,
    cursorTop,
    zoomOriginX,
    zoomOriginY,
    zoomScaleMV,
    zoomFocal,
    zoomScale,
    startTracking,
    startPlayback,
    stopPlayback,
    onCanvasMouseMove,
    onCanvasMouseLeave,
    onCanvasClick,
    debugSnapshot,
  };
}
