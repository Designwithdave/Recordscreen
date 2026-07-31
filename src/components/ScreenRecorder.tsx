/**
 * ScreenRecorder — Main orchestrator component (Refactored)
 *
 * Architecture Rule: Electron Records / Tempo Lab Edits
 *
 * This component is a THIN SHELL. All recording logic lives in useHybridRecorder.
 */

import React, { useState, useRef, useCallback, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router-dom";
import RecordingPreviewScreen from "./recorder/RecordingPreviewScreen";
import PreviewWindow from "./recorder/PreviewWindow";
import RegionSelectorOverlay, { type RegionBounds } from "./recorder/RegionSelectorOverlay";
import SourcePickerModal from "./recorder/SourcePickerModal";
import SourceChangeModal from "./recorder/SourceChangeModal";
import RecordingSourceOverlay from "./recorder/RecordingSourceOverlay";
import { createSourceManager } from "@/lib/SourceManager";
import RecordingSessionBar, { type RecorderUiState } from "./recorder/RecordingSessionBar";
import RecordingHeader from "./recorder/RecordingHeader";
import RecordingSetupPanel from "./recorder/RecordingSetupPanel";
import RecordingStatusCard from "./recorder/RecordingStatusCard";
import RecordingMetadataCard from "./recorder/RecordingMetadataCard";
import UpdateNotificationCard from "./recorder/UpdateNotificationCard";
import AdvancedSettingsModal from "./recorder/AdvancedSettingsModal";
import { KeyboardShortcutsOverlay } from "./recorder/KeyboardShortcutsOverlay";
import PreFlightChecklist, { shouldSkipPreFlight } from "./recorder/PreFlightChecklist";
import StatusBar from "./recorder/StatusBar";
import StudioUI from "./StudioUI";
import { Button } from "@/components/ui/button";
import { ToastAction } from "@/components/ui/toast";
import { Loading01Icon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/use-toast";
import { useHybridRecorder } from "@/hooks/useHybridRecorder";
import { useCanvasCursorRecorder } from "@/hooks/useCanvasCursorRecorder";
import { useWebcamSegmentation } from "@/hooks/useWebcamSegmentation";
import { nativeBridge, isElectron, type CaptureSource, type FloatingRecordingCompletedPayload, type FloatingToolbarCommand } from "@/lib/nativeBridge";
import { DEFAULT_CAMERA_KEYFRAME } from "@/lib/cameraKeyframes";
import { DEFAULT_FRAME_RATE, normalizeFrameRate } from "@/lib/frameRate";
import type { AppMode } from "@/state/appMode";
import { useEditorSessionStore } from "@/state/editorSession";
import { DeveloperRecordingManager } from "@/developer/DeveloperRecordingManager";
import type { DeveloperRecordingConfig } from "@/developer/types";
import { CursorManager, getCursorManager } from "@/lib/cursorManager";
import type { CursorSourceMode, CursorPack } from "@/lib/cursorPack";
import { getPresetSettings, getPresetList, type CursorPreset } from "@/lib/cursorPresets";
import type { CursorSettings } from "@/lib/cursorSettings";
import type { CursorSizePreset } from "@/lib/cursorNormalizer";
import RecordingWorkspace from "./recorder/RecordingWorkspace";
import { useSceneStore } from "@/state/sceneStore";
import type { Scene } from "@/types/scene";

type UpdaterState = "idle" | "downloading" | "ready";

type ScreenRecorderProps = {
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  isDeveloperMode?: boolean;
  developerConfig?: DeveloperRecordingConfig | null;
};

const ScreenRecorder = ({ mode, onModeChange, isDeveloperMode = false, developerConfig }: ScreenRecorderProps) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const createEditorSession = useEditorSessionStore((state) => state.createSession);

  const devManagerRef = useRef<DeveloperRecordingManager | null>(null);

  // ── UI settings (do not affect recording pipeline) ──────────────────────────
  const [selectedScreen, setSelectedScreen] = useState("screen-1");
  const [isWebcamOn, setIsWebcamOn] = useState(false);
  const [selectedMic, setSelectedMic] = useState("default");
  const [resolution, setResolution] = useState<"1080p" | "4K">("1080p");
  const [frameRate, setFrameRate] = useState(String(DEFAULT_FRAME_RATE));
  const [webcamPosition, setWebcamPosition] = useState<"corner" | "side" | "pip">("corner");
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showPreFlight, setShowPreFlight] = useState(false);

  // ── Cursor Theme state ──────────────────────────────────────────────────────
  const [cursorSourceMode, setCursorSourceMode] = useState<CursorSourceMode>("system");
  const [selectedCursorPackId, setSelectedCursorPackId] = useState<string | null>(null);
  const [cursorPreset, setCursorPreset] = useState<CursorPreset>("normal");
  const [themeCursorScale, setThemeCursorScale] = useState<CursorSizePreset>(1.0);
  const [smoothCursorEnabled, setSmoothCursorEnabled] = useState(true);
  const [smoothingStrength, setSmoothingStrength] = useState(50);
  const cursorManagerRef = useRef(getCursorManager());

  // ── Scene Management ────────────────────────────────────────────────────────
  const hydrate = useSceneStore((s) => s.hydrate);
  const scenes = useSceneStore((s) => s.scenes);
  const activateScene = useSceneStore((s) => s.activateScene);
  const updateSceneSource = useSceneStore((s) => s.updateSceneSource);
  const pendingSceneSourceRef = useRef<string | null>(null);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // Derive cursor settings from the active preset, with user overrides
  const cursorSettings = React.useMemo(
    () => ({
      ...getPresetSettings(cursorPreset),
      smoothMotionEnabled: smoothCursorEnabled,
      smoothingStrength,
    }),
    [cursorPreset, smoothCursorEnabled, smoothingStrength]
  );

  // Auto-select recommended pack when preset changes
  const handlePresetChange = useCallback(
    (preset: CursorPreset) => {
      setCursorPreset(preset);
      const presetConfig = getPresetList().find((p) => p.id === preset);
      if (presetConfig?.recommendedPackId) {
        setSelectedCursorPackId(presetConfig.recommendedPackId);
        setCursorSourceMode("theme");
        void handleInstantPreview(presetConfig.recommendedPackId);
      }
    },
    []
  );

  // Track whether we've already captured the cursor for preview
  const cursorCapturedForPreviewRef = useRef(false);

  const handleInstantPreview = useCallback(
    async (packId: string) => {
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
    },
    []
  );

  const handleSelectCursorPack = useCallback(
    (packId: string) => {
      setSelectedCursorPackId(packId);
      if (cursorSourceMode === "theme") {
        void handleInstantPreview(packId);
      }
    },
    [cursorSourceMode, handleInstantPreview]
  );

  // Restore cursor when switching back to system mode
  const handleSourceModeChange = useCallback(
    (mode: CursorSourceMode) => {
      setCursorSourceMode(mode);
      if (mode === "system") {
        void cursorManagerRef.current.forceRestore();
        cursorCapturedForPreviewRef.current = false;
      }
    },
    []
  );

  const safeFrameRate = normalizeFrameRate(frameRate);

  /** Background blur via MediaPipe AI segmentation */
  const [backgroundBlur, setBackgroundBlur] = useState(false);
  const segmentation = useWebcamSegmentation({ blurRadius: 14, fps: 30 });

  /** Whether the region-selection overlay is currently shown */
  const [showRegionSelector, setShowRegionSelector] = useState(false);

  /** Whether the source picker modal is open */
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const [updaterState, setUpdaterState] = useState<UpdaterState>("idle");
  const [updateProgressPercent, setUpdateProgressPercent] = useState<number>(0);
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  const [hideUpdateCard, setHideUpdateCard] = useState(false);
  const [floatingCompletedRecording, setFloatingCompletedRecording] = useState<{
    payload: FloatingRecordingCompletedPayload;
    recordedVideoUrl: string;
    recordedBlob: Blob;
  } | null>(null);

  // Webcam stream — independent of screen capture
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const [webcamStream, setWebcamStream] = useState<MediaStream | null>(null);
  const webcamLayoutRef = useRef<import("@/hooks/useCanvasCompositor").WebcamLayout | null>(null);

  // ── Hybrid Recorder — single source of truth ─────────────────────────────────
  const recorder = useHybridRecorder({
    frameRate: safeFrameRate,
    resolution,
    micDeviceId: selectedMic === "none" ? undefined : selectedMic,
    suppressSystemCursor: true,
    webcamStream: segmentation.processedStream ?? webcamStream,
    webcamLayout: webcamLayoutRef,
    limits: {
      maxDurationSecs: 60 * 60 * 4, // 4-hour auto-stop safety net
      maxFileBytes: 20 * 1024 * 1024 * 1024, // 20 GB auto-stop safety net
    },
  });

  const {
    recordingState,
    countdown,
    elapsedSeconds,
    fileSizeBytes,
    recordedVideoUrl,
    recordedBlob,
    cameraVideoUrl,
    cameraBlob,
    cursorDataset,
    preprocessedDataset,
    zoomKeyframes,
    isNative,
    captureMode,
    capabilities,
    features,
    screenStream,
    audioLevel,
    liveSampleCount,
    recordingStream,
    isSwitchingSource,
    beginSourceSwitch,
    cancelSourceSwitch,
    startCountdown,
    stopRecording,
    pauseRecording,
    resumeRecording,
    startEditing,
    resetToIdle,
    requestScreenCapture,
    requestRegionCapture,
    stopScreenCapture,
    regionBounds,
    replaceScreenSource,
    sourceSegments,
    currentSourceName,
    diskLow,
    diskFreeBytes,
    estimatedTotalBytes,
    autoStopWarning,
    autoStopReason,
    recorderStalled,
    zoomController,
    zoomPercent,
  } = recorder;

  const [showSourceChanger, setShowSourceChanger] = useState(false);
  const [sourceChangeOverlay, setSourceChangeOverlay] = useState<{
    visible: boolean;
    name: string;
  }>({ visible: false, name: "" });

  const showSourceOverlay = useCallback((name: string) => {
    setSourceChangeOverlay({ visible: true, name });
    setTimeout(() => {
      setSourceChangeOverlay({ visible: false, name: "" });
    }, 2000);
  }, []);

  const sourceManagerRef = useRef(createSourceManager());

  // ── Canvas cursor compositor ───────────────────────────────────────────────
  const { startCompositing, stopCompositing } = useCanvasCursorRecorder({
    screenStream,
    frameRate: safeFrameRate,
    showCursor: true,
    cursorSize: 28,
  });

  const isActive = recordingState === "recording" || recordingState === "paused";
  const isPreparing = recordingState === "countdown";
  const isCountdown = recordingState === "countdown";
  const isProcessing = recordingState === "processing";
  const isStopping = isProcessing;
  const isRecordingSession = recordingState === "recording";
  const isPausedSession = recordingState === "paused";
  const isLiveSession = isPreparing || isActive || isStopping;
  const recorderUiState: RecorderUiState = isStopping
    ? "stopping"
    : isPreparing
      ? "preparing"
      : isRecordingSession
        ? "recording"
        : isPausedSession
          ? "paused"
          : "preparing";

  // ── Source Manager — monitor source availability ──────────────────────────
  useEffect(() => {
    if (isRecordingSession || isPausedSession) {
      sourceManagerRef.current.startMonitoring();
    } else {
      sourceManagerRef.current.stopMonitoring();
    }
  }, [isRecordingSession, isPausedSession]);

  useEffect(() => {
    const mgr = sourceManagerRef.current;
    const handler = mgr.on((event) => {
      if (event.type === "source-closed") {
        toast({
          title: "Recording Source Closed",
          description: `"${event.source.name}" is no longer available. Choose another source.`,
          variant: "destructive",
          action: (
            <ToastAction altText="Switch Source" onClick={() => setShowSourceChanger(true)}>
              Switch Source
            </ToastAction>
          ),
        });
      }
    });
    return handler;
  }, [toast]);

  useEffect(() => {
    return () => {
      sourceManagerRef.current.destroy();
    };
  }, []);

  // ── Webcam ───────────────────────────────────────────────────────────────────
  const pendingCameraRequestRef = useRef<{ cancel: boolean } | null>(null);

  const handleWebcamToggle = useCallback(async (checked: boolean) => {
    if (checked) {
      // Cancel any in-flight toggle-off -> toggle-on race so the light doesn't
      // come back on after the user turns the camera off.
      if (pendingCameraRequestRef.current) pendingCameraRequestRef.current.cancel = true;
      const token = { cancel: false };
      pendingCameraRequestRef.current = token;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        if (token.cancel) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        webcamStreamRef.current = stream;
        setWebcamStream(stream);
        setIsWebcamOn(true);
        if (backgroundBlur) {
          segmentation.enable(stream);
        }
      } catch {
        toast({ title: "Webcam unavailable", description: "Could not access the camera." });
        setIsWebcamOn(false);
      } finally {
        if (pendingCameraRequestRef.current === token) {
          pendingCameraRequestRef.current = null;
        }
      }
    } else {
      if (pendingCameraRequestRef.current) pendingCameraRequestRef.current.cancel = true;
      segmentation.disable();
      webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
      setWebcamStream(null);
      setIsWebcamOn(false);
    }
  }, [toast, backgroundBlur, segmentation]);

  const handleBlurToggle = useCallback((enabled: boolean) => {
    setBackgroundBlur(enabled);
    if (enabled && webcamStream) {
      segmentation.enable(webcamStream);
    } else {
      segmentation.disable();
    }
  }, [webcamStream, segmentation]);

  // ── Recording controls ───────────────────────────────────────────────────────
  const buildWebcamLayout = useCallback((): import("@/hooks/useCanvasCompositor").WebcamLayout | null => {
    if (!isWebcamOn || !webcamStream) return null;
    const cw = 1280;
    const ch = 720;
    const pad = 16;
    const size = 180;
    const h = Math.round(size * 0.75);
    switch (webcamPosition) {
      case "corner":
        return { x: cw - size - pad, y: ch - h - pad, width: size, height: h, shape: "ellipse" };
      case "pip":
        return { x: pad, y: ch - h - pad, width: size, height: h, shape: "ellipse" };
      case "side":
        return { x: cw - 240, y: 0, width: 240, height: ch, shape: "rectangle" };
      default:
        return { x: cw - size - pad, y: ch - h - pad, width: size, height: h, shape: "ellipse" };
    }
  }, [isWebcamOn, webcamStream, webcamPosition]);

  /** Whether we should start recording immediately after source is picked */
  const pendingRecordRef = useRef(false);
  const pendingToolbarStartRef = useRef(false);
  const previousMicDeviceRef = useRef(selectedMic === "none" ? "default" : selectedMic);

  const proceedToCountdown = useCallback(() => {
    setShowPreFlight(false);
    startCountdown();
  }, [startCountdown]);

  const openPreFlight = useCallback(() => {
    // Power users can opt out of the pre-flight check via its "skip next time" box.
    if (shouldSkipPreFlight()) {
      startCountdown();
      return;
    }
    setShowPreFlight(true);
  }, [startCountdown]);

  useEffect(() => {
    if (selectedMic !== "none") {
      previousMicDeviceRef.current = selectedMic;
    }
  }, [selectedMic]);

  const captureSourceAndMaybeStart = useCallback(
    async (source: CaptureSource) => {
      setSelectedScreen(source.id);
      setShowSourcePicker(false);
      sourceManagerRef.current.setCurrentSource(source);
      const stream = await requestScreenCapture(source.id);
      if (!stream) {
        toast({
          title: "Screen selection failed",
          description: "Could not capture the selected source.",
        });
        pendingRecordRef.current = false;
        pendingToolbarStartRef.current = false;
        return;
      }
      if (pendingRecordRef.current || pendingToolbarStartRef.current) {
        pendingRecordRef.current = false;
        pendingToolbarStartRef.current = false;
        webcamLayoutRef.current = buildWebcamLayout();
        if (!isNative && stream) startCompositing();
        openPreFlight();
      }
    },
    [requestScreenCapture, toast, buildWebcamLayout, isNative, startCompositing, openPreFlight]
  );

  const handleRecord = useCallback(async () => {
    // Scene-based recording: if scenes are configured with sources, obtain source from active scene
    const scenesWithSources = scenes.filter((s) => s.sourceId && s.sourceAvailable);
    if (scenesWithSources.length > 0) {
      let activeScene = useSceneStore.getState().getActiveScene();
      if (!activeScene || !activeScene.sourceId || !activeScene.sourceAvailable) {
        activeScene = scenesWithSources[0];
        activateScene(activeScene.id);
      }
      setSelectedScreen(activeScene.sourceId!);
      sourceManagerRef.current.setCurrentSource({
        id: activeScene.sourceId!,
        name: activeScene.sourceName ?? activeScene.name,
        type: activeScene.sourceType,
      });
      const stream = await requestScreenCapture(activeScene.sourceId!);
      if (stream) {
        webcamLayoutRef.current = buildWebcamLayout();
        if (!isNative && stream) startCompositing();

        if (cursorSourceMode === "theme" && selectedCursorPackId) {
          try {
            await cursorManagerRef.current.prepareForRecording(selectedCursorPackId);
          } catch (e) {
            console.warn("Cursor theme application failed:", e);
            toast({
              title: "Cursor Theme Failed",
              description: e instanceof Error ? e.message : "Could not apply cursor theme. Recording aborted.",
              variant: "destructive",
            });
            return;
          }
        }

        openPreFlight();
        return;
      }
    }

    // Standard recording flow (fallback)
    if (screenStream) {
      webcamLayoutRef.current = buildWebcamLayout();
      if (!isNative && screenStream) startCompositing();

      if (cursorSourceMode === "theme" && selectedCursorPackId) {
        try {
          await cursorManagerRef.current.prepareForRecording(selectedCursorPackId);
        } catch (e) {
          console.warn("Cursor theme application failed:", e);
          toast({
            title: "Cursor Theme Failed",
            description: e instanceof Error ? e.message : "Could not apply cursor theme. Recording aborted.",
            variant: "destructive",
          });
          return;
        }
      }

      openPreFlight();
      return;
    }
    pendingRecordRef.current = true;
    setShowSourcePicker(true);
  }, [screenStream, openPreFlight, isNative, startCompositing, buildWebcamLayout, cursorSourceMode, selectedCursorPackId, toast, scenes, requestScreenCapture, activateScene]);

  const handleSourcePickerConfirm = useCallback(
    async (source: CaptureSource) => {
      if (pendingSceneSourceRef.current) {
        updateSceneSource(pendingSceneSourceRef.current, source.id, source.name);
        pendingSceneSourceRef.current = null;
        setShowSourcePicker(false);
        return;
      }
      await captureSourceAndMaybeStart(source);
    },
    [captureSourceAndMaybeStart, updateSceneSource]
  );

  // ── Scene activation — instant source switch without picker ──────────────
  const handleActivateScene = useCallback(
    async (scene: Scene) => {
      if (!scene.sourceId || !scene.sourceAvailable) {
        toast({
          title: "Scene unavailable",
          description: `"${scene.name}" source is no longer available. Choose another source.`,
          variant: "destructive",
        });
        return;
      }

      activateScene(scene.id);

      if (isRecordingSession || isPausedSession) {
        beginSourceSwitch();
        const source: CaptureSource = {
          id: scene.sourceId,
          name: scene.sourceName ?? scene.name,
          type: scene.sourceType,
        };
        const success = await replaceScreenSource(source);
        if (success) {
          sourceManagerRef.current.setCurrentSource(source);
          showSourceOverlay(scene.name);
        } else {
          toast({
            title: "Scene switch failed",
            description: "Could not switch to the scene source. Recording continues.",
          });
        }
      }
    },
    [activateScene, beginSourceSwitch, isPausedSession, isRecordingSession, replaceScreenSource, showSourceOverlay, toast]
  );

  const handleFloatingToolbarCommand = useCallback(
    async (command: FloatingToolbarCommand) => {
      switch (command.type) {
        case "open-source-picker":
          pendingRecordRef.current = false;
          pendingToolbarStartRef.current = false;
          setShowSourcePicker(true);
          return;
        case "select-source": {
          const source = { id: command.sourceId, name: command.sourceName ?? "Selected source", type: "screen" as const };
          await captureSourceAndMaybeStart(source);
          return;
        }
        case "toggle-mic":
          setSelectedMic((current) => {
            if (current !== "none") {
              previousMicDeviceRef.current = current;
              return "none";
            }
            return previousMicDeviceRef.current || "default";
          });
          return;
        case "toggle-camera":
          void handleWebcamToggle(!isWebcamOn);
          return;
        case "start-recording":
          if (screenStream) {
            pendingToolbarStartRef.current = false;
            webcamLayoutRef.current = buildWebcamLayout();
            if (!isNative && screenStream) startCompositing();
            openPreFlight();
          } else {
            pendingToolbarStartRef.current = true;
          }
          return;
        case "pause-recording":
          if (recordingState === "recording") {
            void pauseRecording();
          }
          return;
        case "resume-recording":
          if (recordingState === "paused") {
            void resumeRecording();
          }
          return;
        case "stop-recording":
          pendingToolbarStartRef.current = false;
          pendingRecordRef.current = false;
          void stopRecording();
          nativeBridge.restoreMainWindow();
          return;
        case "open-settings":
        case "expand-app":
          onModeChange("studio");
          nativeBridge.restoreMainWindow();
          return;
        case "change-recording-source":
          if (recordingState === "recording" || recordingState === "paused") {
            beginSourceSwitch();
            setShowSourceChanger(true);
          }
          return;
        case "switch-scene": {
          const scene = useSceneStore.getState().getSceneById(command.sceneId);
          if (scene) {
            void handleActivateScene(scene);
          }
          return;
        }
        case "close-toolbar":
          return;
        default:
          return;
      }
    },
    [
      buildWebcamLayout,
      handleActivateScene,
      handleWebcamToggle,
      beginSourceSwitch,
      isNative,
      isWebcamOn,
      onModeChange,
      pauseRecording,
      recordingState,
      resumeRecording,
      screenStream,
      startCompositing,
      openPreFlight,
      stopRecording,
      captureSourceAndMaybeStart,
    ]
  );

  const loadFloatingCompletedRecording = useCallback((payload: FloatingRecordingCompletedPayload | null) => {
    if (!payload?.videoBuffer) return;
    setFloatingCompletedRecording((current) => {
      if (current?.payload.completedAt === payload.completedAt) return current;
      if (current) URL.revokeObjectURL(current.recordedVideoUrl);
      const recordedBlob = new Blob([payload.videoBuffer], { type: payload.mimeType || "video/webm" });
      return { payload, recordedBlob, recordedVideoUrl: URL.createObjectURL(recordedBlob) };
    });
  }, []);

  const logWindowStateBeforeEdit = useCallback(() => {
    if (!isElectron()) return;
    const bridge = (window as any).electronBridge;
    if (!bridge) return;
    console.log("[Transition] Saving recording — transitioning to editor");
  }, []);

  useEffect(() => {
    void nativeBridge.getPendingCompletedRecording().then(loadFloatingCompletedRecording);
    const handleCompleted = (payload: FloatingRecordingCompletedPayload) => { loadFloatingCompletedRecording(payload); };
    nativeBridge.onFloatingRecordingCompleted(handleCompleted);
    return () => { nativeBridge.offFloatingRecordingCompleted(handleCompleted); };
  }, [loadFloatingCompletedRecording]);

  useEffect(() => {
    return () => {
      setFloatingCompletedRecording((current) => {
        if (current) URL.revokeObjectURL(current.recordedVideoUrl);
        return null;
      });
    };
  }, []);

  const handleStopRecording = useCallback(() => {
    pendingToolbarStartRef.current = false;
    pendingRecordRef.current = false;
    void stopRecording();
  }, [stopRecording]);

  const handleMarkIssue = useCallback(() => { devManagerRef.current?.markIssue(); }, []);

  const handleChangeSource = useCallback(() => {
    // Freeze the canvas BEFORE the picker opens so the picker dialog never
    // appears in the recording. The render loop holds the last frame until
    // the swap completes (or the user cancels).
    beginSourceSwitch();
    setShowSourceChanger(true);
  }, [beginSourceSwitch]);

  const handleSourceChangeConfirm = useCallback(
    async (source: CaptureSource) => {
      setShowSourceChanger(false);
      const success = await replaceScreenSource(source);
      if (success) {
        sourceManagerRef.current.setCurrentSource(source);
        showSourceOverlay(source.name);
      } else {
        // replaceScreenSource already resumed the previous source on failure.
        toast({
          title: "Source switch failed",
          description: "Could not switch to the selected source. Recording continues on the current source.",
        });
      }
    },
    [replaceScreenSource, showSourceOverlay, toast]
  );

  // User dismissed the picker without a choice — resume the previous source.
  // The canvas unfreezes and the MediaRecorder keeps recording uninterrupted.
  const handleSourceChangeCancel = useCallback(() => {
    setShowSourceChanger(false);
    cancelSourceSwitch();
  }, [cancelSourceSwitch]);

  const handleSelectSceneSource = useCallback(
    (sceneId: string) => {
      pendingSceneSourceRef.current = sceneId;
      setShowSourcePicker(true);
    },
    []
  );

  useEffect(() => {
    if (mode !== "studio") return;
    nativeBridge.reportFloatingRecorderState({
      layoutMode: "floating",
      recordingPhase: recordingState,
      timer: formatTime(elapsedSeconds),
      elapsedSeconds,
      fileSizeBytes,
      hasSource: !!screenStream,
      isMicEnabled: selectedMic !== "none",
      isCameraEnabled: isWebcamOn,
      sourceLabel: regionBounds ? "Region capture" : `Screen ${selectedScreen}`,
      liveSampleCount,
    });
  }, [elapsedSeconds, fileSizeBytes, isWebcamOn, liveSampleCount, mode, recordingState, regionBounds, screenStream, selectedMic, selectedScreen]);

  useEffect(() => {
    if (mode !== "studio") return;
    const handleToolbarCommand = (command: FloatingToolbarCommand) => { void handleFloatingToolbarCommand(command); };
    nativeBridge.onFloatingToolbarCommand(handleToolbarCommand);
    return () => { nativeBridge.offFloatingToolbarCommand(handleToolbarCommand); };
  }, [handleFloatingToolbarCommand, mode]);

  const handleDiscard = useCallback(() => {
    setFloatingCompletedRecording((current) => {
      if (current) URL.revokeObjectURL(current.recordedVideoUrl);
      return null;
    });
    stopCompositing();
    stopScreenCapture();
    resetToIdle();
    setShowRegionSelector(false);
    pendingToolbarStartRef.current = false;
    pendingRecordRef.current = false;
    void cursorManagerRef.current.forceRestore();
  }, [stopCompositing, stopScreenCapture, resetToIdle]);

  const handleOpenFloatingCompletedEditor = useCallback(
    (pendingExportIntent = false) => {
      if (!floatingCompletedRecording) return;
      console.log("[Transition] Opening editor from floating recording");
      logWindowStateBeforeEdit();
      nativeBridge.restoreMainWindow();
      const session = createEditorSession({
        recordedVideoUrl: floatingCompletedRecording.recordedVideoUrl,
        recordedBlob: floatingCompletedRecording.recordedBlob,
        cameraVideoUrl: null,
        cameraBlob: null,
        cursorDataset: null,
        exportCursorDataset: null,
        zoomKeyframes: [],
        cameraKeyframes: [],
        isNative,
        captureMode,
        liveSampleCount: 0,
        cursorSourceMode,
        cursorPackId: selectedCursorPackId,
        cursorSettings,
        pendingExportIntent,
      });
      console.log("[Transition] Editor session created — navigating to editor");
      navigate(`/editor/${session.asset.id}`);
    },
    [captureMode, createEditorSession, floatingCompletedRecording, isNative, navigate]
  );

  const handleOpenEditor = useCallback(
    (pendingExportIntent = false) => {
      if (!recordedVideoUrl) return;
      const perfStart = performance.now();
      console.log("[Transition] Recording finished — opening editor");
      logWindowStateBeforeEdit();
      nativeBridge.restoreMainWindow();
      startEditing();
      console.log(`[Profiling] Start editing: ${(performance.now() - perfStart).toFixed(0)} ms`);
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
        isDeveloperMode,
        developerConfig: developerConfig ?? null,
        developerData: devData,
        recordingMode: isDeveloperMode ? "developer" : "standard",
      });
      console.log(`[Profiling] Open editor: ${(performance.now() - perfStart).toFixed(0)} ms`);
      console.log("[Transition] Navigating to editor page");
      navigate(`/editor/${session.asset.id}`);
    },
    [
      cameraBlob, cameraVideoUrl, captureMode, createEditorSession, cursorDataset,
      isNative, liveSampleCount, navigate, preprocessedDataset, recordedBlob,
      recordedVideoUrl, startEditing, zoomKeyframes, isDeveloperMode, developerConfig,
      sourceSegments,
    ],
  );

  // ── Region selection ─────────────────────────────────────────────────────────
  const handleSelectRegion = useCallback(() => { setShowRegionSelector(true); }, []);

  const handleRegionConfirmed = useCallback(
    async (bounds: RegionBounds) => {
      setShowRegionSelector(false);
      const stream = await requestRegionCapture(bounds);
      if (!stream) {
        toast({ title: "Screen selection cancelled", description: "Could not capture the selected region." });
      }
    },
    [requestRegionCapture, toast]
  );

  const handleRegionCancelled = useCallback(() => { setShowRegionSelector(false); }, []);

  // ── Helpers ──────────────────────────────────────────────────────────────────
  const formatTime = (secs: number) => {
    const h = Math.floor(secs / 3600).toString().padStart(2, "0");
    const m = Math.floor((secs % 3600) / 60).toString().padStart(2, "0");
    const s = (secs % 60).toString().padStart(2, "0");
    return `${h}:${m}:${s}`;
  };

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return "0 KB";
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  // Webcam cleanup on unmount
  useEffect(() => {
    return () => { webcamStreamRef.current?.getTracks().forEach((t) => t.stop()); };
  }, []);

  // ── Keyboard shortcuts ──────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ctrl+Shift+S: Change source
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "S") {
        e.preventDefault();
        if (isRecordingSession || isPausedSession) {
          setShowSourceChanger(true);
        }
        return;
      }

      // Ctrl+1..9: Switch to scene by index
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        const num = parseInt(e.key, 10);
        if (num >= 1 && num <= 9) {
          const sceneIndex = num - 1;
          if (sceneIndex < scenes.length) {
            e.preventDefault();
            const scene = scenes[sceneIndex];
            if (scene && (isRecordingSession || isPausedSession)) {
              void handleActivateScene(scene);
            }
          }
        }
      }

      // ?: Show keyboard shortcuts overlay
      if (e.key === "?" || (e.shiftKey && e.key === "/")) {
        e.preventDefault();
        setShowShortcuts(true);
        return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isRecordingSession, isPausedSession, scenes, handleActivateScene]);

  // ── Live Zoom: hotkeys + Ctrl+Scroll ─────────────────────────────────────
  const [showZoomHud, setShowZoomHud] = useState(false);
  const zoomHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastZoomPercentRef = useRef(100);
  const wheelTargetRef = useRef<HTMLElement | null>(null);

  const showZoomHudBriefly = useCallback(() => {
    setShowZoomHud(true);
    if (zoomHudTimerRef.current) clearTimeout(zoomHudTimerRef.current);
    zoomHudTimerRef.current = setTimeout(() => setShowZoomHud(false), 1000);
  }, []);

  // Monitor zoomPercent changes to show HUD
  useEffect(() => {
    if (zoomPercent !== lastZoomPercentRef.current) {
      lastZoomPercentRef.current = zoomPercent;
      showZoomHudBriefly();
    }
  }, [zoomPercent, showZoomHudBriefly]);

  // Ctrl+Plus / Ctrl+Minus / Ctrl+0 keydown handler
  useEffect(() => {
    const onZoomKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const zc = zoomController;
      if (!zc) return;

      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        zc.zoomStep(1);
        showZoomHudBriefly();
      } else if (e.key === "-") {
        e.preventDefault();
        zc.zoomStep(-1);
        showZoomHudBriefly();
      } else if (e.key === "0") {
        e.preventDefault();
        zc.reset();
        showZoomHudBriefly();
      }
    };
    window.addEventListener("keydown", onZoomKey);
    return () => window.removeEventListener("keydown", onZoomKey);
  }, [zoomController, showZoomHudBriefly]);

  // Ctrl+Scroll wheel zoom
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const zc = zoomController;
      if (!zc) return;

      // Convert DOM mouse position to canvas physical pixels.
      // The cursor is in CSS pixels; multiply by devicePixelRatio for physical
      // pixels matching the recording canvas coordinate space.
      const dpr = window.devicePixelRatio || 1;
      const canvasX = e.clientX * dpr;
      const canvasY = e.clientY * dpr;
      zc.handleWheel(canvasX, canvasY, e.deltaY);
      showZoomHudBriefly();
    };
    // passive: false so we can preventDefault (stop browser zoom)
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, [zoomController, showZoomHudBriefly]);

  // Draggable pan when zoomed in (mousedown + mousemove + mouseup)
  useEffect(() => {
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const onMouseDown = (e: MouseEvent) => {
      const zc = zoomController;
      if (!zc?.isZoomed) return;
      // Only initiate drag with left button, no modifier
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey) return;
      dragging = true;
      const dpr = window.devicePixelRatio || 1;
      lastX = e.clientX * dpr;
      lastY = e.clientY * dpr;
      e.preventDefault();
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!dragging) return;
      const zc = zoomController;
      if (!zc) return;
      const dpr = window.devicePixelRatio || 1;
      const cx = e.clientX * dpr;
      const cy = e.clientY * dpr;
      const dx = cx - lastX;
      const dy = cy - lastY;
      lastX = cx;
      lastY = cy;
      zc.panBy(dx, dy);
      showZoomHudBriefly();
    };
    const onMouseUp = () => {
      dragging = false;
    };

    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    };
  }, [zoomController, showZoomHudBriefly]);

  // ── Developer Recording Manager lifecycle ──────────────────────────────────
  useEffect(() => {
    if (!isDeveloperMode) return;
    if (recordingState === "recording") {
      if (devManagerRef.current) devManagerRef.current.reset();
      devManagerRef.current = new DeveloperRecordingManager();
      if (developerConfig) devManagerRef.current.configure(developerConfig);
      devManagerRef.current.startRecording();
    }
    if (recordingState === "processing" || recordingState === "preview") {
      devManagerRef.current?.stopRecording();
    }
    if (recordingState === "idle") {
      devManagerRef.current?.reset();
      devManagerRef.current = null;
    }
  }, [recordingState, isDeveloperMode, developerConfig]);

  // Stop live webcam preview when recording finishes
  useEffect(() => {
    if (recordingState !== "processing" && recordingState !== "preview" && recordingState !== "editing") return;
    segmentation.disable();
    webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
    webcamStreamRef.current = null;
    setWebcamStream(null);
    setIsWebcamOn(false);
  }, [recordingState, segmentation]);

  // ── Cursor theme restoration when recording stops ─────────────────────────
  useEffect(() => {
    if (recordingState === "processing" || recordingState === "preview" || recordingState === "editing") {
      void cursorManagerRef.current.restoreOriginalCursor();
    }
  }, [recordingState]);

  // Emergency restoration on unmount (app close, navigation away)
  useEffect(() => {
    return () => {
      void cursorManagerRef.current.forceRestore();
    };
  }, []);

  // Auto-navigate to editor when recording finishes — skip redundant preview screen
  const autoOpenedEditorRef = useRef(false);
  useEffect(() => {
    if (recordingState === "preview" && recordedVideoUrl && !autoOpenedEditorRef.current) {
      autoOpenedEditorRef.current = true;
      handleOpenEditor(false);
    }
    if (recordingState !== "preview") {
      autoOpenedEditorRef.current = false;
    }
  }, [recordingState, recordedVideoUrl, handleOpenEditor]);

  // Auto-update UI event wiring (Electron production builds only)
  useEffect(() => {
    const onAvailable = (payload: { version: string }) => {
      setUpdateVersion(payload.version);
      setUpdaterState("downloading");
      setUpdateProgressPercent(0);
      setHideUpdateCard(false);
    };
    const onProgress = (payload: { percent: number }) => {
      setUpdaterState("downloading");
      setUpdateProgressPercent(Number.isFinite(payload.percent) ? Math.max(0, Math.min(100, payload.percent)) : 0);
    };
    const onDownloaded = (payload: { version: string }) => {
      setUpdateVersion(payload.version);
      setUpdaterState("ready");
      setUpdateProgressPercent(100);
      setHideUpdateCard(false);
    };
    const onError = (payload: { message: string }) => {
      setUpdaterState("idle");
      if (updaterState !== "idle") {
        toast({ title: "Update check failed", description: payload.message });
      }
    };
    nativeBridge.onUpdateAvailable(onAvailable);
    nativeBridge.onUpdateProgress(onProgress);
    nativeBridge.onUpdateDownloaded(onDownloaded);
    nativeBridge.onUpdateError(onError);
    return () => {
      nativeBridge.offUpdateAvailable(onAvailable);
      nativeBridge.offUpdateProgress(onProgress);
      nativeBridge.offUpdateDownloaded(onDownloaded);
      nativeBridge.offUpdateError(onError);
    };
  }, [toast, updaterState]);

  const handleRestartToInstallUpdate = useCallback(async () => {
    const result = await nativeBridge.restartToInstallUpdate();
    if (!result.ok) {
      toast({ title: "Update install unavailable", description: result.reason ?? "Could not start update installation." });
    }
  }, [toast]);

  const handleHideUpdateCard = useCallback(() => { setHideUpdateCard(true); }, []);

  const handleMinimizeToFloating = useCallback(() => {
    onModeChange("floating");
    nativeBridge.minimizeToFloatingWindow();
  }, [onModeChange]);

  // Auto-minimize to the floating HUD after 3s of mouse inactivity while
  // recording in the studio window — keeps the full app out of the capture.
  useEffect(() => {
    if (mode !== "studio" || !isRecordingSession) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        handleMinimizeToFloating();
      }, 3000);
    };
    arm();
    window.addEventListener("mousemove", arm);
    window.addEventListener("keydown", arm);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("mousemove", arm);
      window.removeEventListener("keydown", arm);
    };
  }, [mode, isRecordingSession, handleMinimizeToFloating]);

  // ── Render ───────────────────────────────────────────────────────────────────
  return (
    <StudioUI
      onMinimizeToFloating={handleMinimizeToFloating}
      showMinimizeToFloating={recordingState !== "editing"}
      onStartRecording={handleRecord}
      onPauseRecording={() => void pauseRecording()}
      onResumeRecording={() => void resumeRecording()}
      onStopRecording={handleStopRecording}
      isRecording={isRecordingSession}
      isPaused={isPausedSession}
    >
      <div className="h-screen bg-background text-foreground flex flex-col relative overflow-hidden">
        {/* Ambient background */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none -z-10">
          <div className="absolute -top-40 -left-40 w-[700px] h-[700px] rounded-full blur-[140px]" style={{ background: "radial-gradient(circle, rgba(139,92,246,0.12) 0%, transparent 70%)" }} />
          <div className="absolute -bottom-40 -right-40 w-[600px] h-[600px] rounded-full blur-[140px]" style={{ background: "radial-gradient(circle, rgba(59,130,246,0.09) 0%, transparent 70%)" }} />
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[900px] h-[500px] rounded-full blur-[180px]" style={{ background: "radial-gradient(ellipse, rgba(109,40,217,0.06) 0%, transparent 70%)" }} />
          <div
            className="absolute inset-0 opacity-[0.015]"
            style={{
              backgroundImage: "linear-gradient(rgba(255,255,255,0.7) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.7) 1px, transparent 1px)",
              backgroundSize: "48px 48px",
            }}
          />
        </div>

        <div className="flex-1 w-full max-w-full mx-auto flex flex-col overflow-y-auto">
          <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-3 space-y-3 flex-1">
            {/* Header */}
            <RecordingHeader
              isNative={isNative}
              isDeveloperMode={isDeveloperMode}
              recorderUiState={recorderUiState}
              liveSampleCount={liveSampleCount}
              isLiveSession={isLiveSession}
            />

            <AnimatePresence mode="wait">
              {/* ── Processing ──────────────────────────────────────────────── */}
              {recordingState === "processing" ? (
                <motion.div
                  key="processing"
                  initial={{ opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -24 }}
                  className="flex min-h-[60vh] items-center justify-center"
                >
                  <div className="flex flex-col items-center gap-4 rounded-3xl border border-border/8 bg-secondary px-8 py-10 text-center backdrop-blur-xl">
                    <Loading01Icon className="h-7 w-7 animate-spin text-foreground/70" />
                    <div>
                      <p className="text-sm font-semibold uppercase tracking-[0.28em] text-foreground/45">Processing</p>
                      <p className="mt-2 text-lg font-medium text-foreground">Finalizing your recording</p>
                      <p className="mt-2 max-w-md text-sm text-foreground/55">
                        Saving the capture, generating telemetry, and preparing the preview screen.
                      </p>
                    </div>
                  </div>
                </motion.div>
              ) : floatingCompletedRecording ? (
                <motion.div
                  key="floating-post-recording"
                  initial={{ opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -24 }}
                  className="fixed inset-0 z-40 bg-background overflow-y-auto"
                >
                  <RecordingPreviewScreen
                    recordedVideoUrl={floatingCompletedRecording.recordedVideoUrl}
                    duration={formatTime(floatingCompletedRecording.payload.durationSeconds)}
                    fileSize={formatFileSize(floatingCompletedRecording.payload.fileSizeBytes)}
                    sourceLabel={floatingCompletedRecording.payload.sourceLabel ?? "Screen"}
                    audioLabel={floatingCompletedRecording.payload.audioLabel ?? "Microphone"}
                    resolutionLabel={floatingCompletedRecording.payload.resolutionLabel ?? "1920 x 1080 @ 30 fps"}
                    onReRecord={handleDiscard}
                    onEdit={() => void handleOpenFloatingCompletedEditor(false)}
                    onExport={() => void handleOpenFloatingCompletedEditor(true)}
                    onShare={() => void handleOpenFloatingCompletedEditor(true)}
                  />
                </motion.div>
              ) : recordingState === "preview" ? (
                <motion.div
                  key="post-recording"
                  initial={{ opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -24 }}
                  className="fixed inset-0 z-40 bg-background overflow-y-auto"
                >
                  <RecordingPreviewScreen
                    recordedVideoUrl={recordedVideoUrl}
                    duration={formatTime(elapsedSeconds)}
                    fileSize={formatFileSize(fileSizeBytes)}
                    sourceLabel={regionBounds ? "Region capture" : `Screen ${selectedScreen}`}
                    audioLabel={selectedMic === "none" ? "No audio" : selectedMic}
                    resolutionLabel={`${resolution === "4K" ? "3840 × 2160" : "1920 × 1080"} @ ${safeFrameRate} fps`}
                    onReRecord={handleDiscard}
                    onEdit={() => void handleOpenEditor(false)}
                    onExport={() => void handleOpenEditor(true)}
                    onShare={() => void handleOpenEditor(true)}
                  />
                </motion.div>
              ) : (
                /* ── Main recorder UI ─────────────────────────────────────── */
                <motion.div
                  key="recorder-ui"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className={cn(
                    "grid gap-3 transition-[grid-template-columns] duration-300",
                    isLiveSession
                      ? "xl:grid-cols-[260px_minmax(0,1fr)]"
                      : "xl:grid-cols-[320px_minmax(0,1fr)]"
                  )}
                >
                  {isLiveSession ? (
                    <>
                      {/* Left Panel — Session Info */}
                      <motion.div
                        initial={{ opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ duration: 0.24 }}
                        className="space-y-2"
                      >
                        <RecordingStatusCard
                          recorderUiState={recorderUiState}
                          timer={formatTime(elapsedSeconds)}
                          liveSampleCount={liveSampleCount}
                          isNative={isNative}
                          fileSizeLabel={formatFileSize(fileSizeBytes)}
                          estimateLabel={estimatedTotalBytes > 0 ? formatFileSize(estimatedTotalBytes) : undefined}
                          diskLow={diskLow}
                          autoStopWarning={autoStopWarning}
                          autoStopReason={autoStopReason}
                          recorderStalled={recorderStalled}
                        />

                        <RecordingMetadataCard
                          selectedScreen={selectedScreen}
                          selectedMic={selectedMic}
                          isWebcamOn={isWebcamOn}
                          webcamPosition={webcamPosition}
                          resolution={resolution}
                          safeFrameRate={safeFrameRate}
                          isNative={isNative}
                          regionBounds={regionBounds}
                        />

                        <Button
                          variant="outline"
                          onClick={handleMinimizeToFloating}
                          className="w-full h-8 rounded-xl text-[11px]"
                        >
                          Minimize to Floating
                        </Button>
                      </motion.div>

                      {/* Right Panel — Preview */}
                      <div className="flex flex-col min-w-0 gap-2 max-w-[960px] w-full mx-auto">
                        <AnimatePresence initial={false}>
                          {isLiveSession && (
                            <motion.div
                              key="session-bar-preview"
                              initial={{ opacity: 0, y: -6 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -6 }}
                              transition={{ duration: 0.2 }}
                            >
                              <RecordingSessionBar
                                state={recorderUiState}
                                timer={formatTime(elapsedSeconds)}
                                onPause={() => void pauseRecording()}
                                onResume={() => void resumeRecording()}
                                onStop={handleStopRecording}
                                liveSampleCount={liveSampleCount}
                                isNative={isNative}
                                isDeveloperMode={isDeveloperMode}
                                onMarkIssue={handleMarkIssue}
                                onChangeSource={handleChangeSource}
                                currentSourceName={currentSourceName}
                                onActivateScene={handleActivateScene}
                              />
                            </motion.div>
                          )}
                        </AnimatePresence>
                        <AnimatePresence mode="wait">
                          {isCountdown ? (
                            <motion.div
                              key="countdown"
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              className="aspect-video w-full rounded-lg border border-border bg-card shadow-[var(--shadow-lg)] flex items-center justify-center overflow-hidden relative"
                            >
                              <div className="absolute inset-0 bg-gradient-to-b from-secondary via-background to-secondary" />
                              <AnimatePresence mode="wait">
                                <motion.div
                                  key={countdown}
                                  initial={{ scale: 2, opacity: 0 }}
                                  animate={{ scale: 1, opacity: 1 }}
                                  exit={{ scale: 0.5, opacity: 0 }}
                                  transition={{ type: "spring", stiffness: 300, damping: 20 }}
                                  className="relative z-10 flex flex-col items-center gap-4"
                                >
                                  <div className="flex flex-col items-center gap-6">
                                    <div className="flex h-24 w-24 items-center justify-center rounded-full bg-primary/10 border border-primary/20">
                                      <span
                                        className="text-[72px] font-black text-primary leading-none tabular-nums"
                                      >
                                        {countdown}
                                      </span>
                                    </div>
                                    <span className="text-sm font-semibold text-muted-foreground tracking-[0.3em] uppercase">
                                      Get ready...
                                    </span>
                                  </div>
                                </motion.div>
                              </AnimatePresence>
                            </motion.div>
                          ) : (
                            <motion.div
                              key="preview"
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              className="relative"
                            >
                              <div className="relative">
                                <PreviewWindow
                                  isWebcamOn={isWebcamOn}
                                  webcamPosition={webcamPosition}
                                  screenStream={recordingStream ?? screenStream}
                                  webcamStream={segmentation.processedStream ?? webcamStream}
                                  isRecording={isRecordingSession}
                                  isPaused={isPausedSession}
                                  timer={formatTime(elapsedSeconds)}
                                  sessionState={recorderUiState}
                                  liveSampleCount={liveSampleCount}
                                />
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </>
                  ) : (
                    <>
                      {/* Left Panel — Setup workspace (compact sidebar) */}
                      <div className="space-y-3">
                        <RecordingSetupPanel
                          selectedScreen={selectedScreen}
                          onScreenChange={setSelectedScreen}
                          selectedMic={selectedMic}
                          onMicChange={setSelectedMic}
                          isWebcamOn={isWebcamOn}
                          onWebcamToggle={handleWebcamToggle}
                          audioLevel={audioLevel}
                          onSelectScreen={() => setShowSourcePicker(true)}
                          onSelectRegion={handleSelectRegion}
                          screenStream={screenStream}
                          regionBounds={regionBounds}
                          backgroundBlur={backgroundBlur}
                          onBlurToggle={handleBlurToggle}
                          isBlurReady={segmentation.isReady}
                          webcamStream={segmentation.processedStream ?? webcamStream}
                          disabled={isLiveSession}
                          onRecord={handleRecord}
                          onMinimizeToFloating={handleMinimizeToFloating}
                          onOpenSettings={() => setShowSettingsModal(true)}
                          onActivateScene={handleActivateScene}
                          onSelectSceneSource={handleSelectSceneSource}
                          isRecording={isRecordingSession || isPausedSession}
                        />
                      </div>

                      {/* Right Panel — Configuration Workspace */}
                      <div className="flex flex-col min-w-0">
                        <RecordingWorkspace
                          resolution={resolution}
                          onResolutionChange={(v) => setResolution(v as "1080p" | "4K")}
                          frameRate={frameRate}
                          onFrameRateChange={setFrameRate}
                          webcamPosition={webcamPosition}
                          onWebcamPositionChange={setWebcamPosition}
                          backgroundBlur={backgroundBlur}
                          onBlurToggle={handleBlurToggle}
                          isNative={isNative}
                          features={features}
                          liveSampleCount={liveSampleCount}
                          captureMode={captureMode}
                          disabled={isLiveSession}
                          screenStream={screenStream}
                          webcamStream={segmentation.processedStream ?? webcamStream}
                          isWebcamOn={isWebcamOn}
                          isRecording={isRecordingSession}
                          isPaused={isPausedSession}
                          timer={formatTime(elapsedSeconds)}
                          sessionState={recorderUiState}
                          cursorSourceMode={cursorSourceMode}
                          onCursorSourceModeChange={handleSourceModeChange}
                          selectedCursorPackId={selectedCursorPackId}
                          onSelectCursorPack={handleSelectCursorPack}
                          cursorPreset={cursorPreset}
                          onCursorPresetChange={handlePresetChange}
                          themeScale={themeCursorScale}
                          onThemeScaleChange={setThemeCursorScale}
                          smoothCursorEnabled={smoothCursorEnabled}
                          onSmoothCursorChange={setSmoothCursorEnabled}
                          smoothingStrength={smoothingStrength}
                          onSmoothingStrengthChange={setSmoothingStrength}
                        />
                      </div>
                    </>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Status Bar */}
        <StatusBar
          isNative={isNative}
          resolution={resolution}
          safeFrameRate={safeFrameRate}
          features={features}
          recordingState={recordingState}
        />
      </div>

      {/* Region Selection Overlay */}
      {showRegionSelector && (
        <RegionSelectorOverlay
          onConfirm={handleRegionConfirmed}
          onCancel={handleRegionCancelled}
        />
      )}

      {/* Source Picker Modal */}
      <SourcePickerModal
        open={showSourcePicker}
        onConfirm={handleSourcePickerConfirm}
        onClose={() => {
          setShowSourcePicker(false);
          pendingRecordRef.current = false;
        }}
      />

      {/* Source Change Modal (during recording) */}
      <SourceChangeModal
        open={showSourceChanger}
        currentSourceName={currentSourceName}
        onConfirm={handleSourceChangeConfirm}
        onClose={handleSourceChangeCancel}
      />

      {/* Source Change Overlay */}
      <RecordingSourceOverlay
        visible={sourceChangeOverlay.visible}
        sourceName={sourceChangeOverlay.name}
      />

      {/* "Switching Source..." overlay — shown while the canvas is frozen
          and the user is picking a new source. The recording itself is
          frozen on the last frame, so only the in-app UI shows this banner. */}
      {isSwitchingSource && (
        <div className="fixed inset-0 z-[9998] flex items-center justify-center pointer-events-none">
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-primary/30 bg-background/80 px-6 py-4 backdrop-blur-md shadow-2xl">
            <div className="h-5 w-5 rounded-full border-2 border-primary/40 border-t-primary animate-spin" />
            <p className="text-sm font-semibold text-foreground">Switching Source…</p>
            <p className="text-xs text-muted-foreground">Recording continues — canvas frozen</p>
          </div>
        </div>
      )}

      {/* Advanced Settings Modal */}
      <AdvancedSettingsModal
        open={showSettingsModal}
        onOpenChange={setShowSettingsModal}
        resolution={resolution}
        onResolutionChange={(v) => setResolution(v as "1080p" | "4K")}
        frameRate={frameRate}
        onFrameRateChange={setFrameRate}
        webcamPosition={webcamPosition}
        onWebcamPositionChange={setWebcamPosition}
        backgroundBlur={backgroundBlur}
        onBlurToggle={handleBlurToggle}
        isNative={isNative}
        features={features}
        liveSampleCount={liveSampleCount}
        captureMode={captureMode}
        disabled={isLiveSession}
      />

      {/* Update Notification Card */}
      {updaterState !== "idle" && !hideUpdateCard && (
        <UpdateNotificationCard
          updaterState={updaterState}
          updateProgressPercent={updateProgressPercent}
          updateVersion={updateVersion}
          onHide={handleHideUpdateCard}
          onInstall={handleRestartToInstallUpdate}
        />
      )}

      {/* Live Zoom HUD — floating percentage indicator */}
      {showZoomHud && zoomPercent !== 100 && (
        <div className="fixed top-4 right-4 z-[9999] pointer-events-none">
          <div
            className="rounded-full bg-black/70 px-4 py-1.5 text-sm font-semibold text-white shadow-lg backdrop-blur-sm transition-opacity duration-300"
            style={{ opacity: showZoomHud ? 1 : 0 }}
          >
            {zoomPercent}%
          </div>
        </div>
      )}

      <PreFlightChecklist
        open={showPreFlight}
        sourceStream={screenStream}
        micEnabled={selectedMic !== "none"}
        audioLevel={audioLevel}
        cameraEnabled={isWebcamOn}
        cameraStream={webcamStream}
        diskFreeBytes={diskFreeBytes}
        estimatedBytes={estimatedTotalBytes}
        onCancel={() => setShowPreFlight(false)}
        onConfirm={proceedToCountdown}
      />

      <KeyboardShortcutsOverlay
        open={showShortcuts}
        onClose={() => setShowShortcuts(false)}
        context="recording"
      />
    </StudioUI>
  );
};

export default ScreenRecorder;
