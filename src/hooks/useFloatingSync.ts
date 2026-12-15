import type { CameraLayoutKind } from "@/lib/cameraLayouts";
import { useRef, useState, useCallback, useEffect } from "react";
import { nativeBridge, type FloatingRecordingCompletedPayload, type FloatingToolbarCommand } from "@/lib/nativeBridge";
import type { AppMode } from "@/state/appMode";

export interface FloatingRecorderState {
  layoutMode: "floating";
  recordingPhase: string;
  timer: string;
  elapsedSeconds: number;
  fileSizeBytes: number;
  hasSource: boolean;
  isMicEnabled: boolean;
  isCameraEnabled: boolean;
  sourceLabel: string;
  liveSampleCount: number;
  /** Latest live caption line, or null when live captions are off. */
  liveCaption?: string | null;
  cameraLayout?: CameraLayoutKind;
}

export interface UseFloatingSyncOptions {
  liveCaption?: string | null;
  cameraLayout?: CameraLayoutKind;
  mode: AppMode;
  recordingState: string;
  elapsedSeconds: number;
  fileSizeBytes: number;
  screenStream: MediaStream | null;
  selectedMic: string;
  isWebcamOn: boolean;
  regionBounds: unknown;
  selectedScreen: string;
  liveSampleCount: number;
  formatTime: (secs: number) => string;
  onModeChange: (mode: AppMode) => void;
  onToolbarCommand: (command: FloatingToolbarCommand) => void;
}

export interface FloatingCompletedSession {
  payload: FloatingRecordingCompletedPayload;
  recordedVideoUrl: string;
  recordedBlob: Blob;
}

export function useFloatingSync({
  liveCaption = null,
  cameraLayout,
  mode,
  recordingState,
  elapsedSeconds,
  fileSizeBytes,
  screenStream,
  selectedMic,
  isWebcamOn,
  regionBounds,
  selectedScreen,
  liveSampleCount,
  formatTime,
  onModeChange,
  onToolbarCommand,
}: UseFloatingSyncOptions) {
  const [floatingCompletedRecording, setFloatingCompletedRecording] =
    useState<FloatingCompletedSession | null>(null);

  const toolbarCommandRef = useRef(onToolbarCommand);
  toolbarCommandRef.current = onToolbarCommand;

  // Report floating recorder state to Electron toolbar
  useEffect(() => {
    if (mode !== "studio") return;
    nativeBridge.reportFloatingRecorderState({
      layoutMode: "floating",
      recordingPhase: recordingState as any,
      timer: formatTime(elapsedSeconds),
      elapsedSeconds,
      fileSizeBytes,
      hasSource: !!screenStream,
      isMicEnabled: selectedMic !== "none",
      isCameraEnabled: isWebcamOn,
      sourceLabel: regionBounds ? "Region capture" : `Screen ${selectedScreen}`,
      liveSampleCount,
      liveCaption,
      cameraLayout,
    });
  }, [
    liveCaption,
    cameraLayout,
    elapsedSeconds, fileSizeBytes, isWebcamOn, liveSampleCount, mode,
    recordingState, regionBounds, screenStream, selectedMic, selectedScreen, formatTime,
  ]);

  // Listen for floating toolbar commands
  useEffect(() => {
    if (mode !== "studio") return;
    const handler = (command: FloatingToolbarCommand) => {
      toolbarCommandRef.current(command);
    };
    nativeBridge.onFloatingToolbarCommand(handler);
    return () => {
      nativeBridge.offFloatingToolbarCommand(handler);
    };
  }, [mode]);

  // Handle completed recordings from floating window
  const loadFloatingCompleted = useCallback((payload: FloatingRecordingCompletedPayload | null) => {
    if (!payload?.videoBuffer) return;
    setFloatingCompletedRecording((current) => {
      if (current?.payload.completedAt === payload.completedAt) return current;
      if (current) URL.revokeObjectURL(current.recordedVideoUrl);
      const recordedBlob = new Blob([payload.videoBuffer], { type: payload.mimeType || "video/webm" });
      return { payload, recordedBlob, recordedVideoUrl: URL.createObjectURL(recordedBlob) };
    });
  }, []);

  useEffect(() => {
    nativeBridge.getPendingCompletedRecording()
      .then(loadFloatingCompleted)
      .catch((error) => console.warn("[Transition] Pending recording IPC failed", error));

    const handleCompleted = (payload: FloatingRecordingCompletedPayload) => {
      loadFloatingCompleted(payload);
    };
    nativeBridge.onFloatingRecordingCompleted(handleCompleted);
    return () => {
      nativeBridge.offFloatingRecordingCompleted(handleCompleted);
    };
  }, [loadFloatingCompleted]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      setFloatingCompletedRecording((current) => {
        if (current) URL.revokeObjectURL(current.recordedVideoUrl);
        return null;
      });
    };
  }, []);

  const clearFloatingCompleted = useCallback(() => {
    setFloatingCompletedRecording((current) => {
      if (current) URL.revokeObjectURL(current.recordedVideoUrl);
      return null;
    });
  }, []);

  const minimizeToFloating = useCallback(() => {
    onModeChange("floating");
    nativeBridge.minimizeToFloatingWindow();
  }, [onModeChange]);

  return {
    floatingCompletedRecording,
    clearFloatingCompleted,
    minimizeToFloating,
  };
}
