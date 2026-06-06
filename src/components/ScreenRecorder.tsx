/**
 * ScreenRecorder — Main orchestrator component
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Architecture Rule: Electron Records / Tempo Lab Edits
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  This component is a THIN SHELL. All recording logic lives in useHybridRecorder:
 *
 *    Electron (native_windows mode):
 *      • desktopCapturer → video via MediaRecorder → video.webm
 *      • screen.getCursorScreenPoint() at 120Hz → cursor.json
 *      • Approach+stop heuristic → click event detection
 *      • Post-stop: preprocessCursorDataset → generateZoomKeyframes
 *      • Smart Zoom ENABLED (capabilities.supportsSmartZoom === true)
 *
 *    Browser (browser_fallback mode):
 *      • getDisplayMedia → video
 *      • DOM mousemove + rAF heartbeat → partial telemetry
 *      • Smart Zoom DISABLED — DOM events insufficient for reliable zoom
 *      • No cursor replacement, no zoom keyframes
 *
 *  Feature gating: ALWAYS read from getCaptureCapabilities(). Never call
 *  isElectron() directly in UI or pipeline code.
 */

import React, { useState, useRef, useCallback, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router-dom";
import SourceSelector from "./recorder/SourceSelector";
import QuickSettings from "./recorder/QuickSettings";
import RecordingPreviewScreen from "./recorder/RecordingPreviewScreen";
import PreviewWindow from "./recorder/PreviewWindow";
import RegionSelectorOverlay, { type RegionBounds } from "./recorder/RegionSelectorOverlay";
import SourcePickerModal from "./recorder/SourcePickerModal";
import RecordingSessionBar, { type RecorderUiState } from "./recorder/RecordingSessionBar";
import StudioUI from "./StudioUI";
import { Button } from "@/components/ui/button";
import { ChevronDown, ChevronUp, Sparkles, Circle, Lock, Loader2, Bug } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useToast } from "@/components/ui/use-toast";
import { useHybridRecorder } from "@/hooks/useHybridRecorder";
import { useCanvasCursorRecorder } from "@/hooks/useCanvasCursorRecorder";
import { useWebcamSegmentation } from "@/hooks/useWebcamSegmentation";
import { nativeBridge, type CaptureSource, type FloatingRecordingCompletedPayload, type FloatingToolbarCommand } from "@/lib/nativeBridge";
import { DEFAULT_CAMERA_KEYFRAME } from "@/lib/cameraKeyframes";
import { DEFAULT_FRAME_RATE, normalizeFrameRate } from "@/lib/frameRate";
import { cn } from "@/lib/utils";
import type { AppMode } from "@/state/appMode";
import { useEditorSessionStore } from "@/state/editorSession";
import { DeveloperRecordingManager } from "@/developer/DeveloperRecordingManager";
import type { DeveloperRecordingConfig } from "@/developer/types";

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

  // ── UI settings (do not affect recording pipeline) ────────────────────────
  const [selectedScreen, setSelectedScreen] = useState("screen-1");
  const [isWebcamOn, setIsWebcamOn] = useState(false);
  const [selectedMic, setSelectedMic] = useState("default");
  const [resolution, setResolution] = useState<"1080p" | "4K">("1080p");
  const [frameRate, setFrameRate] = useState(String(DEFAULT_FRAME_RATE));
  const [webcamPosition, setWebcamPosition] = useState<"corner" | "side" | "pip">("corner");
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);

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
  /**
   * Ref that stores the webcam overlay layout in canvas-pixel coordinates.
   * Updated by the Editor when the user drags / resizes the webcam bubble.
   * Read by useHybridRecorder each frame to position the baked-in overlay.
   */
  const webcamLayoutRef = useRef<import("@/hooks/useCanvasCompositor").WebcamLayout | null>(null);

  // ── Hybrid Recorder — single source of truth for ALL recording state ───────
  //
  // useHybridRecorder owns:
  //   recordingState, countdown, cursor dataset, zoom keyframes,
  //   screen stream, elapsed time, file size, capabilities
  //
  // It automatically routes to the native (Electron) or browser path based
  // on getCaptureCapabilities() — never check isElectron() here.
  const recorder = useHybridRecorder({
    frameRate: safeFrameRate,
    resolution,
    micDeviceId: selectedMic === "none" ? undefined : selectedMic,
    suppressSystemCursor: true,
    // Use AI-segmented (background blurred) stream when available, otherwise raw webcam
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

  // ── Canvas cursor compositor ─────────────────────────────────────────────
  // In browser mode, we composite the screen stream onto a canvas and draw
  // a custom cursor over it — so the system cursor is NEVER baked in.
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
  const primaryStateLabel =
    recorderUiState === "paused"
      ? "Paused"
      : recorderUiState === "preparing"
        ? "Preparing..."
        : recorderUiState === "stopping"
          ? "Stopping..."
          : recorderUiState === "recording"
            ? "Recording..."
            : "Start Recording";

  // ── Webcam ─────────────────────────────────────────────────────────────────

  const handleWebcamToggle = useCallback(async (checked: boolean) => {
    if (checked) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        webcamStreamRef.current = stream;
        setWebcamStream(stream);
        setIsWebcamOn(true);
        // If background blur was already toggled on, start segmentation immediately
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

  /** Toggle background blur on/off. If webcam is already on, starts/stops segmentation immediately. */
  const handleBlurToggle = useCallback((enabled: boolean) => {
    setBackgroundBlur(enabled);
    if (enabled && webcamStream) {
      segmentation.enable(webcamStream);
    } else {
      segmentation.disable();
    }
  }, [webcamStream, segmentation]);

  // ── Recording controls ─────────────────────────────────────────────────────

  /**
   * Convert webcam position preset → canvas pixel layout (1280×720 canvas).
   * Called right before recording starts so the compositor has valid coordinates.
   */
  const buildWebcamLayout = useCallback((): import("@/hooks/useCanvasCompositor").WebcamLayout | null => {
    if (!isWebcamOn || !webcamStream) return null;
    // Canvas is always composited at 1280×720 internally
    const cw = 1280;
    const ch = 720;
    const pad = 16;
    const size = 180; // webcam bubble diameter
    const h = Math.round(size * 0.75); // ellipse height (4:3 ish)
    switch (webcamPosition) {
      case "corner":
        return { x: cw - size - pad, y: ch - h - pad, width: size, height: h, shape: "ellipse" };
      case "pip":
        return { x: pad, y: ch - h - pad, width: size, height: h, shape: "ellipse" };
      case "side":
        // Side-by-side: webcam takes right quarter strip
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
      startCountdown();
      return;
    }
    pendingRecordRef.current = true;
    setShowSourcePicker(true);
  }, [screenStream, startCountdown, isNative, startCompositing, buildWebcamLayout]);

  /**
   * Called when the user confirms a source in the SourcePickerModal.
   * Acquires the stream for that source and starts recording if requested.
   */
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
      if (current?.payload.completedAt === payload.completedAt) {
        return current;
      }

      if (current) {
        URL.revokeObjectURL(current.recordedVideoUrl);
      }

      const recordedBlob = new Blob([payload.videoBuffer], {
        type: payload.mimeType || "video/webm",
      });
      return {
        payload,
        recordedBlob,
        recordedVideoUrl: URL.createObjectURL(recordedBlob),
      };
    });
  }, []);

  useEffect(() => {
    void nativeBridge.getPendingCompletedRecording().then(loadFloatingCompletedRecording);

    const handleCompleted = (payload: FloatingRecordingCompletedPayload) => {
      loadFloatingCompletedRecording(payload);
    };

    nativeBridge.onFloatingRecordingCompleted(handleCompleted);
    return () => {
      nativeBridge.offFloatingRecordingCompleted(handleCompleted);
    };
  }, [loadFloatingCompletedRecording]);

  useEffect(() => {
    return () => {
      setFloatingCompletedRecording((current) => {
        if (current) {
          URL.revokeObjectURL(current.recordedVideoUrl);
        }
        return null;
      });
    };
  }, []);

  const handleStopRecording = useCallback(() => {
    pendingToolbarStartRef.current = false;
    pendingRecordRef.current = false;
    void stopRecording();
  }, [stopRecording]);

  const handleMarkIssue = useCallback(() => {
    devManagerRef.current?.markIssue();
  }, []);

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
    const handleToolbarCommand = (command: FloatingToolbarCommand) => {
      void handleFloatingToolbarCommand(command);
    };

    nativeBridge.onFloatingToolbarCommand(handleToolbarCommand);
    return () => {
      nativeBridge.offFloatingToolbarCommand(handleToolbarCommand);
    };
  }, [handleFloatingToolbarCommand, mode]);

  const handleDiscard = useCallback(() => {
    setFloatingCompletedRecording((current) => {
      if (current) {
        URL.revokeObjectURL(current.recordedVideoUrl);
      }
      return null;
    });
    stopCompositing();
    stopScreenCapture();
    resetToIdle();
    setShowRegionSelector(false);
    pendingToolbarStartRef.current = false;
    pendingRecordRef.current = false;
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
        pendingExportIntent,
        isDeveloperMode,
        developerConfig: developerConfig ?? null,
        developerData: devData,
      });

      navigate(`/editor/${session.asset.id}`);
    },
    [
      cameraBlob,
      cameraVideoUrl,
      captureMode,
      createEditorSession,
      cursorDataset,
      isNative,
      liveSampleCount,
      navigate,
      preprocessedDataset,
      recordedBlob,
      recordedVideoUrl,
      startEditing,
      zoomKeyframes,
      isDeveloperMode,
      developerConfig,
    ],
  );

  // ── Region selection ───────────────────────────────────────────────────────

  /**
   * Called from SourceSelector when the user clicks "Select Region".
   * Shows the overlay — the overlay calls back with bounds when confirmed.
   */
  const handleSelectRegion = useCallback(() => {
    setShowRegionSelector(true);
  }, []);

  const handleRegionConfirmed = useCallback(
    async (bounds: RegionBounds) => {
      setShowRegionSelector(false);
      const stream = await requestRegionCapture(bounds);
      if (!stream) {
        toast({
          title: "Screen selection cancelled",
          description: "Could not capture the selected region.",
        });
      }
    },
    [requestRegionCapture, toast]
  );

  const handleRegionCancelled = useCallback(() => {
    setShowRegionSelector(false);
  }, []);

  // ── Helpers ────────────────────────────────────────────────────────────────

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

  // ── Developer Recording Manager lifecycle ────────────────────────────────
  useEffect(() => {
    if (!isDeveloperMode) return;

    if (recordingState === "recording") {
      if (devManagerRef.current) {
        devManagerRef.current.reset();
      }
      devManagerRef.current = new DeveloperRecordingManager();
      if (developerConfig) {
        devManagerRef.current.configure(developerConfig);
      }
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

  // Stop live webcam preview as soon as recording finishes.
  useEffect(() => {
    if (recordingState !== "processing" && recordingState !== "preview" && recordingState !== "editing") return;
    segmentation.disable();
    webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
    webcamStreamRef.current = null;
    setWebcamStream(null);
    setIsWebcamOn(false);
  }, [recordingState, segmentation]);

  // Auto-update UI event wiring (Electron production builds only).
  useEffect(() => {
    const onAvailable = (payload: { version: string }) => {
      setUpdateVersion(payload.version);
      setUpdaterState("downloading");
      setUpdateProgressPercent(0);
      setHideUpdateCard(false);
    };
    const onProgress = (payload: { percent: number }) => {
      setUpdaterState("downloading");
      setUpdateProgressPercent(
        Number.isFinite(payload.percent) ? Math.max(0, Math.min(100, payload.percent)) : 0
      );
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
        toast({
          title: "Update check failed",
          description: payload.message,
        });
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
      toast({
        title: "Update install unavailable",
        description: result.reason ?? "Could not start update installation.",
      });
    }
  }, [toast]);

  const handleHideUpdateCard = useCallback(() => {
    setHideUpdateCard(true);
  }, []);

  const handleMinimizeToFloating = useCallback(() => {
    onModeChange("floating");
    nativeBridge.minimizeToFloatingWindow();
  }, [onModeChange]);

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <StudioUI
      onMinimizeToFloating={handleMinimizeToFloating}
      showMinimizeToFloating={recordingState !== "editing"}
    >
    <div className="h-screen bg-background text-foreground flex flex-col items-center relative overflow-y-auto">
      {/* Ambient background */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none -z-10">
        <div className="absolute -top-40 -left-40 w-[700px] h-[700px] rounded-full blur-[140px]" style={{ background: "radial-gradient(circle, rgba(139,92,246,0.12) 0%, transparent 70%)" }} />
        <div className="absolute -bottom-40 -right-40 w-[600px] h-[600px] rounded-full blur-[140px]" style={{ background: "radial-gradient(circle, rgba(59,130,246,0.09) 0%, transparent 70%)" }} />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[900px] h-[500px] rounded-full blur-[180px]" style={{ background: "radial-gradient(ellipse, rgba(109,40,217,0.06) 0%, transparent 70%)" }} />
        <div
          className="absolute inset-0 opacity-[0.015]"
          style={{
            backgroundImage:
              "linear-gradient(rgba(255,255,255,0.7) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.7) 1px, transparent 1px)",
            backgroundSize: "48px 48px",
          }}
        />
      </div>

      <div className="w-full z-10 max-w-7xl px-6 py-8 space-y-6">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: -16 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center justify-between"
        >
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-purple-500 to-blue-600 flex items-center justify-center shadow-lg shadow-purple-500/20">
              <Sparkles className="h-4 w-4 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">ScreenRec</h1>
              <p className="text-xs text-muted-foreground">
                {isDeveloperMode
                  ? "Developer Recording Mode"
                  : isNative
                    ? "Native Windows · Smart Zoom"
                    : "Browser mode · Preview only"}
              </p>
            </div>
          </div>
          {isDeveloperMode && !isLiveSession && (
            <div className="flex items-center gap-1.5 rounded-full border border-purple-400/20 bg-purple-500/10 px-3 py-1 text-xs text-purple-300">
              <Bug className="h-3 w-3" />
              Developer Mode
            </div>
          )}
          {isLiveSession && (
            <motion.div
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              className={cn(
                "flex items-center gap-2 px-3 py-1.5 rounded-full border text-sm font-medium",
                recorderUiState === "paused"
                  ? "bg-amber-500/10 border-amber-500/20 text-amber-200"
                  : recorderUiState === "preparing"
                    ? "bg-sky-500/10 border-sky-500/20 text-sky-200"
                    : "bg-red-500/10 border-red-500/20 text-red-400"
              )}
            >
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  recorderUiState === "recording" && "bg-red-500 animate-pulse",
                  recorderUiState === "paused" && "bg-amber-400",
                  recorderUiState === "preparing" && "bg-sky-400",
                  recorderUiState === "stopping" && "bg-white/60"
                )}
              />
              {recorderUiState === "paused"
                ? "Paused"
                : recorderUiState === "preparing"
                  ? "Preparing"
                  : recorderUiState === "stopping"
                    ? "Stopping"
                    : "Recording"}
              {isNative && liveSampleCount > 0 && (
                <span className="text-xs text-red-400/60 ml-1">
                  · {liveSampleCount.toLocaleString()} pts
                </span>
              )}
            </motion.div>
          )}
        </motion.div>

        <AnimatePresence mode="wait">
          {/* ── Editor ──────────────────────────────────────────────────────── */}
          {recordingState === "processing" ? (
            <motion.div
              key="processing"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -24 }}
              className="flex min-h-[72vh] items-center justify-center"
            >
              <div className="flex flex-col items-center gap-4 rounded-3xl border border-white/8 bg-white/[0.04] px-8 py-10 text-center backdrop-blur-xl">
                <Loader2 className="h-7 w-7 animate-spin text-white/70" />
                <div>
                  <p className="text-sm font-semibold uppercase tracking-[0.28em] text-white/45">Processing</p>
                  <p className="mt-2 text-lg font-medium text-white">Finalizing your recording</p>
                  <p className="mt-2 max-w-md text-sm text-white/55">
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
            /* ── Post-recording ───────────────────────────────────────────── */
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
            /* ── Main recorder UI ─────────────────────────────────────────── */
            <motion.div
              key="recorder-ui"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className={cn(
                "grid gap-6 transition-[grid-template-columns,opacity,transform] duration-300",
                isLiveSession
                  ? "xl:grid-cols-[minmax(260px,320px)_minmax(0,1fr)]"
                  : "xl:grid-cols-[320px_minmax(0,1fr)]"
              )}
            >
              {isLiveSession ? (
                <>
                  <motion.div
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.24 }}
                    className="space-y-4"
                  >
                    <div
                      className={cn(
                        "rounded-3xl border border-red-500/18 bg-card/60 p-4 shadow-[0_18px_48px_rgba(0,0,0,0.25)] backdrop-blur-md",
                        recorderUiState === "paused" && "border-amber-500/20",
                        recorderUiState === "preparing" && "border-sky-500/20",
                        recorderUiState === "stopping" && "border-white/10"
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-white/55">
                            Recording session
                          </p>
                          <p className="mt-1 text-lg font-semibold text-white">
                            {recorderUiState === "paused"
                              ? "Paused"
                              : recorderUiState === "preparing"
                                ? "Preparing"
                                : recorderUiState === "stopping"
                                  ? "Stopping"
                                  : "Recording"}
                          </p>
                          <p className="mt-1 text-sm text-white/55">
                            The setup panel is locked while the session is active.
                          </p>
                        </div>
                        <div
                          className={cn(
                            "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold",
                            recorderUiState === "paused"
                              ? "border-amber-500/20 bg-amber-500/10 text-amber-100"
                              : recorderUiState === "preparing"
                                ? "border-sky-500/20 bg-sky-500/10 text-sky-100"
                                : "border-red-500/20 bg-red-500/10 text-red-200"
                          )}
                        >
                          <Circle
                            className={cn(
                              "h-2.5 w-2.5 fill-current",
                              recorderUiState === "recording" && "animate-pulse"
                            )}
                          />
                          {recorderUiState === "paused"
                            ? "Paused"
                            : recorderUiState === "preparing"
                              ? "Preparing"
                              : recorderUiState === "stopping"
                                ? "Stopping"
                                : "REC"}
                        </div>
                      </div>

                      <div className="mt-4 grid gap-3 sm:grid-cols-2">
                        <div className="rounded-2xl border border-white/8 bg-white/[0.03] p-3">
                          <p className="text-[11px] uppercase tracking-[0.24em] text-white/45">Timer</p>
                          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-white">
                            {formatTime(elapsedSeconds)}
                          </p>
                        </div>
                        <div className="rounded-2xl border border-white/8 bg-white/[0.03] p-3">
                          <p className="text-[11px] uppercase tracking-[0.24em] text-white/45">Controls</p>
                          <p className="mt-1 text-sm text-white/70">
                            Pause, resume, or stop from the session bar above the preview.
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-3xl border border-white/8 bg-white/[0.03] p-4 backdrop-blur-sm">
                      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.22em] text-white/45">
                        <Lock className="h-3.5 w-3.5" />
                        Locked setup
                      </div>
                      <div className="mt-4 grid gap-3 sm:grid-cols-2">
                        {[
                          ["Source", regionBounds ? "Region capture" : `Screen ${selectedScreen}`],
                          ["Microphone", selectedMic === "none" ? "No audio" : selectedMic],
                          ["Camera", isWebcamOn ? `On · ${webcamPosition}` : "Off"],
                          ["Resolution", resolution],
                          ["Frame rate", `${safeFrameRate} fps`],
                          ["Mode", isNative ? "Native Windows" : "Browser fallback"],
                        ].map(([label, value]) => (
                          <div key={label} className="rounded-2xl border border-white/6 bg-black/10 px-3 py-2.5">
                            <p className="text-[10px] uppercase tracking-[0.24em] text-white/35">{label}</p>
                            <p className="mt-1 truncate text-sm font-medium text-white/80">{value}</p>
                          </div>
                        ))}
                      </div>
                      <div className="mt-4 rounded-2xl border border-white/8 bg-black/15 px-3 py-2 text-xs text-white/55">
                        Source switching, microphone setup, and layout controls are disabled during recording.
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        className={cn(
                          "flex-1",
                          recorderUiState === "paused"
                            ? "bg-amber-500 text-black hover:bg-amber-400"
                            : recorderUiState === "preparing"
                              ? "bg-sky-500 text-white hover:bg-sky-400"
                              : "bg-red-500 text-white hover:bg-red-600"
                        )}
                        disabled
                      >
                        {primaryStateLabel}
                      </Button>
                      <Button variant="outline" onClick={handleMinimizeToFloating}>
                        Minimize to Floating
                      </Button>
                    </div>
                  </motion.div>

                  <div className="flex flex-col min-w-0 gap-3">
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
                          className="aspect-video w-full rounded-3xl border border-white/5 bg-black/90 flex items-center justify-center overflow-hidden relative"
                        >
                          <img
                            src="https://images.unsplash.com/photo-1486312338219-ce68d2c6f44d?w=1200&q=80"
                            alt=""
                            className="absolute inset-0 h-full w-full object-cover opacity-20 blur-sm scale-105"
                          />
                          <div className="absolute inset-0 bg-black/60" />
                          <AnimatePresence mode="wait">
                            <motion.div
                              key={countdown}
                              initial={{ scale: 2, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              exit={{ scale: 0.5, opacity: 0 }}
                              transition={{ type: "spring", stiffness: 300, damping: 20 }}
                              className="relative z-10 flex flex-col items-center gap-3"
                            >
                              <span
                                className="text-[120px] font-black text-white leading-none tabular-nums"
                                style={{ textShadow: "0 0 80px rgba(168,85,247,0.9)" }}
                              >
                                {countdown}
                              </span>
                              <span className="text-white/50 text-sm font-medium tracking-[0.3em] uppercase">
                                Get ready...
                              </span>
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
                  {/* Left Panel — setup workspace */}
                  <div className="space-y-4">
                    <div className="rounded-2xl border border-white/8 bg-white/[0.03] p-4 text-sm text-white/70">
                      Minimize to Floating opens the standalone recording HUD.
                    </div>

                    <div className="flex items-center gap-2">
                      <Button onClick={handleRecord} className="flex-1">
                        Start Recording
                      </Button>
                      <Button variant="outline" onClick={handleMinimizeToFloating}>
                        Minimize to Floating
                      </Button>
                    </div>

                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.2 }}
                      className="space-y-4"
                    >
                      <SourceSelector
                        selectedScreen={selectedScreen}
                        onScreenChange={setSelectedScreen}
                        isWebcamOn={isWebcamOn}
                        onWebcamToggle={handleWebcamToggle}
                        selectedMic={selectedMic}
                        onMicChange={setSelectedMic}
                        audioLevel={audioLevel}
                        webcamStream={segmentation.processedStream ?? webcamStream}
                        onSelectScreen={() => setShowSourcePicker(true)}
                        onSelectRegion={handleSelectRegion}
                        screenStream={screenStream}
                        regionBounds={regionBounds}
                        backgroundBlur={backgroundBlur}
                        onBlurToggle={handleBlurToggle}
                        isBlurReady={segmentation.isReady}
                        disabled={isLiveSession}
                      />

                      <QuickSettings
                        resolution={resolution}
                        onResolutionChange={(v) => setResolution(v as "1080p" | "4K")}
                        frameRate={frameRate}
                        onFrameRateChange={setFrameRate}
                        webcamPosition={webcamPosition}
                        onWebcamPositionChange={setWebcamPosition}
                        disabled={isLiveSession}
                      />

                      <Collapsible
                        open={isAdvancedOpen}
                        onOpenChange={setIsAdvancedOpen}
                        className="w-full"
                      >
                        <CollapsibleTrigger asChild>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="w-full flex justify-between text-muted-foreground hover:text-foreground hover:bg-white/5"
                          >
                            <span className="text-xs uppercase tracking-wider font-medium">
                              Advanced Settings
                            </span>
                            {isAdvancedOpen ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                          <div className="mt-2 p-4 rounded-xl border border-border/50 bg-card/30 space-y-2.5">
                            {[
                              [
                                "Capture Mode",
                                isNative ? "Native Windows (Electron)" : "Browser Fallback",
                              ],
                              [
                                "Smart Zoom",
                                features.smartZoom
                                  ? "Enabled (native telemetry)"
                                  : "Disabled — requires Electron + native telemetry",
                              ],
                              [
                                "Cursor Telemetry",
                                features.cursorTelemetry
                                  ? `${liveSampleCount.toLocaleString()} samples @ 120Hz`
                                  : "DOM events only",
                              ],
                              ["Output Format", "WebM (VP9)"],
                              ["Bitrate", resolution === "4K" ? "16 Mbps" : "8 Mbps"],
                              ["Audio Sample Rate", "48 kHz"],
                            ].map(([label, value]) => (
                              <div key={label} className="flex items-center justify-between text-xs">
                                <span className="text-muted-foreground">{label}</span>
                                <span className="text-foreground/80 font-medium">{value}</span>
                              </div>
                            ))}
                          </div>
                        </CollapsibleContent>
                      </Collapsible>
                    </motion.div>
                  </div>

                  {/* Right Panel: Preview */}
                  <div className="flex flex-col min-w-0">
                    <div className="relative">
                      <AnimatePresence initial={false}>
                        {isLiveSession && (
                          <motion.div
                            key="session-bar-preview"
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -6 }}
                            transition={{ duration: 0.2 }}
                            className="mb-3"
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
                            className="aspect-video w-full bg-black/90 rounded-2xl flex items-center justify-center overflow-hidden relative border border-white/5"
                          >
                            <img
                              src="https://images.unsplash.com/photo-1486312338219-ce68d2c6f44d?w=1200&q=80"
                              alt=""
                              className="absolute inset-0 w-full h-full object-cover opacity-20 blur-sm scale-105"
                            />
                            <div className="absolute inset-0 bg-black/60" />
                            <AnimatePresence mode="wait">
                              <motion.div
                                key={countdown}
                                initial={{ scale: 2, opacity: 0 }}
                                animate={{ scale: 1, opacity: 1 }}
                                exit={{ scale: 0.5, opacity: 0 }}
                                transition={{ type: "spring", stiffness: 300, damping: 20 }}
                                className="relative z-10 flex flex-col items-center gap-3"
                              >
                                <span
                                  className="text-[120px] font-black text-white leading-none tabular-nums"
                                  style={{ textShadow: "0 0 80px rgba(168,85,247,0.9)" }}
                                >
                                  {countdown}
                                </span>
                                <span className="text-white/50 text-sm font-medium tracking-[0.3em] uppercase">
                                  Get ready...
                                </span>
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
                  </div>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Region Selection Overlay — portal over entire screen */}
      {showRegionSelector && (
        <RegionSelectorOverlay
          onConfirm={handleRegionConfirmed}
          onCancel={handleRegionCancelled}
        />
      )}

      {/* Source Picker Modal — Tab / Window / Screen chooser */}
      <SourcePickerModal
        open={showSourcePicker}
        onConfirm={handleSourcePickerConfirm}
        onClose={() => {
          setShowSourcePicker(false);
          pendingRecordRef.current = false;
        }}
      />

      {updaterState !== "idle" && !hideUpdateCard && (
        <div className="fixed bottom-6 right-6 z-[80] w-full max-w-sm p-4">
          <div className="rounded-2xl border border-white/10 bg-zinc-900/95 text-white p-5 shadow-2xl backdrop-blur-xl">
            {updaterState === "downloading" ? (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold">Update downloading in background</h2>
                    <p className="mt-1 text-sm text-zinc-300">
                      {updateVersion ? `Version ${updateVersion}` : "Preparing update"}{" "}
                      {`(${Math.round(updateProgressPercent)}%)`}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2 text-zinc-300 hover:text-white hover:bg-white/10"
                    onClick={handleHideUpdateCard}
                  >
                    Hide
                  </Button>
                </div>
                <div className="mt-4 h-2 w-full rounded-full bg-zinc-700 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-300"
                    style={{ width: `${Math.max(4, Math.round(updateProgressPercent))}%` }}
                  />
                </div>
                <p className="mt-3 text-xs text-zinc-400">
                  You can keep working. The update will install automatically the next time the app closes.
                </p>
              </>
            ) : (
              <>
                <h2 className="text-base font-semibold">Update ready to install</h2>
                <p className="mt-2 text-sm text-zinc-300">
                  {updateVersion ? `Version ${updateVersion} is ready.` : "A new update is ready."} Restart now,
                  or keep working and let it install when you quit.
                </p>
                <div className="mt-5 flex justify-end gap-2">
                  <Button variant="outline" onClick={handleHideUpdateCard}>
                    Later
                  </Button>
                  <Button onClick={handleRestartToInstallUpdate}>Restart &amp; Install</Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
    </StudioUI>
  );
};

export default ScreenRecorder;
