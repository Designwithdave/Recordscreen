import { useRef, useCallback, useEffect } from "react";
import { useAnimationFrame } from "@/hooks/useAnimationFrame";
import { createAutoZoomState, updateAutoZoom } from "@/zoom-engine/AutoZoomController";
import type { AutoZoomControllerState } from "@/zoom-engine/types";
import type { ZoomEngineConfig } from "@/zoom-engine";
import { DEFAULT_ZOOM_CONFIG } from "@/zoom-engine";

export interface CameraViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface UseDynamicCameraOptions {
  enabled: boolean;
  config?: Partial<ZoomEngineConfig>;
}

export interface UseDynamicCameraReturn {
  /** Returns the current viewport transform (read from ref, no re-render). */
  viewportRef: React.RefObject<CameraViewport>;
  /** Call on every cursor move with screen-space coords. */
  onCursorMove: (x: number, y: number, timestamp?: number) => void;
  /** Call on mouse down to trigger click zoom impulse. */
  onCursorClick: () => void;
  /** Called automatically by the rAF loop. Returns current viewport. */
  tick: () => CameraViewport;
  /** Set the capture resolution so viewport clamping is correct. */
  setScreenSize: (width: number, height: number) => void;
}

export function useDynamicCamera({
  enabled,
  config: userConfig,
}: UseDynamicCameraOptions): UseDynamicCameraReturn {
  const cfg = useRef<ZoomEngineConfig>({ ...DEFAULT_ZOOM_CONFIG, ...userConfig });
  cfg.current = { ...DEFAULT_ZOOM_CONFIG, ...userConfig };

  const state = useRef<AutoZoomControllerState>(createAutoZoomState());
  const viewport = useRef<CameraViewport>({ x: 0, y: 0, zoom: 1 });
  const screenSize = useRef({ w: 1920, h: 1080 });
  const cursorPos = useRef({ x: 0, y: 0 });
  const mouseDown = useRef(false);

  const setScreenSize = useCallback((w: number, h: number) => {
    screenSize.current = { w, h };
  }, []);

  const onCursorMove = useCallback(
    (x: number, y: number, timestamp?: number) => {
      cursorPos.current.x = Math.max(0, Math.min(screenSize.current.w, x));
      cursorPos.current.y = Math.max(0, Math.min(screenSize.current.h, y));
    },
    []
  );

  const onCursorClick = useCallback(() => {
    mouseDown.current = true;
  }, []);

  const tick = useCallback((): CameraViewport => {
    if (!enabled) {
      viewport.current = { x: 0, y: 0, zoom: 1 };
      return viewport.current;
    }

    const now = performance.now();
    const s = updateAutoZoom(
      state.current,
      cursorPos.current.x,
      cursorPos.current.y,
      screenSize.current.w,
      screenSize.current.h,
      now,
      mouseDown.current,
      cfg.current,
    );

    mouseDown.current = false;
    state.current = s;

    viewport.current = {
      x: s.viewportX,
      y: s.viewportY,
      zoom: s.zoom,
    };

    return viewport.current;
  }, [enabled]);

  // Background idle timer that resets to idle after inactivity
  const lastMoveRef = useRef(performance.now());
  const wrappedMove = useCallback(
    (x: number, y: number, timestamp?: number) => {
      lastMoveRef.current = timestamp ?? performance.now();
      onCursorMove(x, y, timestamp);
    },
    [onCursorMove]
  );

  return {
    viewportRef: viewport,
    onCursorMove: wrappedMove,
    onCursorClick,
    tick,
    setScreenSize,
  };
}
