/**
 * ZoomProvider
 *
 * Orchestrates the whole dynamic-zoom feature so recording code only has to
 * drop the provider around its canvases and flip `isRecording`:
 *
 *   - Owns the {@link ZoomEngineConfig}, loaded from and persisted to
 *     localStorage (`screenrec-zoom-config`).
 *   - Owns the live {@link ZoomEngineState}, advanced on a `requestAnimationFrame`
 *     loop. The engine ref is updated every frame for the recording bridge;
 *     React state is refreshed at ~15fps so the floating indicator stays live
 *     without re-rendering the tree 60 times a second.
 *   - Feeds cursor, mouse, and manual-hotkey input into the engine through the
 *     global hooks from `mouse-hook.ts`.
 *   - When `isRecording` becomes true it instantiates a
 *     {@link ZoomRecordingBridge} against the provided source/output canvases
 *     and starts its render loop; stopping recording tears it down.
 *   - While idle, the spotlight overlay is rendered onto the optional overlay
 *     canvas so users get a live preview of the effect.
 *   - Renders the floating {@link ZoomRecordingIndicator} during recording.
 *
 * The source/output canvases are expected to already be attached before
 * `setIsRecording(true)` is called, so the bridge can read their pixel sizes.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createZoomEngineState, updateZoomEngine } from "./engine";
import { useGlobalKeyboardHook, useGlobalMouseHook } from "./mouse-hook";
import { ZoomRecordingBridge, type ZoomTelemetry } from "./ZoomRecordingBridge";
import { ZOOM_CONFIG_STORAGE_KEY, ZoomRecordingIndicator } from "./ZoomUI";
import { useSpotlightOverlay } from "./spotlight-renderer";
import { DEFAULT_ZOOM_CONFIG, type ZoomEngineConfig, type ZoomEngineState, type ZoomPresetId } from "./types";

/** Shape exposed to consumers through {@link ZoomContext}. */
export interface ZoomContextValue {
  /** Latest engine state (refreshed at ~15fps for UI consumption). */
  state: ZoomEngineState;
  /** Current tunable configuration. */
  config: ZoomEngineConfig;
  /** Switches the active preset; safe to call mid-recording. */
  setPreset: (id: ZoomPresetId) => void;
  /** Merges a partial config update and persists it to localStorage. */
  updateConfig: (partial: Partial<ZoomEngineConfig>) => void;
  /** Whether the recording bridge is currently running. */
  isRecording: boolean;
  /** Start/stop the recording bridge against the provided canvases. */
  setIsRecording: (value: boolean) => void;
  /** The delay node to route system audio through for sync, if running. */
  getAudioDestinationNode: () => AudioNode | null;
  /** Frame-time / dropped-frame / zoom telemetry from the active bridge. */
  getTelemetry: () => ZoomTelemetry | null;
}

export const ZoomContext = createContext<ZoomContextValue | null>(null);

/** Read the zoom engine context; returns `null` outside of a provider. */
export function useZoomContext(): ZoomContextValue | null {
  return useContext(ZoomContext);
}

/** Props accepted by {@link ZoomProvider}. */
export interface ZoomProviderProps {
  children: ReactNode;
  /** Raw screen-capture frame the recording bridge composites from. */
  sourceCanvasRef?: RefObject<HTMLCanvasElement | null>;
  /** Composited output frame the recording bridge renders into. */
  outputCanvasRef?: RefObject<HTMLCanvasElement | null>;
  /** Optional canvas the spotlight overlay renders onto while idle. */
  overlayCanvasRef?: RefObject<HTMLCanvasElement | null>;
  /** Preset the engine starts on before the user picks one. */
  initialPreset?: ZoomPresetId;
  /** Engine coordinate space used before a source canvas is attached. */
  screenSize?: { width: number; height: number };
}

/** How often React state is refreshed from the engine, in ms. */
const UI_REFRESH_INTERVAL_MS = 66;

/** Load the persisted zoom config, falling back to defaults on any error. */
export function loadZoomConfig(): ZoomEngineConfig {
  try {
    const raw = localStorage.getItem(ZOOM_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ZOOM_CONFIG };
    const parsed = JSON.parse(raw) as Partial<ZoomEngineConfig>;
    return { ...DEFAULT_ZOOM_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_ZOOM_CONFIG };
  }
}

