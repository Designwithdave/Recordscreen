import React from "react";
import { motion } from "framer-motion";
import { cn, getReducedMotion } from "@/lib/utils";
import {
  Search01Icon,
  Cancel01Icon,
  PaintBoardIcon,
  AudioWave01Icon,
  CursorPointer01Icon,
  Camera01Icon,
  Presentation01Icon,
  Bug01Icon,
  Download01Icon,
} from "../editorIcons";
import AppearanceTab from "./AppearanceTab";
import AudioTab from "./AudioTab";
import CursorTab from "./CursorTab";
import CameraTab from "./CameraTab";
import EventsTab from "./EventsTab";
import ExportTab from "./ExportTab";
import { PresentationWorkspacePanel } from "../PresentationWorkspacePanel";
import type {
  AppearanceTabProps,
  AudioTabProps,
  CameraTabProps,
  CursorTabProps,
  EventsTabProps,
  ExportTabProps,
  InspectorGroup,
  WorkspaceMode,
} from "./types";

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
  recordingMode: "standard" | "developer";
  appearance: AppearanceTabProps;
  audio: AudioTabProps;
  cursor: CursorTabProps;
  camera: CameraTabProps;
  events: EventsTabProps;
  export: ExportTabProps;
}

type TabIcon = React.ComponentType<{ className?: string; size?: number | string }>;

interface TabMeta {
  label: string;
  value: WorkspaceMode;
  icon: TabIcon;
}

const TABS: TabMeta[] = [
  { label: "Appearance", value: "appearance", icon: PaintBoardIcon },
  { label: "Audio", value: "audio", icon: AudioWave01Icon },
  { label: "Cursor", value: "cursor", icon: CursorPointer01Icon },
  { label: "Camera", value: "camera", icon: Camera01Icon },
  { label: "Present", value: "presentation", icon: Presentation01Icon },
  { label: "Events", value: "events", icon: Bug01Icon },
  { label: "Export", value: "export", icon: Download01Icon },
];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  className,
  focusMode,
  onFocusModeExit,
  search,
  onSearchChange,
  activeTab,
  onTabChange,
  activeGroup,
  onGroupChange,
  groups,
  recordingMode,
  appearance,
  audio,
  cursor,
  camera,
  events,
  export: exportProps,
}) => {
  const isDeveloperRecording = recordingMode === "developer";
  const visibleTabs = React.useMemo(
    () => TABS.filter((tab) => tab.value !== "events" || isDeveloperRecording),
    [isDeveloperRecording]
  );
  const prefersReducedMotion = getReducedMotion();
  const activeTabMeta = visibleTabs.find((tab) => tab.value === activeTab);
  const isSearching = search.trim().length > 0;

  return (
    <aside
      className={cn(
        "editor-panel editor-inspector-panel shrink-0 cursor-auto overflow-y-auto",
        focusMode && "inspector-focus-mode",
      )}
      style={{
        borderLeftWidth: 0,
      }}
      onPointerDown={onFocusModeExit}
    >
      <div
        className="sticky top-0 z-20 border-b backdrop-blur-[20px]"
        style={{
          borderColor: "var(--border-color)",
          background: "color-mix(in srgb, var(--panel-bg) 86%, transparent)",
          padding: "10px 12px",
        }}
      >
        <div className="relative">
          <Search01Icon className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-foreground/45" />
          <input
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder={activeTabMeta ? `Search ${activeTabMeta.label.toLowerCase()}...` : "Search..."}
            aria-label="Search inspector"
            className={cn(
              "h-7 w-full rounded-md border pl-7 pr-7 text-[11px] outline-none transition focus:border-primary/45",
              "border-black/10 bg-foreground/[0.035] text-black/78 placeholder:text-foreground/34 focus:bg-foreground/[0.055] dark:border-[#334155] dark:bg-[#1F2937] dark:text-[#F8FAFC] dark:placeholder:text-[#94A3B8]/60 dark:focus:bg-[#1F2937]"
            )}
          />
          {search.length > 0 && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              title="Clear search"
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded text-foreground/40 transition-colors hover:text-foreground/80"
            >
              <Cancel01Icon className="h-3 w-3" />
            </button>
          )}
        </div>
        <div
          role="tablist"
          aria-label="Inspector sections"
          className="mt-2 flex w-full items-center gap-0.5 rounded-lg bg-black/[0.045] p-0.5 dark:bg-white/[0.06]"
        >
          {visibleTabs.map((tab) => {
            const active = tab.value === activeTab;
            const Icon = tab.icon;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={tab.label}
                title={tab.label}
                onClick={() => onTabChange(tab.value)}
                className={cn(
                  "relative flex h-7 flex-1 items-center justify-center overflow-hidden rounded-[10px] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active ? "text-[#0F172A]" : "text-foreground/50 hover:text-foreground/85"
                )}
              >
                {active && (
                  <motion.span
                    layoutId="inspector-tab-highlight"
                    className="absolute inset-0 rounded-[10px]"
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
                <Icon className="relative z-[1] h-4 w-4" />
              </button>
            );
          })}
        </div>
        {groups.length > 1 && (
          <div
            role="tablist"
            aria-label="Inspector groups"
            className={cn(
              "mt-0.5 flex items-center gap-4 px-1 transition-opacity",
              isSearching && "pointer-events-none opacity-40"
            )}
          >
            {groups.map((group) => {
              const active = group.value === activeGroup;
              return (
                <button
                  key={group.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onGroupChange(group.value)}
                  className={cn(
                    "relative py-1.5 text-[11px] font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm",
                    active ? "text-foreground" : "text-foreground/45 hover:text-foreground/75"
                  )}
                >
                  {group.label}
                  {active && (
                    <motion.span
                      layoutId="inspector-group-underline"
                      className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-foreground/75"
                      transition={
                        prefersReducedMotion
                          ? { type: "tween", duration: 0 }
                          : { type: "spring", stiffness: 500, damping: 40 }
                      }
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <div
        className="space-y-2"
        style={{ padding: "12px 14px" }}
      >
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
          <CameraTab {...camera} />
        )}

        {activeTab === "events" && (
          <EventsTab {...events} />
        )}

        {activeTab === "export" && (
          <ExportTab {...exportProps} />
        )}

        {activeTab === "presentation" && (
          <PresentationWorkspacePanel />
        )}

      </div>
    </aside>
  );
};

export default InspectorPanel;
