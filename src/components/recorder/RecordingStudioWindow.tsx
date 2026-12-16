import { useEffect, type ReactNode } from "react";
import AgentButton from "@/agent/AgentButton";
import { ArrowLeft01Icon, Settings01Icon, Video01Icon } from "hugeicons-react";
import { useReturnToEditor } from "@/hooks/useReturnToEditor";
import AppMenuBar from "@/components/AppMenuBar";
import WindowControls from "@/components/layout/WindowControls";
import { cn } from "@/lib/utils";
import type { AppMenuBarProps } from "@/components/AppMenuBar";
import type { ResolvedCaptureProfile } from "@/lib/captureSettings";
import type { StudioOptionTab } from "./StudioOptionsPanel";
import "./studio.css";

const dragRegionStyle = { WebkitAppRegion: "drag" } as React.CSSProperties;

type RecordingStudioWindowProps = {
  /** Unused since the record bar; kept for callers. */
  setupPanel?: ReactNode;
  centerPanel: ReactNode;
  optionsPanel: ReactNode;
  overlays?: ReactNode;
  menuBarProps: AppMenuBarProps;
  onOpenSettings: () => void;
  isNative: boolean;
  recordingState: string;
  captureProfile: ResolvedCaptureProfile;
  zoomPresetLabel: string;
  onSelectOptionTab: (tab: StudioOptionTab) => void;
  /** Elapsed take time, shown in the header while recording. */
  timer?: string;
  /** Settings drawer (the options panel) is open. */
  drawerOpen?: boolean;
  onCloseDrawer?: () => void;
};

export default function RecordingStudioWindow({
  centerPanel,
  optionsPanel,
  overlays,
  menuBarProps,
  onOpenSettings,
  isNative,
  recordingState,
  captureProfile,
  zoomPresetLabel,
  onSelectOptionTab,
  timer,
  drawerOpen = false,
  onCloseDrawer,
}: RecordingStudioWindowProps) {
  const returnToEditor = useReturnToEditor();
  useEffect(() => {
    if (!drawerOpen || !onCloseDrawer) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector("[role='dialog']")) onCloseDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen, onCloseDrawer]);
  const isRecording = recordingState === "recording";
  const isPaused = recordingState === "paused";
  const statusLabel = isRecording ? "Recording" : isPaused ? "Paused" : recordingState === "countdown" ? "Preparing" : "Ready";
  return (
    <div className="screenrec-studio">
      <header className="studio-titlebar" style={dragRegionStyle}>
        <span className="studio-titlebar-brand" style={dragRegionStyle}>
          <span className="studio-brand-mark" aria-hidden="true"><Video01Icon size={15} strokeWidth={1.8} /></span>
          ScreenRec Studio
        </span>
        <div className="studio-titlebar-menus" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
          <AppMenuBar inFlow studioMode {...menuBarProps} />
        </div>
        {(isRecording || isPaused || recordingState === "countdown") && (
          <span className={cn("studio-header-status", isPaused ? "is-paused" : "is-recording")} role="status" aria-live="polite">
            <span aria-hidden="true" />
            {statusLabel}
            {timer && recordingState !== "countdown" && <span className="studio-header-timer">{timer}</span>}
          </span>
        )}
        <div className="studio-titlebar-actions" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
          {returnToEditor.target && !["countdown", "recording", "paused", "processing"].includes(recordingState) && (
            <button
              type="button"
              className="studio-ghost-button"
              onClick={() => void returnToEditor.goBack()}
              title={returnToEditor.error ?? `Back to ${returnToEditor.target.name} without recording`}
            >
              <ArrowLeft01Icon size={16} aria-hidden="true" />
              Back to editor
            </button>
          )}
          <AgentButton />
          <button type="button" className="studio-settings-button" onClick={onOpenSettings} aria-label="Settings" title="Settings">
            <Settings01Icon size={19} strokeWidth={1.7} aria-hidden="true" />
          </button>
          <span className="studio-titlebar-divider" aria-hidden="true" />
          <WindowControls shape="square" className="studio-window-controls" />
        </div>
      </header>

      <div className={cn("studio-body", drawerOpen && "has-drawer")}>
        <main className="studio-center-panel">{centerPanel}</main>
        <div className="studio-drawer" data-open={drawerOpen} aria-hidden={!drawerOpen}>
          {optionsPanel}
        </div>
      </div>

      <footer className="studio-statusbar" aria-label="Recording status">
        <div className="studio-status-left">
          <span className="studio-status-item" role="status" aria-live="polite">
            <span className={cn("studio-status-dot", (isRecording || isPaused) && "is-recording")} aria-hidden="true" />
            {statusLabel}
          </span>
          {isNative && <span className="studio-status-item">Native Windows</span>}
        </div>
        <div className="studio-status-right">
          <button type="button" className="studio-status-chip" onClick={() => onSelectOptionTab("export")}>
            {captureProfile.outputWidth > 0 && captureProfile.outputHeight > 0
              ? `${captureProfile.outputWidth} × ${captureProfile.outputHeight}`
              : "Source resolution"}
          </button>
          <button type="button" className="studio-status-chip" onClick={() => onSelectOptionTab("export")}>
            {captureProfile.frameRate} fps
          </button>
          <button type="button" className="studio-status-chip" onClick={() => onSelectOptionTab("zoom")}>
            Smart Zoom: {zoomPresetLabel}
          </button>
        </div>
      </footer>
      {overlays}
    </div>
  );
}
