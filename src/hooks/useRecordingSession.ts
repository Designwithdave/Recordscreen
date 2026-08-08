/**
 * useRecordingSession
 *
 * Single hook that combines the hybrid recorder, canvas compositor, webcam
 * management, and cursor theme orchestration into one unified API.
 * ScreenRecorder.tsx delegates to this for ALL recording behavior.
 */

import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useHybridRecorder, type RegionBounds } from "@/hooks/useHybridRecorder";
import { useCanvasCursorRecorder } from "@/hooks/useCanvasCursorRecorder";
import { useWebcamSegmentation } from "@/hooks/useWebcamSegmentation";
import { nativeBridge, isElectron, type CaptureSource, type FloatingToolbarCommand } from "@/lib/nativeBridge";
import { DEFAULT_CAMERA_KEYFRAME } from "@/lib/cameraKeyframes";
import type { ZoomEngineConfig, ZoomPresetId } from "@/zoom-engine";
import { useEditorSessionStore } from "@/state/editorSession";
import { DeveloperRecordingManager } from "@/developer/DeveloperRecordingManager";
import type { DeveloperRecordingConfig } from "@/developer/types";
import { CursorManager, getCursorManager } from "@/lib/cursorManager";
import type { CursorSourceMode } from "@/lib/cursorPack";
import { getPresetSettings, getPresetList, type CursorPreset } from "@/lib/cursorPresets";
import type { CursorSizePreset } from "@/lib/cursorNormalizer";
import type { Scene } from "@/types/scene";
import { useSceneStore } from "@/state/sceneStore";
import { useToast } from "@/components/ui/use-toast";
import { DEFAULT_FRAME_RATE, normalizeFrameRate } from "@/lib/frameRate";

/* ── Types ─────────────────────────────────────────────────────────────────── */

export interface RecordingSessionOptions {
  frameRate: string;
  resolution: "1080p" | "4K";
  selectedMic: string;
  backgroundBlur: boolean;
  webcamPosition: "corner" | "side" | "pip";
  zoomPreset: ZoomPresetId;
  zoomConfig: ZoomEngineConfig;
  isDeveloperMode: boolean;
  developerConfig: DeveloperRecordingConfig | null;
  cursorSourceMode: CursorSourceMode;
  selectedCursorPackId: string | null;
  cursorPreset: CursorPreset;
  themeCursorScale: CursorSizePreset;
  smoothCursorEnabled: boolean;
  smoothingStrength: number;
}

export interface RecordingSessionReturn {
  // ── Recording state ─────────────────────────────────────────────────────
  recordingState: string;
  countdown: number;
  elapsedSeconds: number;
  fileSizeBytes: number;
  recordedVideoUrl: string;
  recordedBlob: Blob | null;
  cameraVideoUrl: string | null;
  cameraBlob: Blob | null;
  cursorDataset: unknown;
  preprocessedDataset: unknown;
  zoomKeyframes: unknown[];
  isNative: boolean;
  captureMode: string;
  capabilities: unknown;
  features: unknown;
  screenStream: MediaStream | null;
  audioLevel: number;
  liveSampleCount: number;
  recordingStream: MediaStream | null;
  isSwitchingSource: boolean;
  isLive: boolean;
  isActive: boolean;
  isPreparing: boolean;
  isCountdown: boolean;
  isProcessing: boolean;
  isRecordingSession: boolean;
  isPausedSession: boolean;
  recorderUiState: string;
  regionBounds: unknown;
  currentSourceName: string;
  diskLow: boolean;
  estimatedTotalBytes: number;
  autoStopWarning: boolean;
  autoStopReason: string;
  recorderStalled: boolean;
  sourceSegments: unknown[];

  // ── UI settings ─────────────────────────────────────────────────────────
  selectedScreen: string;
  setSelectedScreen: (id: string) => void;
  selectedMic: string;
  setSelectedMic: (id: string) => void;
  isWebcamOn: boolean;
  webcamPosition: string;
  setWebcamPosition: (pos: "corner" | "side" | "pip") => void;
  backgroundBlur: boolean;
  webcamStream: MediaStream | null;
  segmentationReady: boolean;

