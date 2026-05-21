import type { FloatingRecorderState } from "@/lib/nativeBridge";

export type ToolbarState = "idle" | "ready" | "recording" | "paused" | "stopped";

export function getToolbarState(state: FloatingRecorderState): ToolbarState {
  if (state.isRecording && state.isPaused) return "paused";
  if (state.isRecording) return "recording";
  if (state.hasSource) return "ready";
  return "idle";
}
