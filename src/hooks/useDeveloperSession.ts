import { useRef, useEffect } from "react";
import { DeveloperRecordingManager } from "@/developer/DeveloperRecordingManager";
import type { DeveloperRecordingConfig } from "@/developer/types";

export interface UseDeveloperSessionOptions {
  isEnabled: boolean;
  recordingState: string;
  config: DeveloperRecordingConfig | null;
}

export interface UseDeveloperSessionReturn {
  markIssue: () => void;
  getSessionData: () => ReturnType<DeveloperRecordingManager["getSessionData"]> | null;
}

export function useDeveloperSession({
  isEnabled,
  recordingState,
  config,
}: UseDeveloperSessionOptions): UseDeveloperSessionReturn {
  const managerRef = useRef<DeveloperRecordingManager | null>(null);

  useEffect(() => {
    if (!isEnabled) return;

    if (recordingState === "recording") {
      if (managerRef.current) managerRef.current.reset();
      managerRef.current = new DeveloperRecordingManager();
      if (config) managerRef.current.configure(config);
      managerRef.current.startRecording();
    }

    if (recordingState === "processing" || recordingState === "preview") {
      managerRef.current?.stopRecording();
    }

    if (recordingState === "idle") {
      managerRef.current?.reset();
      managerRef.current = null;
    }
  }, [recordingState, isEnabled, config]);

  return {
    markIssue: () => managerRef.current?.markIssue(),
    getSessionData: () => managerRef.current?.getSessionData() ?? null,
  };
}
