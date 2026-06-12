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
import RecordingSessionBar, { type RecorderUiState } from "./recorder/RecordingSessionBar";
import RecordingHeader from "./recorder/RecordingHeader";
import RecordingSetupPanel from "./recorder/RecordingSetupPanel";
import RecordingStatusCard from "./recorder/RecordingStatusCard";
import RecordingMetadataCard from "./recorder/RecordingMetadataCard";
import UpdateNotificationCard from "./recorder/UpdateNotificationCard";
import AdvancedSettingsModal from "./recorder/AdvancedSettingsModal";
import StatusBar from "./recorder/StatusBar";
import StudioUI from "./StudioUI";
import { Button } from "@/components/ui/button";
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

  // ── Cursor Theme state ──────────────────────────────────────────────────────
  const [cursorSourceMode, setCursorSourceMode] = useState<CursorSourceMode>("system");
  const [selectedCursorPackId, setSelectedCursorPackId] = useState<string | null>(null);
  const [cursorPreset, setCursorPreset] = useState<CursorPreset>("normal");
  const [themeCursorScale, setThemeCursorScale] = useState<CursorSizePreset>(1.0);
  const cursorManagerRef = useRef(getCursorManager());

  // Derive cursor settings from the active preset
  const cursorSettings = React.useMemo(
    () => getPresetSettings(cursorPreset),
    [cursorPreset]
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
  } = recorder;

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

  // ── Webcam ───────────────────────────────────────────────────────────────────
  const handleWebcamToggle = useCallback(async (checked: boolean) => {
    if (checked) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        webcamStreamRef.current = stream;
        setWebcamStream(stream);
        setIsWebcamOn(true);
        if (backgroundBlur) {
          segmentation.enable(stream);
        }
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

  useEffect(() => {
    if (selectedMic !== "none") {
      previousMicDeviceRef.current = selectedMic;
    }
  }, [selectedMic]);

  const captureSourceAndMaybeStart = useCallback(
    async (source: CaptureSource) => {
      setSelectedScreen(source.id);
      setShowSourcePicker(false);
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
        startCountdown();
      }
    },
    [requestScreenCapture, toast, buildWebcamLayout, isNative, startCompositing, startCountdown]
  );

  const handleRecord = useCallback(async () => {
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
          // Recording must not start if theme application fails
          return;
        }
      }

      startCountdown();
      return;
    }
    pendingRecordRef.current = true;
    setShowSourcePicker(true);
  }, [screenStream, startCountdown, isNative, startCompositing, buildWebcamLayout, cursorSourceMode, selectedCursorPackId, toast]);

  const handleSourcePickerConfirm = useCallback(
    async (source: CaptureSource) => {
      await captureSourceAndMaybeStart(source);
    },
    [captureSourceAndMaybeStart]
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
            startCountdown();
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
        case "close-toolbar":
          return;
        default:
          return;
      }
    },
    [
      buildWebcamLayout,
      handleWebcamToggle,
      isNative,
      isWebcamOn,
      onModeChange,
      pauseRecording,
      recordingState,
      resumeRecording,
      screenStream,
      startCompositing,
      startCountdown,
      stopRecording,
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
    async (pendingExportIntent = false) => {
      if (!floatingCompletedRecording) return;
      const session = await createEditorSession({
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
      navigate(`/editor/${session.asset.id}`);
    },
    [captureMode, createEditorSession, floatingCompletedRecording, isNative, navigate]
  );

  const handleOpenEditor = useCallback(
    async (pendingExportIntent = false) => {
      if (!recordedVideoUrl) return;
      startEditing();
      const devData = devManagerRef.current?.getSessionData() ?? null;
      const session = await createEditorSession({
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
        isDeveloperMode,
        developerConfig: developerConfig ?? null,
        developerData: devData,
        recordingMode: isDeveloperMode ? "developer" : "standard",
      });
      navigate(`/editor/${session.asset.id}`);
    },
    [
      cameraBlob, cameraVideoUrl, captureMode, createEditorSession, cursorDataset,
      isNative, liveSampleCount, navigate, preprocessedDataset, recordedBlob,
      recordedVideoUrl, startEditing, zoomKeyframes, isDeveloperMode, developerConfig,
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
                            >
                              <PreviewWindow
                                isWebcamOn={isWebcamOn}
                                webcamPosition={webcamPosition}
                                screenStream={screenStream}
                                webcamStream={segmentation.processedStream ?? webcamStream}
                                isRecording={isRecordingSession}
                                isPaused={isPausedSession}
                                timer={formatTime(elapsedSeconds)}
                                sessionState={recorderUiState}
                                liveSampleCount={liveSampleCount}
                              />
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
    </StudioUI>
  );
};

export default ScreenRecorder;
