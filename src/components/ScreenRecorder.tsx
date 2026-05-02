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
import RecorderControls from "./recorder/RecorderControls";
import SourceSelector from "./recorder/SourceSelector";
import QuickSettings from "./recorder/QuickSettings";
import PreviewWindow from "./recorder/PreviewWindow";
import PostRecordingActions from "./recorder/PostRecordingActions";
import Editor from "./recorder/Editor";
import ExportModal from "./recorder/ExportModal";
import RegionSelectorOverlay, { type RegionBounds } from "./recorder/RegionSelectorOverlay";
import SourcePickerModal from "./recorder/SourcePickerModal";
import FloatingBar from "./FloatingBar";
import StudioUI from "./StudioUI";
import { Button } from "@/components/ui/button";
import { ChevronDown, ChevronUp, Sparkles } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useToast } from "@/components/ui/use-toast";
import { useHybridRecorder } from "@/hooks/useHybridRecorder";
import { useCanvasCursorRecorder } from "@/hooks/useCanvasCursorRecorder";
import { useWebcamSegmentation } from "@/hooks/useWebcamSegmentation";
import { nativeBridge } from "@/lib/nativeBridge";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import type { CameraKeyframe } from "@/lib/cameraKeyframes";
import { DEFAULT_CAMERA_KEYFRAME } from "@/lib/cameraKeyframes";
import type { EditorSceneConfig } from "@/lib/editorScene";
import type { TimelineState } from "@/lib/timelineState";
import type { AppMode } from "@/state/appMode";

type UpdaterState = "idle" | "downloading" | "ready";
type SyncedRecorderState = "idle" | "recording" | "paused";
type ExportStatePayload = {
  zoomKeyframes?: ZoomKeyframe[];
  cameraKeyframes?: CameraKeyframe[];
  timelineState?: TimelineState | null;
  scene?: EditorSceneConfig | null;
  cameraShape?: "circle" | "rounded";
};

type RecorderSyncSnapshot = {
  owner: "floating" | "studio" | null;
  state: SyncedRecorderState;
  elapsedSeconds: number;
  timestamp: number;
};

const RECORDER_SYNC_KEY = "recorderSyncSnapshot";
const RECORDER_SYNC_CHANNEL = "recorder-sync";

type ScreenRecorderProps = {
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
};

function parseSyncedRecorderState(recordingState: string): SyncedRecorderState {
  if (recordingState === "recording") return "recording";
  if (recordingState === "paused") return "paused";
  return "idle";
}

