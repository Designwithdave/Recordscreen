/**
 * useZoomController — React hook wrapping the ZoomController.
 *
 * Provides:
 *  - Persistent ZoomController instance (ref-based, no re-renders per frame)
 *  - Reactive HUD state (updated only when zoom % changes)
 *  - Keyboard/mouse event bindings for Ctrl+scroll, Ctrl+/-, Ctrl+0
 *  - Drag-to-pan when zoomed in
 *  - Auto-sync of viewport/source dimensions
 *
 * Integration:
 *   1. const zoomCtrl = useZoomController({ config: { ... } });
 *   2. In rAF render loop: zoomCtrl.zoomController.tick();
 *      zoomCtrl.zoomController.applyToContext(ctx);
 *      // draw source frame
 *      zoomCtrl.zoomController.restoreContext(ctx);
 *   3. In JSX: <ZoomHUD info={zoomCtrl.hudInfo} opacity={zoomCtrl.hudOpacity} />
 */

import { useRef, useState, useEffect, useCallback } from "react";
import { ZoomController, type ZoomControllerConfig } from "../lib/ZoomController";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ZoomHUDInfo {
  scalePercent: number;
  targetPercent: number;
  isAnimating: boolean;
  isZoomed: boolean;
}

export interface UseZoomControllerOptions {
  canvasWidth?: number;
  canvasHeight?: number;
  config?: Partial<ZoomControllerConfig>;
  /** Whether to listen for keyboard/mouse events globally (default: true). */
  listenForInput?: boolean;
}

export interface UseZoomControllerReturn {
  zoomController: ZoomController;
  hudInfo: ZoomHUDInfo;
  hudOpacity: number;
  hudVisible: boolean;
  /** Attach keydown/mousewheel listeners to this ref's element for coordinate mapping. */
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** Manually show the HUD for ~1 s. */
  showHUD: () => void;
  /** Reset zoom to 100 %. */
  resetZoom: () => void;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Convert a DOM mouse/wheel event position to physical-pixel coordinates
 * relative to the given container element.
 *
 * DPI reminder: container.getBoundingClientRect() returns CSS pixels.
 * Multiply by devicePixelRatio to get physical pixels matching the
 * recording canvas coordinate space.
 */
export function mouseEventToPhysical(
  e: MouseEvent | WheelEvent,
  container: HTMLElement,
  dpr: number,
): { x: number; y: number } {
  const rect = container.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * dpr,
    y: (e.clientY - rect.top) * dpr,
  };
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useZoomController(
  opts: UseZoomControllerOptions = {},
): UseZoomControllerReturn {
  const { canvasWidth = 1920, canvasHeight = 1080, config, listenForInput = true } = opts;

  // ── Controller instance (stable ref — never triggers re-renders) ─────────
  const ctrlRef = useRef<ZoomController | null>(null);
  if (!ctrlRef.current) {
    ctrlRef.current = new ZoomController(canvasWidth, canvasHeight, config);
  }
  const zoomController = ctrlRef.current;

  // ── Reactive HUD state ───────────────────────────────────────────────────
  const [hudInfo, setHudInfo] = useState<ZoomHUDInfo>({
    scalePercent: 100,
    targetPercent: 100,
    isAnimating: false,
    isZoomed: false,
  });
  const [hudOpacity, setHudOpacity] = useState(0);
  const [hudVisible, setHudVisible] = useState(false);

  // Poll HUD state from the controller at low frequency (~10 Hz)
  useEffect(() => {
    let raf: number;
    let lastUpdate = 0;
    const INTERVAL_MS = 100;

    const poll = () => {
      const now = performance.now();
      if (now - lastUpdate >= INTERVAL_MS) {
        lastUpdate = now;
        const displayPct = zoomController.displayPercent;
        const targetPct = Math.round(zoomController.getSnapshot().targetScale * 100);
        const animating = zoomController.isAnimating;
        const zoomed = zoomController.isZoomed;

        setHudInfo((prev) => {
          if (
            prev.scalePercent === displayPct &&
            prev.targetPercent === targetPct &&
            prev.isAnimating === animating &&
            prev.isZoomed === zoomed
          ) {
            return prev;
          }
          return {
            scalePercent: displayPct,
            targetPercent: targetPct,
            isAnimating: animating,
            isZoomed: zoomed,
          };
        });
      }
      raf = requestAnimationFrame(poll);
    };

    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, [zoomController]);

  // ── Container ref for coordinate mapping ─────────────────────────────────
  const containerRef = useRef<HTMLDivElement | null>(null);

  // ── Keyboard handler (Ctrl+/-, Ctrl+0) ───────────────────────────────────
  useEffect(() => {
    if (!listenForInput) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;

      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        zoomController.zoomStep(1);
        _showHUD();
      } else if (e.key === "-") {
        e.preventDefault();
        zoomController.zoomStep(-1);
        _showHUD();
      } else if (e.key === "0") {
        e.preventDefault();
        zoomController.reset();
        _showHUD();
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [listenForInput, zoomController]);

  // ── Scroll handler (Ctrl+Scroll) ─────────────────────────────────────────
  useEffect(() => {
    if (!listenForInput) return;

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return null;
      e.preventDefault();

      const container = containerRef.current;
      let cx = canvasWidth / 2;
      let cy = canvasHeight / 2;

      if (container) {
        const dpr = (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1;
        const phys = mouseEventToPhysical(e, container, dpr);
        cx = phys.x;
        cy = phys.y;
      }

      zoomController.handleWheel(cx, cy, e.deltaY);
      _showHUD();
    };

    window.addEventListener("wheel", handleWheel, { passive: false, capture: true });
    return () => window.removeEventListener("wheel", handleWheel, { capture: true });
  }, [listenForInput, zoomController, canvasWidth, canvasHeight]);

  // ── Drag-to-pan ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!listenForInput) return;

    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const handlePointerDown = (e: PointerEvent) => {
      if (!zoomController.isZoomed) return;
      if (e.button !== 0 || e.ctrlKey || e.metaKey) return;

      const container = containerRef.current;
      if (!container) return;

      const dpr = (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1;
      const rect = container.getBoundingClientRect();
      lastX = (e.clientX - rect.left) * dpr;
      lastY = (e.clientY - rect.top) * dpr;
      dragging = true;
      e.preventDefault();
    };

    const handlePointerUp = () => {
      dragging = false;
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!dragging) return;

      const container = containerRef.current;
      if (!container) return;

      const dpr = (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1;
      const rect = container.getBoundingClientRect();
      const cx = (e.clientX - rect.left) * dpr;
      const cy = (e.clientY - rect.top) * dpr;
      const dx = cx - lastX;
      const dy = cy - lastY;
      lastX = cx;
      lastY = cy;
      zoomController.panBy(dx, dy);
      _showHUD();
    };

    window.addEventListener("pointerdown", handlePointerDown, { capture: true });
    window.addEventListener("pointerup", handlePointerUp, { capture: true });
    window.addEventListener("pointermove", handlePointerMove, { capture: true });

    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, { capture: true });
      window.removeEventListener("pointerup", handlePointerUp, { capture: true });
      window.removeEventListener("pointermove", handlePointerMove, { capture: true });
    };
  }, [listenForInput, zoomController]);

