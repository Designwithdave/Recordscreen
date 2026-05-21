import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import FloatingBar from "./FloatingBar";
import SourcePickerModal from "./recorder/SourcePickerModal";
import { nativeBridge, type CaptureSource, type FloatingRecorderState } from "@/lib/nativeBridge";
import { useHybridRecorder } from "@/hooks/useHybridRecorder";

type RecordingMode = "idle" | "ready" | "recording" | "paused" | "stopped";

type RecorderState = {
  selectedSource: CaptureSource | null;
  isRecording: boolean;
  isPaused: boolean;
  micEnabled: boolean;
  cameraEnabled: boolean;
  recordingDuration: number;
  recordingMode: RecordingMode;
  timer: string;
  fileSizeBytes: number;
  liveSampleCount: number;
};

const SELECTED_SOURCE_STORAGE_KEY = "floating-recorder:selected-source";

const DEFAULT_STATE: RecorderState = {
  selectedSource: null,
  isRecording: false,
  isPaused: false,
  micEnabled: true,
  cameraEnabled: false,
  recordingDuration: 0,
  recordingMode: "idle",
  timer: "00:00:00",
  fileSizeBytes: 0,
  liveSampleCount: 0,
};

function formatDuration(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

function getStoredSource(): CaptureSource | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(SELECTED_SOURCE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CaptureSource;
    if (!parsed || typeof parsed.id !== "string" || typeof parsed.name !== "string") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function storeSource(source: CaptureSource | null): void {
  if (typeof window === "undefined") return;

  try {
    if (!source) {
      window.localStorage.removeItem(SELECTED_SOURCE_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(SELECTED_SOURCE_STORAGE_KEY, JSON.stringify(source));
  } catch {
    // Ignore persistence issues.
  }
}

function mapStatusToMode(status: FloatingRecorderState["status"]): RecordingMode {
  switch (status) {
    case "recording":
      return "recording";
    case "paused":
      return "paused";
    case "ready":
      return "ready";
    case "stopped":
      return "stopped";
    case "idle":
    default:
      return "idle";
  }
}

function mergeFloatingState(
  current: RecorderState,
  payload: FloatingRecorderState | null
): RecorderState {
  if (!payload) {
    return current;
  }

  const recordingMode = mapStatusToMode(payload.status);
  return {
    ...current,
    isRecording: payload.isRecording,
    isPaused: payload.isPaused,
    micEnabled: payload.isMicEnabled,
    cameraEnabled: payload.isCameraEnabled,
    recordingDuration: payload.elapsedSeconds,
    recordingMode,
    timer: payload.timer || formatDuration(payload.elapsedSeconds),
    fileSizeBytes: payload.fileSizeBytes,
    liveSampleCount: payload.liveSampleCount,
    selectedSource: current.selectedSource ?? getStoredSource(),
  };
}

function recorderStatesEqual(a: RecorderState, b: RecorderState): boolean {
  return (
    a.selectedSource?.id === b.selectedSource?.id &&
    a.isRecording === b.isRecording &&
    a.isPaused === b.isPaused &&
    a.micEnabled === b.micEnabled &&
    a.cameraEnabled === b.cameraEnabled &&
    a.recordingDuration === b.recordingDuration &&
    a.recordingMode === b.recordingMode &&
    a.timer === b.timer &&
    a.fileSizeBytes === b.fileSizeBytes &&
    a.liveSampleCount === b.liveSampleCount
  );
}

function toBridgeState(state: RecorderState): FloatingRecorderState {
  return {
    layoutMode: "floating",
    status: state.recordingMode,
    timer: state.timer,
    elapsedSeconds: state.recordingDuration,
    fileSizeBytes: state.fileSizeBytes,
    isRecording: state.isRecording,
    isPaused: state.isPaused,
    hasSource: Boolean(state.selectedSource),
    isMicEnabled: state.micEnabled,
    isCameraEnabled: state.cameraEnabled,
    liveSampleCount: state.liveSampleCount,
  };
}

export default function FloatingRecorderWindow() {
  const [state, setState] = useState<RecorderState>(() => ({
    ...DEFAULT_STATE,
    selectedSource: getStoredSource(),
    recordingMode: getStoredSource() ? "ready" : "idle",
  }));
  const [isLeaving, setIsLeaving] = useState(false);
  const [isSourcePickerOpen, setIsSourcePickerOpen] = useState(false);
  const [webcamStream, setWebcamStream] = useState<MediaStream | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const pendingAutoStartRef = useRef(false);
  const dragRef = useRef<{
    x: number;
    y: number;
    pointerX: number;
    pointerY: number;
    dragging: boolean;
  } | null>(null);

  const recorder = useHybridRecorder({
    frameRate: 30,
    resolution: "1080p",
    micDeviceId: "default",
    micEnabled: state.micEnabled,
    suppressSystemCursor: true,
    webcamStream,
  });

  const reportState = useCallback((nextState: RecorderState) => {
    nativeBridge.reportFloatingRecorderState(toBridgeState(nextState));
  }, []);

  useEffect(() => {
    let mounted = true;
    void nativeBridge.getFloatingRecorderState().then((payload) => {
      if (!mounted) return;
      setState((current) => {
        const next = mergeFloatingState(current, payload);
        return recorderStatesEqual(current, next) ? current : next;
      });
    });

    const handleState = (payload: FloatingRecorderState) => {
      setState((current) => {
        const next = mergeFloatingState(current, payload);
        return recorderStatesEqual(current, next) ? current : next;
      });
    };

    nativeBridge.onFloatingRecorderState(handleState);
    return () => {
      mounted = false;
      nativeBridge.offFloatingRecorderState(handleState);
    };
  }, []);

  useEffect(() => {
    reportState(state);
  }, [reportState, state]);

  useEffect(() => {
    setState((current) => {
      const nextMode: RecordingMode =
        recorder.recordingState === "recording" || recorder.recordingState === "countdown"
          ? "recording"
          : recorder.recordingState === "paused"
            ? "paused"
            : recorder.recordingState === "finished" || recorder.recordingState === "editing"
              ? "stopped"
              : current.selectedSource || recorder.screenStream
                ? "ready"
                : "idle";

      const next = {
        ...current,
        isRecording: nextMode === "recording" || nextMode === "paused",
        isPaused: nextMode === "paused",
        recordingMode: nextMode,
        recordingDuration: recorder.elapsedSeconds,
        timer: formatDuration(recorder.elapsedSeconds),
        fileSizeBytes: recorder.fileSizeBytes,
        liveSampleCount: recorder.liveSampleCount,
      };
      return recorderStatesEqual(current, next) ? current : next;
    });
  }, [
    recorder.elapsedSeconds,
    recorder.fileSizeBytes,
    recorder.liveSampleCount,
    recorder.recordingState,
    recorder.screenStream,
  ]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      console.log("Escape pressed: closing floating toolbar");
      nativeBridge.closeWindow();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    nativeBridge.setFloatingSourcePickerOpen(isSourcePickerOpen);
    return () => {
      nativeBridge.setFloatingSourcePickerOpen(false);
    };
  }, [isSourcePickerOpen]);

  useEffect(() => {
    return () => {
      webcamStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const beginDrag = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      x: window.screenX,
      y: window.screenY,
      pointerX: event.screenX,
      pointerY: event.screenY,
      dragging: true,
    };
  }, []);

  const moveDrag = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag?.dragging) return;
    const dx = event.screenX - drag.pointerX;
    const dy = event.screenY - drag.pointerY;
    nativeBridge.moveFloatingWindow({
      x: Math.round(drag.x + dx),
      y: Math.round(drag.y + dy),
    });
  }, []);

  const endDrag = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    drag.dragging = false;
    nativeBridge.endFloatingWindowDrag({
      x: window.screenX,
      y: window.screenY,
      width: window.outerWidth,
      height: window.outerHeight,
    });
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Pointer capture may already be released when the drag ends.
    }
    dragRef.current = null;
  }, []);

  const handleSelectSource = useCallback(() => {
    pendingAutoStartRef.current = false;
    console.log("Select source clicked");
    setIsSourcePickerOpen(true);
  }, []);

  const applySelectedSource = useCallback(
    async (source: CaptureSource, shouldAutoStart: boolean) => {
      console.log("Source selected:", source);
      storeSource(source);

      const stream = await recorder.requestScreenCapture(source.id);
      if (!stream) {
        console.log("Source selection failed:", source);
        return;
      }

      setState((current) => ({
        ...current,
        selectedSource: source,
        recordingMode: shouldAutoStart ? "recording" : "ready",
        isRecording: shouldAutoStart ? true : current.isRecording,
        isPaused: shouldAutoStart ? false : current.isPaused,
      }));

      if (shouldAutoStart) {
        console.log("Recording started");
        recorder.startCountdown();
      }
    },
    [recorder]
  );

  const handleSourceConfirmed = useCallback(
    (source: CaptureSource) => {
      setIsSourcePickerOpen(false);
      void applySelectedSource(source, pendingAutoStartRef.current);
      pendingAutoStartRef.current = false;
    },
    [applySelectedSource]
  );

  const handleSourceClosed = useCallback(() => {
    setIsSourcePickerOpen(false);
    pendingAutoStartRef.current = false;
  }, []);

  const handleRecord = useCallback(async () => {
    if (!state.selectedSource) {
      pendingAutoStartRef.current = true;
      console.log("Record clicked: opening source picker");
      setIsSourcePickerOpen(true);
      return;
    }

    console.log("Recording started");
    if (!recorder.screenStream) {
      const stream = await recorder.requestScreenCapture(state.selectedSource.id);
      if (!stream) {
        pendingAutoStartRef.current = true;
        setIsSourcePickerOpen(true);
        return;
      }
    }

    setState((current) => ({
      ...current,
      isRecording: true,
      isPaused: false,
      recordingMode: "recording",
    }));
    recorder.startCountdown();
  }, [recorder, state.selectedSource]);

  const handlePauseResume = useCallback(() => {
    if (state.isPaused) {
      console.log("Recording resumed");
      void recorder.resumeRecording();
      const nextState: RecorderState = {
        ...state,
        isPaused: false,
        recordingMode: "recording",
      };
      setState(nextState);
      return;
    }

    console.log("Recording paused");
    void recorder.pauseRecording();
    const nextState: RecorderState = {
      ...state,
      isPaused: true,
      recordingMode: "paused",
    };
    setState(nextState);
  }, [recorder, state]);

  const handleStop = useCallback(() => {
    pendingAutoStartRef.current = false;
    console.log("Recording stopped");
    void recorder.stopRecording();
    const nextState: RecorderState = {
      ...state,
      isRecording: false,
      isPaused: false,
      recordingMode: "stopped",
    };
    setState(nextState);
  }, [recorder, state]);

  const handleMicToggle = useCallback(() => {
    console.log("Mic toggled");
    const nextState: RecorderState = {
      ...state,
      micEnabled: !state.micEnabled,
    };
    setState(nextState);
  }, [state]);

  const handleCameraToggle = useCallback(async () => {
    console.log("Camera toggled");
    const nextEnabled = !state.cameraEnabled;
    if (nextEnabled) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        webcamStreamRef.current = stream;
        setWebcamStream(stream);
      } catch (error) {
        console.warn("Camera toggle failed:", error);
        return;
      }
    } else {
      webcamStreamRef.current?.getTracks().forEach((track) => track.stop());
      webcamStreamRef.current = null;
      setWebcamStream(null);
    }
    const nextState: RecorderState = {
      ...state,
      cameraEnabled: nextEnabled,
    };
    setState(nextState);
  }, [state]);

  const selectedSourceLabel = useMemo(() => state.selectedSource?.name, [state.selectedSource]);

  return (
    <AnimatePresence mode="wait">
      {!isLeaving && (
        <motion.div
          key="floating-recorder"
          className="floating-recorder-overlay"
          initial={{ opacity: 0, scale: 0.985, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.98, y: -6 }}
          transition={{ duration: 0.22, ease: "easeOut" }}
        >
          <div className="floating-recorder-overlay__glow" />
          <FloatingBar
            toolbarState={state.recordingMode}
            timer={state.timer}
            hasSource={Boolean(state.selectedSource)}
            sourceLabel={selectedSourceLabel}
            isMicEnabled={state.micEnabled}
            isCameraEnabled={state.cameraEnabled}
            onSourceSelect={handleSelectSource}
            onMicToggle={handleMicToggle}
            onCameraToggle={handleCameraToggle}
            onDragStart={beginDrag}
            onDragMove={moveDrag}
            onDragEnd={endDrag}
            onRecord={handleRecord}
            onPause={handlePauseResume}
            onResume={handlePauseResume}
            onStop={handleStop}
            onCloseWindow={() => {
              console.log("Close toolbar clicked");
              nativeBridge.closeWindow();
            }}
          />
          <SourcePickerModal
            open={isSourcePickerOpen}
            onConfirm={handleSourceConfirmed}
            onClose={handleSourceClosed}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
