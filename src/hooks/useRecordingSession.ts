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
import { useWebcamSegmentation } from "@/hooks/useWebcamSegmentation";
import { nativeBridge, isElectron, type CaptureSource, type FloatingToolbarCommand } from "@/lib/nativeBridge";
import { DEFAULT_CAMERA_KEYFRAME } from "@/lib/cameraKeyframes";
import {
  toGeneratorOptions,
  type ZoomPresetId,
  type ZoomSettings,
} from "@/lib/zoomSettings";
import { useEditorSessionStore } from "@/state/editorSession";
import { CursorManager, getCursorManager } from "@/lib/cursorManager";
import type { CursorSourceMode } from "@/lib/cursorPack";
import { getPresetSettings, getPresetList, type CursorPreset } from "@/lib/cursorPresets";
import { getCursorPack } from "@/lib/cursorPack";
import type { CursorSizePreset } from "@/lib/cursorNormalizer";
import type { Scene } from "@/types/scene";
import { useSceneStore } from "@/state/sceneStore";
import { useToast } from "@/components/ui/use-toast";
import type {
  CaptureSettings,
  ResolvedCaptureProfile,
  SourceInfo,
} from "@/lib/captureSettings";

/* ── Types ─────────────────────────────────────────────────────────────────── */

export interface RecordingSessionOptions {
  /** Everything the user configured under Capture Settings. */
  captureSettings: CaptureSettings;
  selectedMic: string;
  backgroundBlur: boolean;
  webcamPosition: "corner" | "side" | "pip";
  zoomPreset: ZoomPresetId;
  zoomConfig: ZoomSettings;
  cursorSourceMode: CursorSourceMode;
  selectedCursorPackId: string | null;
  cursorPreset: CursorPreset;
  themeCursorScale: CursorSizePreset;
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
  cursorDatasetPath: string | null;
  preprocessedDataset: unknown;
  zoomKeyframes: unknown[];
  isNative: boolean;
  captureMode: string;
  capabilities: unknown;
  features: unknown;
  /** Capture settings resolved against the live source — the encoder's config. */
  captureProfile: ResolvedCaptureProfile;
  /** Real source dimensions and rate, or `null` before capture starts. */
  captureSource: SourceInfo | null;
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

  // ── Cursor theme (for the Cursor workspace tab) ──────────────────────────
  cursorSourceMode: CursorSourceMode;
  selectedCursorPackId: string | null;
  cursorPreset: CursorPreset;
  themeCursorScale: CursorSizePreset;
  setCursorSourceMode: (mode: CursorSourceMode) => void;
  setSelectedCursorPackId: (id: string | null) => void;
  setCursorPreset: (preset: CursorPreset) => void;
  setThemeCursorScale: (scale: CursorSizePreset) => void;
}

/* ── Hook ──────────────────────────────────────────────────────────────────── */

