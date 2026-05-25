import type { FloatingRecorderState } from "@/lib/nativeBridge";

export type ToolbarState = "idle" | "ready" | "recording" | "paused" | "stopped";

export function getToolbarState(state: FloatingRecorderState): ToolbarState {
  switch (state.recordingPhase) {
    case "recording":
      return "recording";
    case "paused":
      return "paused";
    case "processing":
      return "stopped";
    case "countdown":
    case "source-selection":
    case "preview":
    case "editing":
    case "exporting":
      return state.hasSource ? "ready" : "idle";
    case "idle":
    default:
      return state.hasSource ? "ready" : "idle";
  }
}
