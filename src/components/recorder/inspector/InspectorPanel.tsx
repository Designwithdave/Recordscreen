import React from "react";
import { motion } from "framer-motion";
import { cn, getReducedMotion } from "@/lib/utils";
import {
  PaintBoardIcon,
  CursorPointer01Icon,
  AudioWave01Icon,
  Camera01Icon,
  Download01Icon,
  ZoomInAreaIcon,
} from "../editorIcons";
import AppearanceTab from "./AppearanceTab";
import AudioTab from "./AudioTab";
import CursorTab from "./CursorTab";
import CameraTab from "./CameraTab";
import ExportTab from "./ExportTab";
import WebcamTab from "./WebcamTab";
import type {
  AppearanceTabProps,
  AudioTabProps,
  CameraTabProps,
  CursorTabProps,
  ExportTabProps,
  WebcamTabProps,
  InspectorGroup,
  WorkspaceMode,
} from "./types";
import "@/styles/inspector-overhaul.css";

export interface InspectorPanelProps {
  className?: string;
  /** Whether the canvas is in focus mode; interacting with the panel exits it. */
  focusMode: boolean;
  onFocusModeExit: () => void;
  search: string;
  onSearchChange: (value: string) => void;
  activeTab: WorkspaceMode;
  onTabChange: (tab: WorkspaceMode) => void;
  activeGroup: string;
  onGroupChange: (group: string) => void;
  groups: InspectorGroup[];
  appearance: AppearanceTabProps;
  audio: AudioTabProps;
  cursor: CursorTabProps;
  camera: Omit<CameraTabProps, "zoom">;
  webcam: WebcamTabProps;
  export: ExportTabProps;
}

interface TabMeta {
  label: string;
  value: WorkspaceMode;
}

const TAB_ICONS: Record<WorkspaceMode, React.ElementType> = {
  appearance: PaintBoardIcon,
  cursor: CursorPointer01Icon,
  audio: AudioWave01Icon,
  camera: ZoomInAreaIcon,
  webcam: Camera01Icon,
  export: Download01Icon,
};

const TABS: TabMeta[] = [
  { label: "Style", value: "appearance" },
  { label: "Cursor", value: "cursor" },
  { label: "Audio", value: "audio" },
  // "camera" holds the zoom/follow settings; Screen Studio calls those Zoom
  // and keeps "Camera" for the webcam, so the labels follow that.
  { label: "Zoom", value: "camera" },
  { label: "Camera", value: "webcam" },
  { label: "Export", value: "export" },
];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  className,
  focusMode,
  onFocusModeExit,
  activeTab,
  onTabChange,
  appearance,
  audio,
  cursor,
  camera,
  webcam,
  export: exportProps,
}) => {
  const visibleTabs = TABS;
  const prefersReducedMotion = getReducedMotion();

  return (
    <aside
      className={cn(
        "editor-panel editor-inspector-panel shrink-0 cursor-auto overflow-y-auto",
        focusMode && "inspector-focus-mode",
      )}
      onPointerDown={onFocusModeExit}
    >
      <div
        className="editor-inspector-header sticky top-0 z-20 border-b backdrop-blur-[20px]"
        style={{
          borderColor: "var(--border-color)",
          background: "color-mix(in srgb, var(--panel-bg) 86%, transparent)",
          padding: "10px 12px 12px",
        }}
      >
        <div
          role="tablist"
          aria-label="Inspector sections"
          className="editor-inspector-tabs flex w-full items-center gap-0.5 rounded-lg p-0.5"
        >
          {visibleTabs.map((tab) => {
            const active = tab.value === activeTab;
            const TabIcon = TAB_ICONS[tab.value];
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                data-active={active}
                aria-selected={active}
                aria-label={tab.label}
                title={tab.label}
                onClick={() => onTabChange(tab.value)}
                className={cn(
                  "editor-inspector-tab relative flex flex-1 flex-col items-center justify-center overflow-hidden rounded-[10px] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active ? "text-primary" : "text-text-2 hover:text-text"
                )}
              >
                {active && (
                  <motion.span
                    layoutId="inspector-tab-highlight"
                    className="editor-inspector-tab-highlight absolute inset-0 rounded-[10px]"
                    style={{
                      background: "var(--segmented-active-bg)",
                      border: "var(--segmented-active-border)",
                      boxShadow: "var(--segmented-active-shadow)",
                    }}
                    transition={
                      prefersReducedMotion
                        ? { type: "tween", duration: 0 }
                        : { type: "spring", stiffness: 420, damping: 34 }
                    }
                  />
                )}
                <span className="editor-inspector-tab-content relative z-[1] flex flex-col items-center justify-center gap-1">
                  <TabIcon className="editor-inspector-tab-icon h-4 w-4" aria-hidden="true" />
                  <span>{tab.label}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="editor-inspector-body">
        {activeTab === "appearance" && (
          <AppearanceTab {...appearance} />
        )}

        {activeTab === "audio" && (
          <AudioTab {...audio} />
        )}

        {activeTab === "cursor" && (
          <CursorTab {...cursor} />
        )}

        {activeTab === "camera" && (
          <CameraTab {...camera} zoom={cursor} />
        )}

        {activeTab === "webcam" && (
          <WebcamTab {...webcam} />
        )}

        {activeTab === "export" && (
          <ExportTab {...exportProps} />
        )}

      </div>
    </aside>
  );
};

export default InspectorPanel;