export function useRecordingSession(options: RecordingSessionOptions): RecordingSessionReturn {
  const { toast } = useToast();
  const navigate = useNavigate();
  const createEditorSession = useEditorSessionStore((s) => s.createSession);
  const activateScene = useSceneStore((s) => s.activateScene);

  const cursorManagerRef = useRef(getCursorManager());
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

  // ── Webcam segmentation ───────────────────────────────────────────────────
  const segmentation = useWebcamSegmentation({ blurRadius: 14, fps: 30 });
  const browserCursorPack = useMemo(() => {
    if (cursorSourceMode !== "theme" || !selectedCursorPackId) return null;
    return getCursorPack(selectedCursorPackId)?.cursors.default ?? null;
  }, [cursorSourceMode, selectedCursorPackId]);

  // ── Hybrid Recorder ───────────────────────────────────────────────────────
  // Capture settings are forwarded verbatim; the recorder owns resolving them
  // against the live source, so its encoder configuration and the numbers shown
  // in the UI both come from one place.
  const recorder = useHybridRecorder({
    frameRate: options.captureSettings.frameRate,
    resolution: options.captureSettings.resolution,
    videoBitrate: options.captureSettings.videoBitrate,
    container: options.captureSettings.container,
    audioSampleRate: options.captureSettings.audioSampleRate,
    audioBitrate: options.captureSettings.audioBitrate,
    micDeviceId: options.selectedMic === "none" ? undefined : options.selectedMic,
    // System mode uses the post-process cursor replacement. Theme mode applies
    // a real Windows cursor before recording, so native capture must include it.
    suppressSystemCursor: options.cursorSourceMode !== "theme",
    cursorVisible: getPresetSettings(options.cursorPreset).visible ?? true,
    cursorSize: Math.round(28 * (getPresetSettings(options.cursorPreset).scale ?? 1)),
    cursorStyle: browserCursorPack ? "custom-svg" : (getPresetSettings(options.cursorPreset).cursorStyle ?? "default"),
cursorColor: getPresetSettings(options.cursorPreset).cursorColor ?? "#ffffff",
    accentColor: getPresetSettings(options.cursorPreset).accentColor ?? "#fbbf24",
    cursorSpotlight: getPresetSettings(options.cursorPreset).spotlightEnabled ?? false,
    cursorSpeedScale: getPresetSettings(options.cursorPreset).speedScaleEnabled ?? false,
    cursorSvg: browserCursorPack?.svg,
    cursorSvgWidth: browserCursorPack?.width,
    cursorSvgHeight: browserCursorPack?.height,
    cursorHotspotX: browserCursorPack?.hotspotX,
    cursorHotspotY: browserCursorPack?.hotspotY,
    // Forwarded so the live overlay resolves the same spring as the editor and
    // the export; previously the live path smoothed at a fixed weight and the
    // smoothing slider had no effect on the recording preview.
    cursorSmoothingStrength:
      getPresetSettings(options.cursorPreset).smoothingStrength ?? 50,
    cursorSmoothMotion: getPresetSettings(options.cursorPreset).smoothMotionEnabled ?? true,
    webcamStream: segmentation.processedStream ?? webcamStream,
    webcamLayout: webcamLayoutRef,
    // Zoom settings are the ones the user actually configured; the preset
    // decides whether anything is generated at all.
    zoomKeyframeOpts: toGeneratorOptions(options.zoomPreset, options.zoomConfig),
    limits: {
      maxDurationSecs: 60 * 60 * 4,
      maxFileBytes: 20 * 1024 * 1024 * 1024,
    },
  });

  const {
    recordingState, countdown, elapsedSeconds, fileSizeBytes,
    recordedVideoUrl, recordedBlob, cameraVideoUrl, cameraBlob,
    cursorDataset, preprocessedDataset, zoomKeyframes, cursorDatasetPath,
    isNative, captureMode, capabilities, features, captureProfile, captureSource,
    screenStream, audioLevel, liveSampleCount, recordingStream,
    isSwitchingSource, beginSourceSwitch, cancelSourceSwitch,
    startCountdown, stopRecording, pauseRecording, resumeRecording,
    startEditing, resetToIdle,
    requestScreenCapture, requestRegionCapture, stopScreenCapture,
    regionBounds, replaceScreenSource, sourceSegments, currentSourceName,
    diskLow, estimatedTotalBytes, autoStopWarning, autoStopReason, recorderStalled,
  } = recorder;

  // ── Derive cursor settings ────────────────────────────────────────────────
  const cursorSettings = useMemo(
    () => ({
      ...getPresetSettings(cursorPreset),
      smoothMotionEnabled: false,
    }),
    [cursorPreset]
  );

  // ── Canvas compositor ─────────────────────────────────────────────────────
  // The hybrid recorder owns the single recording compositor. Keeping a
  // second off-screen compositor here caused cursor frames to be generated
  // for a stream that was never recorded.
  const startCompositing = useCallback(() => {}, []);
  const stopCompositing = useCallback(() => {}, []);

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

      const session = createEditorSession({
        recordedVideoUrl,
        recordedBlob,
        cameraVideoUrl,
        cameraBlob,
        cursorDataset,
        exportCursorDataset: preprocessedDataset ?? null,
        cursorDatasetPath,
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
      });

      navigate(`/editor/${session.asset.id}`);
    },
    [
      cameraBlob, cameraVideoUrl, captureMode, createEditorSession, cursorDataset,
      cursorDatasetPath,
      isNative, liveSampleCount, navigate, preprocessedDataset, recordedBlob,
      recordedVideoUrl, startEditing, zoomKeyframes,
      sourceSegments, cursorSourceMode, selectedCursorPackId,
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
    cursorDataset, preprocessedDataset, zoomKeyframes, cursorDatasetPath,
    isNative, captureMode, capabilities, features, captureProfile, captureSource,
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

    // Cursor theme
    cursorSourceMode, selectedCursorPackId, cursorPreset, themeCursorScale,
    setCursorSourceMode: handleSourceModeChange,
    setSelectedCursorPackId: handleSelectCursorPack,
    setCursorPreset: handlePresetChange,
    setThemeCursorScale,
  };
}
