import { useRef, useCallback, useEffect, useState } from "react";
import {
  CameraMotionController,
  CursorSample,
} from "./CameraMotionController";
import {
  CameraMotionConfig,
  CameraMotionState,
  CameraMotionKeyframe,
  DEFAULT_CAMERA_MOTION_CONFIG,
  createDefaultCameraMotionState,
} from "./cameraMotionTypes";

export interface UseCameraMotionOptions {
  config?: Partial<CameraMotionConfig>;
  viewportW?: number;
  viewportH?: number;
}

export interface UseCameraMotionReturn {
  controllerRef: React.RefObject<CameraMotionController | null>;
  cameraState: CameraMotionState;
  cameraKeyframes: CameraMotionKeyframe[];
  update: (time: number, cursorX: number, cursorY: number) => void;
  setConfig: (config: Partial<CameraMotionConfig>) => void;
  setViewport: (w: number, h: number) => void;
  loadSamples: (samples: CursorSample[]) => void;
  generateKeyframes: () => void;
  reset: () => void;
  getTransformStyle: () => React.CSSProperties;
}

export function useCameraMotion(
  options: UseCameraMotionOptions = {}
): UseCameraMotionReturn {
  const controllerRef = useRef<CameraMotionController | null>(null);
  const stateRef = useRef<CameraMotionState>(createDefaultCameraMotionState());
  const keyframesRef = useRef<CameraMotionKeyframe[]>([]);
  const [, forceRender] = useState(0);

  if (!controllerRef.current) {
    controllerRef.current = new CameraMotionController(options.config);
    if (options.viewportW && options.viewportH) {
      controllerRef.current.setViewport(options.viewportW, options.viewportH);
    }
  }

  const triggerRender = useCallback(() => {
    forceRender((n) => n + 1);
  }, []);

  const update = useCallback(
    (time: number, cursorX: number, cursorY: number) => {
      const ctrl = controllerRef.current;
      if (!ctrl) return;
      const nextState = ctrl.update(time, cursorX, cursorY);
      stateRef.current = nextState;
    },
    []
  );

  const setConfig = useCallback(
    (config: Partial<CameraMotionConfig>) => {
      controllerRef.current?.setConfig(config);
    },
    []
  );

  const setViewport = useCallback(
    (w: number, h: number) => {
      controllerRef.current?.setViewport(w, h);
    },
    []
  );

  const loadSamples = useCallback(
    (samples: CursorSample[]) => {
      controllerRef.current?.loadSamples(samples);
    },
    []
  );

  const generateKeyframes = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const cfg = ctrl.getConfig();
    const samples: CursorSample[] = [];
    const viewW = 1920;
    const viewH = 1080;
    const kfs = ctrl.generateKeyframes(samples, viewW, viewH);
    keyframesRef.current = kfs;
  }, []);

  const reset = useCallback(() => {
    controllerRef.current?.reset();
    stateRef.current = createDefaultCameraMotionState();
    keyframesRef.current = [];
  }, []);

  const getTransformStyle = useCallback((): React.CSSProperties => {
    const s = stateRef.current;
    return {
      transform: `scale(${s.zoom}) translate(${s.x}px, ${s.y}px)`,
      transformOrigin: "center center",
      transition: "none",
    };
  }, []);

  return {
    controllerRef: controllerRef as React.RefObject<CameraMotionController | null>,
    cameraState: stateRef.current,
    cameraKeyframes: keyframesRef.current,
    update,
    setConfig,
    setViewport,
    loadSamples,
    generateKeyframes,
    reset,
    getTransformStyle,
  };
}