  // ── HUD fade-out timer ───────────────────────────────────────────────────
  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const _showHUD = useCallback(() => {
    setHudVisible(true);
    setHudOpacity(1);
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    hudTimerRef.current = setTimeout(() => {
      setHudOpacity(0);
      // Delay hiding from DOM until transition completes
      setTimeout(() => setHudVisible(false), 200);
    }, 1000);
  }, []);

  const showHUD = _showHUD;

  const resetZoom = useCallback(() => {
    zoomController.reset();
    _showHUD();
  }, [zoomController, _showHUD]);

  return {
    zoomController,
    hudInfo,
    hudOpacity,
    hudVisible,
    containerRef,
    showHUD,
    resetZoom,
  };
}

// ---------------------------------------------------------------------------
// ZoomHUD Component
// ---------------------------------------------------------------------------

import React from "react";

interface ZoomHUDProps {
  info: ZoomHUDInfo;
  opacity: number;
  className?: string;
}

export function ZoomHUD({ info, opacity, className }: ZoomHUDProps) {
  if (opacity <= 0) return null;

  const displayPercent = info.isAnimating
    ? info.targetPercent
    : info.scalePercent;

  return (
    <div
      className={className}
      style={{
        position: "fixed",
        top: 16,
        left: "50%",
        transform: "translateX(-50%)",
        backgroundColor: info.isZoomed
          ? "rgba(0, 0, 0, 0.75)"
          : "rgba(0, 0, 0, 0.6)",
        color: "#fff",
        padding: "6px 14px",
        borderRadius: 8,
        fontSize: 14,
        fontWeight: 600,
        fontFamily: "system-ui, -apple-system, sans-serif",
        pointerEvents: "none",
        userSelect: "none",
        zIndex: 9999,
        opacity,
        transition: "opacity 0.15s ease-out, background-color 0.3s ease",
        letterSpacing: "0.02em",
      }}
    >
      {displayPercent}%
    </div>
  );
}