const ScreenRecorder = ({ mode, onModeChange }: ScreenRecorderProps) => {
  const { toast } = useToast();
  const windowMode = nativeBridge.getWindowMode();
  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  const [isFloating, setIsFloating] = useState(mode === "floating");
  const [syncedRecorderSnapshot, setSyncedRecorderSnapshot] = useState<RecorderSyncSnapshot | null>(() => {
    if (typeof window === "undefined") return null;
    const raw = localStorage.getItem(RECORDER_SYNC_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as RecorderSyncSnapshot;
    } catch {
      return null;
    }
  });

  // ── UI settings (do not affect recording pipeline) ────────────────────────
  const [selectedScreen, setSelectedScreen] = useState("screen-1");
  const [isWebcamOn, setIsWebcamOn] = useState(false);
  const [selectedMic, setSelectedMic] = useState("default");
  const [resolution, setResolution] = useState<"1080p" | "4K">("1080p");
  const [frameRate, setFrameRate] = useState("60");
  const [webcamPosition, setWebcamPosition] = useState<"corner" | "side" | "pip">("corner");
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);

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
  const [editorZoomKeyframes, setEditorZoomKeyframes] = useState<ZoomKeyframe[]>([]);
  const [editorCameraKeyframes, setEditorCameraKeyframes] = useState<CameraKeyframe[]>([]);
  const [editorTimelineState, setEditorTimelineState] = useState<TimelineState | null>(null);
  const [editorScene, setEditorScene] = useState<EditorSceneConfig | null>(null);
  const [editorCameraShape, setEditorCameraShape] = useState<"circle" | "rounded">("circle");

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
    frameRate: parseInt(frameRate, 10),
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
    screenTrack,
    audioLevel,
    liveSampleCount,
    startCountdown,
    stopRecording,
    pauseRecording,
    resumeRecording,
    startEditing,
    resetToIdle,
    regenerateKeyframes,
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
    frameRate: parseInt(frameRate, 10),
    showCursor: true,
    cursorSize: 28,
  });

  const isActive = recordingState === "recording" || recordingState === "paused";
  const localSyncedRecorderState = parseSyncedRecorderState(recordingState);
  const remoteActive =
    !!syncedRecorderSnapshot &&
    syncedRecorderSnapshot.owner !== windowMode &&
    syncedRecorderSnapshot.state !== "idle";
  const effectiveFloatingState = remoteActive
    ? syncedRecorderSnapshot.state
    : localSyncedRecorderState;
  const effectiveFloatingElapsedSeconds = remoteActive
    ? syncedRecorderSnapshot.elapsedSeconds
    : elapsedSeconds;

  useEffect(() => {
    setIsFloating(mode === "floating");
  }, [mode]);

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

  const handleRecord = useCallback(async () => {
    console.log("[ScreenRecorder] Record button clicked");
    // If screen already captured, start right away
    if (screenStream) {
      webcamLayoutRef.current = buildWebcamLayout();
      if (!isNative && screenStream) startCompositing();
      startCountdown();
      return;
    }
    // Otherwise open the source picker — set flag so we start after pick
    pendingRecordRef.current = true;
    setShowSourcePicker(true);
  }, [screenStream, startCountdown, isNative, startCompositing, buildWebcamLayout]);

  /**
   * Called when the user confirms a source in the SourcePickerModal.
   * Acquires the stream for that source, then starts the countdown if
   * we were initiated from the Record button.
   */
  const handleSourcePickerConfirm = useCallback(
    async (source: import("@/lib/nativeBridge").CaptureSource) => {
      setShowSourcePicker(false);
      const stream = await requestScreenCapture(source.id);
      if (!stream) {
        toast({
          title: "Screen selection failed",
          description: "Could not capture the selected source.",
        });
        pendingRecordRef.current = false;
        return;
      }
      if (pendingRecordRef.current) {
        pendingRecordRef.current = false;
        webcamLayoutRef.current = buildWebcamLayout();
        if (!isNative && stream) startCompositing();
        startCountdown();
      }
    },
    [requestScreenCapture, toast, buildWebcamLayout, isNative, startCompositing, startCountdown]
  );

  const handleStop = useCallback(() => {
    console.log("[ScreenRecorder] Stop button clicked");
    stopRecording();
  }, [stopRecording]);
  const handlePause = useCallback(() => pauseRecording(), [pauseRecording]);
  const handleResume = useCallback(() => resumeRecording(), [resumeRecording]);

  const handleDiscard = useCallback(() => {
    stopCompositing();
    stopScreenCapture();
    resetToIdle();
    setShowRegionSelector(false);
  }, [stopCompositing, stopScreenCapture, resetToIdle]);

  const openExportModal = useCallback((payload?: ExportStatePayload) => {
    if (payload && "zoomKeyframes" in payload && payload.zoomKeyframes !== undefined) {
      setEditorZoomKeyframes(payload.zoomKeyframes);
    }
    if (payload && "cameraKeyframes" in payload && payload.cameraKeyframes !== undefined) {
      setEditorCameraKeyframes(payload.cameraKeyframes);
    }
    if (payload && "timelineState" in payload) {
      setEditorTimelineState(payload.timelineState ?? null);
    }
    if (payload && "scene" in payload) {
      setEditorScene(payload.scene ?? null);
    }
    if (payload && "cameraShape" in payload && payload.cameraShape) {
      setEditorCameraShape(payload.cameraShape);
    }
    setExportModalOpen(true);
  }, []);

  useEffect(() => {
    setEditorTimelineState(null);
    setEditorScene(null);
    setEditorCameraShape("circle");
  }, [recordedVideoUrl]);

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

  // Regenerate zoom keyframes — gated by capabilities.supportsSmartZoom.
  // Only called in native Electron mode; browser fallback shows a locked notice.
  const handleRegenerateKeyframes = useCallback(() => {
    if (!capabilities.supportsSmartZoom) return;
    regenerateKeyframes();
  }, [capabilities.supportsSmartZoom, regenerateKeyframes]);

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

  useEffect(() => {
    setEditorZoomKeyframes(zoomKeyframes);
  }, [zoomKeyframes, recordedVideoUrl]);

  useEffect(() => {
    if (!cameraVideoUrl) {
      setEditorCameraKeyframes([]);
      return;
    }
    setEditorCameraKeyframes([{ ...DEFAULT_CAMERA_KEYFRAME, time: 0 }]);
  }, [cameraVideoUrl, recordedVideoUrl]);

  // Stop live webcam preview as soon as recording finishes.
  useEffect(() => {
    if (recordingState !== "finished" && recordingState !== "editing") return;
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

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;

    const channel = new BroadcastChannel(RECORDER_SYNC_CHANNEL);
    syncChannelRef.current = channel;

    channel.onmessage = (event: MessageEvent) => {
      const message = event.data as
        | { type: "snapshot"; payload: RecorderSyncSnapshot }
        | { type: "command"; target: "floating" | "studio" | null; action: "pause-resume" | "stop" };

      if (message.type === "snapshot") {
        setSyncedRecorderSnapshot(message.payload);
        localStorage.setItem(RECORDER_SYNC_KEY, JSON.stringify(message.payload));
        return;
      }

      if (message.type === "command" && message.target === windowMode) {
        if (message.action === "pause-resume") {
          if (recordingState === "recording") {
            pauseRecording();
          } else if (recordingState === "paused") {
            resumeRecording();
          }
        }

        if (message.action === "stop") {
          if (recordingState === "recording" || recordingState === "paused" || recordingState === "countdown") {
            stopRecording();
          }
        }
      }
    };

    return () => {
      channel.close();
      syncChannelRef.current = null;
    };
  }, [windowMode, recordingState, pauseRecording, resumeRecording, stopRecording]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== RECORDER_SYNC_KEY || !event.newValue) return;
      try {
        setSyncedRecorderSnapshot(JSON.parse(event.newValue) as RecorderSyncSnapshot);
      } catch {
        // Ignore malformed sync payloads.
      }
    };

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  useEffect(() => {
    if (!windowMode) return;
    const remoteOwnerIsActive =
      !!syncedRecorderSnapshot &&
      syncedRecorderSnapshot.owner !== windowMode &&
      syncedRecorderSnapshot.state !== "idle";
    const localOwnsActiveSession =
      syncedRecorderSnapshot?.owner === windowMode || localSyncedRecorderState !== "idle";

    if (remoteOwnerIsActive && !localOwnsActiveSession) {
      return;
    }

    const snapshot: RecorderSyncSnapshot = {
      owner: windowMode,
      state: localSyncedRecorderState,
      elapsedSeconds,
      timestamp: Date.now(),
    };

    localStorage.setItem(RECORDER_SYNC_KEY, JSON.stringify(snapshot));
    setSyncedRecorderSnapshot(snapshot);
    syncChannelRef.current?.postMessage({ type: "snapshot", payload: snapshot });
  }, [windowMode, localSyncedRecorderState, elapsedSeconds, syncedRecorderSnapshot]);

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

  const handleToggleFloating = useCallback((nextFloating: boolean) => {
    setIsFloating(nextFloating);
    onModeChange(nextFloating ? "floating" : "studio");
  }, [onModeChange]);

  const handleMinimizeToFloating = useCallback(() => {
    handleToggleFloating(true);
    nativeBridge.minimizeToFloatingWindow();
  }, [handleToggleFloating]);

  const handleOpenMainWindow = useCallback(() => {
    handleToggleFloating(false);
    nativeBridge.openStudioWindow();
  }, [handleToggleFloating]);

  const handleFloatingRecord = useCallback(() => {
    if (remoteActive) {
      handleOpenMainWindow();
      return;
    }
    if (recordingState === "recording" || recordingState === "paused" || recordingState === "countdown") return;
    void handleRecord();
  }, [remoteActive, handleOpenMainWindow, recordingState, handleRecord]);

  const handleFloatingPauseResume = useCallback(() => {
    if (remoteActive && syncedRecorderSnapshot?.owner) {
      syncChannelRef.current?.postMessage({
        type: "command",
        target: syncedRecorderSnapshot.owner,
        action: "pause-resume",
      });
      return;
    }
    if (recordingState === "recording") {
      pauseRecording();
      return;
    }
    if (recordingState === "paused") {
      resumeRecording();
    }
  }, [remoteActive, syncedRecorderSnapshot, recordingState, pauseRecording, resumeRecording]);

  const handleFloatingStop = useCallback(() => {
    if (remoteActive && syncedRecorderSnapshot?.owner) {
      syncChannelRef.current?.postMessage({
        type: "command",
        target: syncedRecorderSnapshot.owner,
        action: "stop",
      });
      return;
    }
    if (recordingState === "recording" || recordingState === "paused" || recordingState === "countdown") {
      stopRecording();
    }
  }, [remoteActive, syncedRecorderSnapshot, recordingState, stopRecording]);

  // ── Render ─────────────────────────────────────────────────────────────────

  if (isFloating) {
    return (
      <>
        {!showSourcePicker && (
          <FloatingBar
            timer={formatTime(effectiveFloatingElapsedSeconds)}
            isRecording={effectiveFloatingState === "recording" || effectiveFloatingState === "paused"}
            isPaused={effectiveFloatingState === "paused"}
            onRecord={handleFloatingRecord}
            onPause={handleFloatingPauseResume}
            onStop={handleFloatingStop}
            onExpand={handleOpenMainWindow}
            onMinimizeWindow={() => nativeBridge.minimizeWindow()}
            onCloseWindow={() => nativeBridge.closeWindow()}
          />
        )}

        <SourcePickerModal
          open={showSourcePicker}
          onConfirm={handleSourcePickerConfirm}
          onClose={() => {
            setShowSourcePicker(false);
            pendingRecordRef.current = false;
          }}
        />

        {showRegionSelector && (
          <RegionSelectorOverlay
            onConfirm={handleRegionConfirmed}
            onCancel={handleRegionCancelled}
          />
        )}
      </>
    );
  }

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

      <div className="w-full max-w-7xl px-6 py-8 space-y-6 z-10">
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
                {isNative ? "Native Windows · Smart Zoom" : "Browser mode · Preview only"}
              </p>
            </div>
          </div>
          {isActive && (
            <motion.div
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-red-500/10 border border-red-500/20 text-red-400 text-sm font-medium"
            >
              <span
                className={`h-2 w-2 rounded-full bg-red-500 ${
                  recordingState === "recording" ? "animate-pulse" : ""
                }`}
              />
              {recordingState === "paused" ? "Paused" : "Recording"}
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
          {recordingState === "editing" ? (
            <motion.div
              key="editor"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 bg-background"
            >
              <Editor
                onBack={() => {
                  // Return to post-recording actions — use resetToIdle only after discard
                  // Here we just go back to "finished" state via startEditing toggle
                  resetToIdle();
                  // Re-enter finished state so user can go back to editing
                  // This is a UX simplification — in production you'd track prev state
                }}
                onExport={openExportModal}
                recordedVideoUrl={recordedVideoUrl}
                recordedBlob={recordedBlob}
                cameraVideoUrl={cameraVideoUrl}
                screenTrack={screenTrack}
                cursorDataset={cursorDataset}
                zoomKeyframes={editorZoomKeyframes}
                isNative={isNative}
                captureMode={captureMode}
                liveSampleCount={liveSampleCount}
                onRegenerateKeyframes={handleRegenerateKeyframes}
                initialCameraKeyframes={editorCameraKeyframes}
                onZoomKeyframesChange={setEditorZoomKeyframes}
                onCameraKeyframesChange={setEditorCameraKeyframes}
              />
            </motion.div>
          ) : recordingState === "finished" ? (
            /* ── Post-recording ───────────────────────────────────────────── */
            <motion.div
              key="post-recording"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -24 }}
              className="fixed inset-0 z-40 bg-background overflow-y-auto"
            >
              <PostRecordingActions
                duration={formatTime(elapsedSeconds)}
                fileSize={formatFileSize(fileSizeBytes)}
                onEdit={startEditing}
                onExport={() => openExportModal()}
                onDiscard={handleDiscard}
                onBack={resetToIdle}
                recordedVideoUrl={recordedVideoUrl}
              />
            </motion.div>
          ) : (
            /* ── Main recorder UI ─────────────────────────────────────────── */
            <motion.div
              key="recorder-ui"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex gap-6"
              style={{ display: "grid", gridTemplateColumns: "320px 1fr", gap: "24px" }}
            >
              {/* Left Panel — fixed 320px */}
              <div className="space-y-4" style={{ width: "320px", minWidth: "320px" }}>
                <RecorderControls
                  isRecording={isActive}
                  isPaused={recordingState === "paused"}
                  timer={formatTime(elapsedSeconds)}
                  fileSize={formatFileSize(fileSizeBytes)}
                  onRecord={handleRecord}
                  onPause={handlePause}
                  onResume={handleResume}
                  onStop={handleStop}
                />

                <AnimatePresence>
                  {recordingState === "idle" && (
                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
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
                      />

                      <QuickSettings
                        resolution={resolution}
                        onResolutionChange={(v) => setResolution(v as "1080p" | "4K")}
                        frameRate={frameRate}
                        onFrameRateChange={setFrameRate}
                        webcamPosition={webcamPosition}
                        onWebcamPositionChange={setWebcamPosition}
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
                                isNative
                                  ? "Native Windows (Electron)"
                                  : "Browser Fallback",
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
                              [
                                "Bitrate",
                                resolution === "4K" ? "16 Mbps" : "8 Mbps",
                              ],
                              ["Audio Sample Rate", "48 kHz"],
                            ].map(([label, value]) => (
                              <div
                                key={label}
                                className="flex items-center justify-between text-xs"
                              >
                                <span className="text-muted-foreground">{label}</span>
                                <span className="text-foreground/80 font-medium">
                                  {value}
                                </span>
                              </div>
                            ))}
                          </div>
                        </CollapsibleContent>
                      </Collapsible>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Right Panel: Preview */}
              <div className="flex flex-col min-w-0">
                <AnimatePresence mode="wait">
                  {recordingState === "countdown" ? (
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
                            Get ready…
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
                        isRecording={recordingState === "recording"}
                        isPaused={recordingState === "paused"}
                        timer={formatTime(elapsedSeconds)}
                        screenStream={screenStream}
                        webcamStream={segmentation.processedStream ?? webcamStream}
                      />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Export Modal */}
      <ExportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        recordedBlob={recordedBlob}
        recordedVideoUrl={recordedVideoUrl}
        cameraVideoUrl={cameraVideoUrl}
        cameraBlob={cameraBlob}
        duration={formatTime(elapsedSeconds)}
        cursorDataset={preprocessedDataset ?? null}
        zoomKeyframes={editorZoomKeyframes}
        cameraKeyframes={editorCameraKeyframes}
        hasCamera={!!cameraVideoUrl}
        timelineState={editorTimelineState}
        scene={editorScene}
        cameraShape={editorCameraShape}
      />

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
