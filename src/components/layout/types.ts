import {
  ComputerScreenShareIcon,
  CursorPointer01Icon,
  Download01Icon,
  SparklesIcon,
} from "hugeicons-react";

export type WorkspaceTab = "recording" | "cursor" | "effects" | "export";

export type WorkspaceTabIcon = typeof ComputerScreenShareIcon;

export type WorkspaceTabDefinition = {
  id: WorkspaceTab;
  label: string;
  Icon: WorkspaceTabIcon;
};

export const WORKSPACE_TABS: readonly WorkspaceTabDefinition[] = [
  { id: "recording", label: "Recording", Icon: ComputerScreenShareIcon },
  { id: "cursor", label: "Cursor", Icon: CursorPointer01Icon },
  { id: "effects", label: "Effects", Icon: SparklesIcon },
  { id: "export", label: "Export", Icon: Download01Icon },
];

export const DEFAULT_WORKSPACE_TAB: WorkspaceTab = "cursor";

export const WINDOW_APP_BAR_HEIGHT = "h-12";