/** Persist a zoom config to localStorage, silently ignoring storage errors. */
export function saveZoomConfig(config: ZoomEngineConfig): void {
  try {
    localStorage.setItem(ZOOM_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Storage may be unavailable (private mode) — skip.
  }
}

export function ZoomProvider({
  children,
  sourceCanvasRef,
  outputCanvasRef,
  overlayCanvasRef,
  initialPreset = "off",
  screenSize,
}: ZoomProviderProps) {
  const [config, setConfig] = useState<ZoomEngineConfig>(() => loadZoomConfig());
  const [isRecording, setIsRecording] = useState(false);
  const [state, setState] = useState<ZoomEngineState>(() => createZoomEngineState(initialPreset));

  const configRef = useRef(config);
  configRef.current = config;

  const stateRef = useRef(state);
  stateRef.current = state;

  const bridgeRef = useRef<ZoomRecordingBridge | null>(null);

  const sizeRef = useRef({ width: screenSize?.width ?? 1920, height: screenSize?.height ?? 1080 });
  sizeRef.current = { width: screenSize?.width ?? 1920, height: screenSize?.height ?? 1080 };

  /** Switch the active preset. The bridge picks it up on its next frame. */
  const setPreset = useCallback((id: ZoomPresetId) => {
    setState((prev) => (prev.activePreset === id ? prev : { ...prev, activePreset: id }));
  }, []);

  /** Merge a partial config update and persist it to localStorage. */
  const updateConfig = useCallback((partial: Partial<ZoomEngineConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...partial };
      saveZoomConfig(next);
      return next;
    });
  }, []);

  // Feed cursor + mouse input into the live engine state.
  useGlobalMouseHook(
    (x, y) => {
      const dims = sizeRef.current;
      stateRef.current.cursorScreenX = Math.max(0, Math.min(dims.width, x));
      stateRef.current.cursorScreenY = Math.max(0, Math.min(dims.height, y));
    },
    () => {
      const current = stateRef.current;
      current.previousClickTime = current.lastClickTime;
      current.lastClickTime = performance.now();
      current.isMouseDown = true;
    },
    () => {
      stateRef.current.isMouseDown = false;
    }
  );

  // Feed the manual hotkey into the engine, but only while the manual preset
  // is active so the key never bleeds into another preset's behavior.
  useGlobalKeyboardHook(config.manualHotkey, (pressed) => {
    if (stateRef.current.activePreset === "manual") {
      stateRef.current.isManualHotkeyPressed = pressed;
    }
  });

  // Advance the engine every animation frame. The ref updates at full rate so
  // the recording bridge always reads a fresh camera; React state is committed
  // at ~15fps to keep the indicator responsive without 60 re-renders a second.
  useEffect(() => {
    let raf = 0;
    let running = true;
    let lastCommit = 0;
    const tick = () => {
      if (!running) return;
      raf = requestAnimationFrame(tick);
      const dims = sizeRef.current;
      const now = performance.now();
      const next = updateZoomEngine(stateRef.current, dims.width, dims.height, now, configRef.current);
      stateRef.current = next;
      if (now - lastCommit >= UI_REFRESH_INTERVAL_MS) {
        lastCommit = now;
        setState(next);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
    };
  }, []);

  // Lifecycle of the recording bridge: build + start when recording begins,
  // stop + dispose when it ends or the canvases are swapped out.
  useEffect(() => {
    if (!isRecording) return;
    const source = sourceCanvasRef?.current;
    const output = outputCanvasRef?.current;
    if (!source || !output) return;

    const bridge = new ZoomRecordingBridge(source, output, () => stateRef.current, configRef.current);
    bridge.start();
    bridgeRef.current = bridge;
    console.log(`[ZoomEngine] Recording bridge started for ${stateRef.current.activePreset}.`);

    return () => {
      bridge.stop();
      if (bridgeRef.current === bridge) bridgeRef.current = null;
    };
  }, [isRecording, sourceCanvasRef, outputCanvasRef]);

  // Keep the running bridge's config in sync with live slider changes.
  useEffect(() => {
    bridgeRef.current?.setConfig(config);
  }, [config]);

  // Log mid-recording preset switches; the overlay visibility follows the
  // preset automatically inside the bridge / overlay hook.
  const firstPresetRef = useRef(true);
  useEffect(() => {
    if (firstPresetRef.current) {
      firstPresetRef.current = false;
      return;
    }
    console.log(`[ZoomEngine] Switched to ${state.activePreset} at ${performance.now()}ms.`);
  }, [state.activePreset]);

  // Live spotlight preview while idle; the bridge owns the overlay while recording.
  useSpotlightOverlay(overlayCanvasRef, state, config, !isRecording);

  const getAudioDestinationNode = useCallback(() => bridgeRef.current?.getAudioDestinationNode() ?? null, []);
  const getTelemetry = useCallback(() => bridgeRef.current?.getTelemetry() ?? null, []);

  const value = useMemo<ZoomContextValue>(
    () => ({ state, config, setPreset, updateConfig, isRecording, setIsRecording, getAudioDestinationNode, getTelemetry }),
    [state, config, setPreset, updateConfig, isRecording, getAudioDestinationNode, getTelemetry]
  );

  return (
    <ZoomContext.Provider value={value}>
      {children}
      {isRecording && <ZoomRecordingIndicator activePreset={state.activePreset} engineState={state} />}
    </ZoomContext.Provider>
  );
}
