import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import FloatingBar from "./FloatingBar";
import SourcePickerModal from "./recorder/SourcePickerModal";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { nativeBridge, type CaptureSource, type FloatingRecorderState } from "@/lib/nativeBridge";
import type { RecordingPhase } from "@/hooks/useHybridRecorder";
import type { Scene } from "@/types/scene";

const EMPTY_FLOATING_STATE: FloatingRecorderState = {
  layoutMode: "floating",
  recordingPhase: "idle",
  timer: "00:00:00",
  elapsedSeconds: 0,
  fileSizeBytes: 0,
  hasSource: false,
  isMicEnabled: true,
  isCameraEnabled: false,
  sourceLabel: null,
  liveSampleCount: 0,
};

function isActivePhase(phase: RecordingPhase): boolean {
  return phase === "countdown" || phase === "recording" || phase === "paused" || phase === "processing";
}

export default function FloatingRecorderWindow() {
  const [recorderState, setRecorderState] = useState<FloatingRecorderState>(EMPTY_FLOATING_STATE);
  const [isSourcePickerOpen, setIsSourcePickerOpen] = useState(false);
  const [isCloseConfirmOpen, setIsCloseConfirmOpen] = useState(false);
  const pendingStartAfterSourceRef = useRef(false);
  const dragRef = useRef<{
    currentX: number;
    currentY: number;
    dragging: boolean;
  } | null>(null);

  const recordingPhase = recorderState.recordingPhase;
  const isActiveSession = isActivePhase(recordingPhase);

  useEffect(() => {
    let mounted = true;
    void nativeBridge.getFloatingRecorderState().then((payload) => {
      if (!mounted || !payload) return;
      setRecorderState(payload);
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const handleRemoteState = (payload: FloatingRecorderState) => {
      setRecorderState(payload);
    };

    nativeBridge.onFloatingRecorderState(handleRemoteState);
    return () => {
      nativeBridge.offFloatingRecorderState(handleRemoteState);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (recordingPhase === "recording" || recordingPhase === "paused") {
        setIsCloseConfirmOpen(true);
        return;
      }
      nativeBridge.closeFloatingWindow();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [recordingPhase]);

  useEffect(() => {
    nativeBridge.setFloatingSourcePickerOpen(isSourcePickerOpen);
    return () => {
      nativeBridge.setFloatingSourcePickerOpen(false);
    };
  }, [isSourcePickerOpen]);

  useEffect(() => {
    if (window.resizeTo) {
      window.resizeTo(800, 90);
    }
  }, []);

  const beginDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const isDragHandle = !!target?.closest("[data-floating-toolbar-drag-handle='true']");
    const isInteractive = !!target?.closest("button, a, input, textarea, select, [role='button'], [data-floating-toolbar-nodrag='true']");
    if (!isDragHandle && isInteractive) return;

    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      currentX: window.screenX,
      currentY: window.screenY,
      dragging: true,
    };
  }, []);

  const moveDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag?.dragging) return;
    const dx = Number.isFinite(event.movementX) ? event.movementX : event.screenX - drag.currentX;
    const dy = Number.isFinite(event.movementY) ? event.movementY : event.screenY - drag.currentY;
    drag.currentX += dx;
    drag.currentY += dy;
    nativeBridge.moveFloatingWindow({
      x: Math.round(drag.currentX),
      y: Math.round(drag.currentY),
    });
  }, []);

  const endDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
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
      // Pointer capture may already be released.
    }
    dragRef.current = null;
  }, []);

  const handleSelectSource = useCallback(() => {
    pendingStartAfterSourceRef.current = false;
    setIsSourcePickerOpen(true);
  }, []);

  const handleSourceConfirmed = useCallback((source: CaptureSource) => {
    setIsSourcePickerOpen(false);
    nativeBridge.sendFloatingToolbarCommand({
      type: "select-source",
      sourceId: source.id,
      sourceName: source.name,
    });
    pendingStartAfterSourceRef.current = false;
  }, []);

  const handleSourceClosed = useCallback(() => {
    setIsSourcePickerOpen(false);
    pendingStartAfterSourceRef.current = false;
  }, []);

  const handleRecord = useCallback(() => {
    if (isActiveSession) return;

    nativeBridge.sendFloatingToolbarCommand({ type: "start-recording" });
    if (!recorderState.hasSource) {
      pendingStartAfterSourceRef.current = true;
      setIsSourcePickerOpen(true);
    }
  }, [isActiveSession, recorderState.hasSource]);

  const handlePause = useCallback(() => {
    nativeBridge.sendFloatingToolbarCommand({ type: "pause-recording" });
  }, []);

  const handleResume = useCallback(() => {
    nativeBridge.sendFloatingToolbarCommand({ type: "resume-recording" });
  }, []);

  const handleStop = useCallback(() => {
    pendingStartAfterSourceRef.current = false;
    nativeBridge.sendFloatingToolbarCommand({ type: "stop-recording" });
    nativeBridge.restoreMainWindow();
  }, []);

  const handleMicToggle = useCallback(() => {
    nativeBridge.sendFloatingToolbarCommand({ type: "toggle-mic" });
  }, []);

  const handleCameraToggle = useCallback(() => {
    nativeBridge.sendFloatingToolbarCommand({ type: "toggle-camera" });
  }, []);

  const handleChangeSourceFromFloating = useCallback(() => {
    nativeBridge.sendFloatingToolbarCommand({ type: "change-recording-source" });
  }, []);

  const handleActivateScene = useCallback((scene: Scene) => {
    nativeBridge.sendFloatingToolbarCommand({ type: "switch-scene", sceneId: scene.id });
  }, []);

  const hasBlockingRecording = recordingPhase === "recording" || recordingPhase === "paused";
  const sourceLabel = useMemo(
    () => recorderState.sourceLabel ?? (recorderState.hasSource ? "Screen" : undefined),
    [recorderState.hasSource, recorderState.sourceLabel]
  );

  return (
    <div className="floating-recorder-overlay">
      <div className="floating-recorder-overlay__glow" />
      <FloatingBar
        recordingPhase={recordingPhase}
        timer={recorderState.timer}
        hasSource={recorderState.hasSource}
        sourceLabel={sourceLabel}
        isMicEnabled={recorderState.isMicEnabled}
        isCameraEnabled={recorderState.isCameraEnabled}
        liveSampleCount={recorderState.liveSampleCount}
        onSourceSelect={handleSelectSource}
        onMicToggle={handleMicToggle}
        onCameraToggle={handleCameraToggle}
        onDragStart={beginDrag}
        onDragMove={moveDrag}
        onDragEnd={endDrag}
        onRecord={handleRecord}
        onPause={handlePause}
        onResume={handleResume}
        onStop={handleStop}
        onCloseWindow={() => {
          if (hasBlockingRecording) {
            setIsCloseConfirmOpen(true);
            return;
          }
          nativeBridge.closeFloatingWindow();
        }}
        onMinimize={() => nativeBridge.minimizeFloatingWindow()}
        onExpand={() => nativeBridge.restoreMainWindow()}
        onChangeSource={handleChangeSourceFromFloating}
        onActivateScene={handleActivateScene}
        cameraLayout={recorderState.cameraLayout}
        onCameraLayoutChange={(layout) =>
          nativeBridge.sendFloatingToolbarCommand({ type: "set-camera-layout", layout })
        }
      />
      {recorderState.liveCaption && isActiveSession ? (
        <div className="floating-recorder-overlay__caption" aria-live="polite" title={recorderState.liveCaption}>
          <span>{recorderState.liveCaption}</span>
        </div>
      ) : null}
      <AlertDialog
        open={isCloseConfirmOpen}
        onOpenChange={(open) => {
          if (!open) {
            setIsCloseConfirmOpen(false);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop recording and close?</AlertDialogTitle>
            <AlertDialogDescription>
              Closing the HUD will stop the current recording.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="ghost" onClick={() => setIsCloseConfirmOpen(false)}>
              Cancel
            </Button>
            <Button variant="outline" onClick={() => setIsCloseConfirmOpen(false)}>
              Keep Recording
            </Button>
            <Button
              onClick={() => {
                setIsCloseConfirmOpen(false);
                handleStop();
              }}
            >
              Stop Recording
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {isSourcePickerOpen ? (
        <div className="floating-recorder-overlay__picker-shell">
          <SourcePickerModal
            open
            onConfirm={handleSourceConfirmed}
            onClose={handleSourceClosed}
            presentation="attached"
          />
        </div>
      ) : null}
    </div>
  );
}