  // ── Actions ─────────────────────────────────────────────────────────────
  startRecording: () => Promise<void>;
  stopRecording: () => void;
  pauseRecording: () => void;
  resumeRecording: () => void;
  discard: () => void;
  toggleWebcam: () => Promise<void>;
  toggleBlur: (enabled: boolean) => void;
  transitionToEditor: (pendingExport?: boolean) => void;
  beginSourceSwitch: () => void;
  cancelSourceSwitch: () => void;
  replaceScreenSource: (source: CaptureSource) => Promise<boolean>;
  requestScreenCapture: (sourceId: string) => Promise<MediaStream | null>;
  requestRegionCapture: (bounds: RegionBounds) => Promise<MediaStream | null>;

  // ── Floating toolbar ────────────────────────────────────────────────────
  handleFloatingToolbarCommand: (command: FloatingToolbarCommand) => Promise<void>;

  // ── Developer session data ──────────────────────────────────────────────
  getDevSessionData: () => ReturnType<DeveloperRecordingManager["getSessionData"]> | null;

  // ── Cursor theme (for RecordingWorkspace) ────────────────────────────────
  cursorSourceMode: CursorSourceMode;
  selectedCursorPackId: string | null;
  cursorPreset: CursorPreset;
  themeCursorScale: CursorSizePreset;
  smoothCursorEnabled: boolean;
  smoothingStrength: number;
  setCursorSourceMode: (mode: CursorSourceMode) => void;
  setSelectedCursorPackId: (id: string | null) => void;
  setCursorPreset: (preset: CursorPreset) => void;
  setThemeCursorScale: (scale: CursorSizePreset) => void;
  setSmoothCursorEnabled: (enabled: boolean) => void;
  setSmoothingStrength: (strength: number) => void;
}

/* ── Hook ──────────────────────────────────────────────────────────────────── */

export function useRecordingSession(options: RecordingSessionOptions): RecordingSessionReturn {
  const { toast } = useToast();
  const navigate = useNavigate();
  const createEditorSession = useEditorSessionStore((s) => s.createSession);
  const activateScene = useSceneStore((s) => s.activateScene);

  const cursorManagerRef = useRef(getCursorManager());
  const devManagerRef = useRef<DeveloperRecordingManager | null>(null);
  const pendingRecordRef = useRef(false);
  const pendingToolbarStartRef = useRef(false);
  const previousMicDeviceRef = useRef(options.selectedMic === "none" ? "default" : options.selectedMic);
  const cursorCapturedForPreviewRef = useRef(false);

  // ── UI settings ───────────────────────────────────────────────────────────
  const [selectedScreen, setSelectedScreen] = useState("screen-1");
  const [isWebcamOn, setIsWebcamOn] = useState(false);
  const [webcamStream, setWebcamStream] = useState<MediaStream | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const webcamLayoutRef = useRef<import("@/hooks/useCanvasCompositor").WebcamLayout | null>(null);

  // ── Cursor theme ──────────────────────────────────────────────────────────
  const [cursorSourceMode, setCursorSourceMode] = useState<CursorSourceMode>("system");
  const [selectedCursorPackId, setSelectedCursorPackId] = useState<string | null>(null);
  const [cursorPreset, setCursorPreset] = useState<CursorPreset>("normal");
  const [themeCursorScale, setThemeCursorScale] = useState<CursorSizePreset>(1.0);
  const [smoothCursorEnabled, setSmoothCursorEnabled] = useState(true);
  const [smoothingStrength, setSmoothingStrength] = useState(50);

  // ── Webcam segmentation ───────────────────────────────────────────────────
  const segmentation = useWebcamSegmentation({ blurRadius: 14, fps: 30 });

  // ── Hybrid Recorder ───────────────────────────────────────────────────────
  const safeFrameRate = normalizeFrameRate(options.frameRate);

  const recorder = useHybridRecorder({
    frameRate: safeFrameRate,
    resolution: options.resolution,
    micDeviceId: options.selectedMic === "none" ? undefined : options.selectedMic,
    suppressSystemCursor: true,
    webcamStream: segmentation.processedStream ?? webcamStream,
    webcamLayout: webcamLayoutRef,
    limits: {
      maxDurationSecs: 60 * 60 * 4,
      maxFileBytes: 20 * 1024 * 1024 * 1024,
    },
  });

  const {
    recordingState, countdown, elapsedSeconds, fileSizeBytes,
    recordedVideoUrl, recordedBlob, cameraVideoUrl, cameraBlob,
    cursorDataset, preprocessedDataset, zoomKeyframes,
    isNative, captureMode, capabilities, features,
    screenStream, audioLevel, liveSampleCount, recordingStream,
    isSwitchingSource, beginSourceSwitch, cancelSourceSwitch,
    startCountdown, stopRecording, pauseRecording, resumeRecording,
    startEditing, resetToIdle,
    requestScreenCapture, requestRegionCapture, stopScreenCapture,
    regionBounds, replaceScreenSource, sourceSegments, currentSourceName,
    diskLow, estimatedTotalBytes, autoStopWarning, autoStopReason, recorderStalled,
  } = recorder;

  // ── Canvas compositor ─────────────────────────────────────────────────────
  const { startCompositing, stopCompositing } = useCanvasCursorRecorder({
    screenStream,
    frameRate: safeFrameRate,
    showCursor: true,
    cursorSize: 28,
    smoothingConfig: {
      enabled: true, mode: "realtime", intensity: 0.5, strength: 50,
      adaptive: true, velocityAwareness: 0.8, maxLagPixels: 20,
    },
    zoomPreset: options.zoomPreset,
    zoomConfig: options.zoomConfig,
  });

  // ── Derived state ─────────────────────────────────────────────────────────
  const isActive = recordingState === "recording" || recordingState === "paused";
  const isPreparing = recordingState === "countdown";
  const isCountdown = recordingState === "countdown";
  const isProcessing = recordingState === "processing";
  const isRecordingSession = recordingState === "recording";
  const isPausedSession = recordingState === "paused";
  const isLive = isPreparing || isActive || recordingState === "processing";

  const recorderUiState = isProcessing
    ? "stopping"
    : isPreparing
      ? "preparing"
      : isRecordingSession
        ? "recording"
        : isPausedSession
          ? "paused"
          : "preparing";

  // ── Mic tracking ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (options.selectedMic !== "none") {
      previousMicDeviceRef.current = options.selectedMic;
    }
  }, [options.selectedMic]);

  // ── Webcam layout builder ─────────────────────────────────────────────────
  const buildWebcamLayout = useCallback((): import("@/hooks/useCanvasCompositor").WebcamLayout | null => {
    if (!isWebcamOn || !webcamStreamRef.current) return null;
    const cw = 1280; const ch = 720; const pad = 16; const size = 180;
    const h = Math.round(size * 0.75);
    switch (options.webcamPosition) {
      case "corner":
        return { x: cw - size - pad, y: ch - h - pad, width: size, height: h, shape: "ellipse" };
      case "pip":
        return { x: pad, y: ch - h - pad, width: size, height: h, shape: "ellipse" };
      case "side":
        return { x: cw - 240, y: 0, width: 240, height: ch, shape: "rectangle" };
      default:
        return { x: cw - size - pad, y: ch - h - pad, width: size, height: h, shape: "ellipse" };
    }
  }, [isWebcamOn, options.webcamPosition]);

  // ── Cursor theme helpers ──────────────────────────────────────────────────
  const handleInstantPreview = useCallback(async (packId: string) => {
    if (!isElectron()) return;
    try {
      if (!cursorCapturedForPreviewRef.current) {
        await cursorManagerRef.current.captureCurrentCursor();
        cursorCapturedForPreviewRef.current = true;
      }
      await cursorManagerRef.current.previewCursor(packId);
    } catch (e) {
      console.warn("Instant cursor preview failed:", e);
    }
  }, []);

  const handlePresetChange = useCallback((preset: CursorPreset) => {
    setCursorPreset(preset);
    const presetConfig = getPresetList().find((p) => p.id === preset);
    if (presetConfig?.recommendedPackId) {
      setSelectedCursorPackId(presetConfig.recommendedPackId);
      setCursorSourceMode("theme");
      void handleInstantPreview(presetConfig.recommendedPackId);
    }
  }, [handleInstantPreview]);

  const handleSelectCursorPack = useCallback((packId: string) => {
    setSelectedCursorPackId(packId);
    if (cursorSourceMode === "theme") {
      void handleInstantPreview(packId);
    }
  }, [cursorSourceMode, handleInstantPreview]);

  const handleSourceModeChange = useCallback((mode: CursorSourceMode) => {
    setCursorSourceMode(mode);
    if (mode === "system") {
      void cursorManagerRef.current.forceRestore();
      cursorCapturedForPreviewRef.current = false;
    }
  }, []);

  // ── Derive cursor settings ────────────────────────────────────────────────
  const cursorSettings = useMemo(
    () => ({
      ...getPresetSettings(cursorPreset),
      smoothMotionEnabled: smoothCursorEnabled,
      smoothingStrength,
    }),
    [cursorPreset, smoothCursorEnabled, smoothingStrength]
  );

  // ── Webcam controls ───────────────────────────────────────────────────────
  const toggleWebcam = useCallback(async () => {
    const nextOn = !isWebcamOn;
    if (nextOn) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        webcamStreamRef.current = stream;
        setWebcamStream(stream);
        setIsWebcamOn(true);
        if (options.backgroundBlur) segmentation.enable(stream);
      } catch {
        toast({ title: "Webcam unavailable", description: "Could not access the camera." });
        setIsWebcamOn(false);
      }
    } else {
      segmentation.disable();
      webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
      setWebcamStream(null);
      setIsWebcamOn(false);
    }
  }, [isWebcamOn, options.backgroundBlur, segmentation, toast]);

  const toggleBlur = useCallback((enabled: boolean) => {
    if (enabled && webcamStreamRef.current) segmentation.enable(webcamStreamRef.current);
    else segmentation.disable();
  }, [segmentation]);

  // ── Recording controls ────────────────────────────────────────────────────
  const captureSourceAndStart = useCallback(async (source: CaptureSource) => {
    setSelectedScreen(source.id);
    const stream = await requestScreenCapture(source.id);
    if (!stream) {
      toast({ title: "Screen selection failed", description: "Could not capture the selected source." });
      pendingRecordRef.current = false;
      pendingToolbarStartRef.current = false;
      return;
    }
    if (pendingRecordRef.current || pendingToolbarStartRef.current) {
      pendingRecordRef.current = false;
      pendingToolbarStartRef.current = false;
      webcamLayoutRef.current = buildWebcamLayout();
      if (!isNative && stream) startCompositing();
      startCountdown();
    }
  }, [requestScreenCapture, toast, buildWebcamLayout, isNative, startCompositing, startCountdown]);

  const startRecording = useCallback(async () => {
    const scenes = useSceneStore.getState().scenes;
    const scenesWithSources = scenes.filter((s) => s.sourceId && s.sourceAvailable);

    if (scenesWithSources.length > 0) {
      let activeScene = useSceneStore.getState().getActiveScene();
      if (!activeScene || !activeScene.sourceId || !activeScene.sourceAvailable) {
        activeScene = scenesWithSources[0];
        activateScene(activeScene.id);
      }
      setSelectedScreen(activeScene.sourceId!);
      const stream = await requestScreenCapture(activeScene.sourceId!);
      if (stream) {
        webcamLayoutRef.current = buildWebcamLayout();
        if (!isNative && stream) startCompositing();

        if (cursorSourceMode === "theme" && selectedCursorPackId) {
          try {
            await cursorManagerRef.current.prepareForRecording(selectedCursorPackId);
          } catch (e) {
            console.warn("Cursor theme application failed:", e);
            toast({ title: "Cursor Theme Failed", description: e instanceof Error ? e.message : "Could not apply cursor theme.", variant: "destructive" });
            return;
          }
        }
        startCountdown();
        return;
      }
    }

    if (screenStream) {
      webcamLayoutRef.current = buildWebcamLayout();
      if (!isNative && screenStream) startCompositing();

      if (cursorSourceMode === "theme" && selectedCursorPackId) {
        try {
          await cursorManagerRef.current.prepareForRecording(selectedCursorPackId);
        } catch (e) {
          console.warn("Cursor theme application failed:", e);
          toast({ title: "Cursor Theme Failed", description: e instanceof Error ? e.message : "Could not apply cursor theme.", variant: "destructive" });
          return;
        }
      }
      startCountdown();
      return;
    }

    try {
      const autoSourceId = await nativeBridge.getScreenSourceId();
      if (!autoSourceId) {
        toast({ title: "No screen source available", description: "Please select a screen or window to record before starting." });
        pendingRecordRef.current = true;
        return;
      }
      const stream = await requestScreenCapture(autoSourceId);
      if (!stream) {
        toast({ title: "Screen capture failed", description: "Could not capture the selected source." });
        pendingRecordRef.current = true;
        return;
      }
      webcamLayoutRef.current = buildWebcamLayout();
      if (!isNative && stream) startCompositing();
      startCountdown();
    } catch {
      toast({ title: "No screen source selected", description: "Please select a screen or window to record before starting." });
      pendingRecordRef.current = true;
    }
  }, [screenStream, startCountdown, isNative, startCompositing, buildWebcamLayout, cursorSourceMode, selectedCursorPackId, toast, requestScreenCapture, activateScene]);

  const discard = useCallback(() => {
    stopCompositing();
    stopScreenCapture();
    resetToIdle();
    pendingToolbarStartRef.current = false;
    pendingRecordRef.current = false;
    void cursorManagerRef.current.forceRestore();
  }, [stopCompositing, stopScreenCapture, resetToIdle]);

  const transitionToEditor = useCallback(
    (pendingExportIntent = false) => {
      if (!recordedVideoUrl) return;
      nativeBridge.restoreMainWindow();
      startEditing();

      const devData = devManagerRef.current?.getSessionData() ?? null;
      const session = createEditorSession({
        recordedVideoUrl,
        recordedBlob,
        cameraVideoUrl,
        cameraBlob,
        cursorDataset,
        exportCursorDataset: preprocessedDataset ?? null,
        zoomKeyframes,
        cameraKeyframes: cameraVideoUrl ? [{ ...DEFAULT_CAMERA_KEYFRAME, time: 0 }] : [],
        isNative,
        captureMode,
        liveSampleCount,
        cursorSourceMode,
        cursorPackId: selectedCursorPackId,
        cursorSettings,
        pendingExportIntent,
        sourceSegments,
        isDeveloperMode: options.isDeveloperMode,
        developerConfig: options.developerConfig ?? null,
        developerData: devData,
        recordingMode: options.isDeveloperMode ? "developer" : "standard",
      });

      navigate(`/editor/${session.asset.id}`);
    },
    [
      cameraBlob, cameraVideoUrl, captureMode, createEditorSession, cursorDataset,
      isNative, liveSampleCount, navigate, preprocessedDataset, recordedBlob,
      recordedVideoUrl, startEditing, zoomKeyframes, options.isDeveloperMode,
      options.developerConfig, sourceSegments, cursorSourceMode, selectedCursorPackId,
      cursorSettings,
    ]
  );

  // ── Floating toolbar commands ─────────────────────────────────────────────
  const handleFloatingToolbarCommand = useCallback(
    async (command: FloatingToolbarCommand) => {
      switch (command.type) {
        case "open-source-picker":
          pendingRecordRef.current = false;
          pendingToolbarStartRef.current = false;
          return;
        case "select-source": {
          const source = { id: command.sourceId, name: command.sourceName ?? "Selected source", type: "screen" as const };
          await captureSourceAndStart(source);
          return;
        }
        case "toggle-mic": {
          // handled by parent through setSelectedMic
          return;
        }
        case "toggle-camera":
          void toggleWebcam();
          return;
        case "start-recording":
          if (screenStream) {
            pendingToolbarStartRef.current = false;
            webcamLayoutRef.current = buildWebcamLayout();
            if (!isNative && screenStream) startCompositing();
            startCountdown();
          } else {
            pendingToolbarStartRef.current = true;
          }
          return;
        case "pause-recording":
          if (recordingState === "recording") void pauseRecording();
          return;
        case "resume-recording":
          if (recordingState === "paused") void resumeRecording();
          return;
        case "stop-recording":
          pendingToolbarStartRef.current = false;
          pendingRecordRef.current = false;
          void stopRecording();
          nativeBridge.restoreMainWindow();
          return;
        case "open-settings":
        case "expand-app":
          nativeBridge.restoreMainWindow();
          return;
        case "change-recording-source":
          if (recordingState === "recording" || recordingState === "paused") {
            beginSourceSwitch();
          }
          return;
        case "close-toolbar": return;
        default: return;
      }
    },
    [buildWebcamLayout, toggleWebcam, beginSourceSwitch, isNative, pauseRecording,
      recordingState, resumeRecording, screenStream, startCompositing, startCountdown,
      stopRecording, captureSourceAndStart]
  );

  // ── Developer mode ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!options.isDeveloperMode) return;
    if (recordingState === "recording") {
      if (devManagerRef.current) devManagerRef.current.reset();
      devManagerRef.current = new DeveloperRecordingManager();
      if (options.developerConfig) devManagerRef.current.configure(options.developerConfig);
      devManagerRef.current.startRecording();
    }
    if (recordingState === "processing" || recordingState === "preview") {
      devManagerRef.current?.stopRecording();
    }
    if (recordingState === "idle") {
      devManagerRef.current?.reset();
      devManagerRef.current = null;
    }
  }, [recordingState, options.isDeveloperMode, options.developerConfig]);

  // ── Webcam cleanup ────────────────────────────────────────────────────────
  useEffect(() => {
    if (recordingState !== "processing" && recordingState !== "preview" && recordingState !== "editing") return;
    segmentation.disable();
    webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
    webcamStreamRef.current = null;
    setWebcamStream(null);
    setIsWebcamOn(false);
  }, [recordingState, segmentation]);

  // ── Cursor cleanup ────────────────────────────────────────────────────────
  useEffect(() => {
    if (recordingState === "processing" || recordingState === "preview" || recordingState === "editing") {
      void cursorManagerRef.current.restoreOriginalCursor();
    }
  }, [recordingState]);

  useEffect(() => {
    return () => {
      void cursorManagerRef.current.forceRestore();
      webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return {
    // Recording state
    recordingState, countdown, elapsedSeconds, fileSizeBytes,
    recordedVideoUrl, recordedBlob, cameraVideoUrl, cameraBlob,
    cursorDataset, preprocessedDataset, zoomKeyframes,
    isNative, captureMode, capabilities, features,
    screenStream, audioLevel, liveSampleCount, recordingStream,
    isSwitchingSource, isLive, isActive, isPreparing, isCountdown,
    isProcessing, isRecordingSession, isPausedSession,
    recorderUiState, regionBounds, currentSourceName,
    diskLow, estimatedTotalBytes, autoStopWarning, autoStopReason,
    recorderStalled, sourceSegments,

    // UI settings
    selectedScreen, setSelectedScreen,
    selectedMic: options.selectedMic,
    setSelectedMic: () => {}, // handled by parent
    isWebcamOn,
    webcamPosition: options.webcamPosition,
    setWebcamPosition: () => {}, // handled by parent
    backgroundBlur: options.backgroundBlur,
    webcamStream: segmentation.processedStream ?? webcamStream,
    segmentationReady: segmentation.isReady,

    // Actions
    startRecording,
    stopRecording: () => { pendingToolbarStartRef.current = false; pendingRecordRef.current = false; void stopRecording(); },
    pauseRecording: () => void pauseRecording(),
    resumeRecording: () => void resumeRecording(),
    discard,
    toggleWebcam,
    toggleBlur,
    transitionToEditor,
    beginSourceSwitch,
    cancelSourceSwitch,
    replaceScreenSource,
    requestScreenCapture,
    requestRegionCapture,

    // Floating toolbar
    handleFloatingToolbarCommand,

    // Developer
    getDevSessionData: () => devManagerRef.current?.getSessionData?.() ?? null,

    // Cursor theme
    cursorSourceMode, selectedCursorPackId, cursorPreset, themeCursorScale,
    smoothCursorEnabled, smoothingStrength,
    setCursorSourceMode: handleSourceModeChange,
    setSelectedCursorPackId: handleSelectCursorPack,
    setCursorPreset: handlePresetChange,
    setThemeCursorScale,
    setSmoothCursorEnabled,
    setSmoothingStrength,
  };
}
