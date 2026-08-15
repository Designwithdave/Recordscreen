import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ComputerScreenShareIcon, CursorPointer01Icon, SparklesIcon, Download01Icon, ComputerIcon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import CursorWorkspace from "./CursorWorkspace";
import EffectsWorkspace from "./EffectsWorkspace";
import ExportWorkspace from "./ExportWorkspace";
import PreviewWindow from "./PreviewWindow";
import type { CursorSourceMode, CursorPack } from "@/lib/cursorPack";
import type { CursorPreset } from "@/lib/cursorPresets";
import type { CursorSizePreset } from "@/lib/cursorNormalizer";
import type { RecorderUiState } from "./RecordingSessionBar";

type RecordingWorkspaceProps = {
  // Recording settings
  resolution: "1080p" | "4K";
  onResolutionChange: (v: "1080p" | "4K") => void;
  frameRate: string;
  onFrameRateChange: (v: string) => void;
  webcamPosition: "corner" | "side" | "pip";
  onWebcamPositionChange: (v: "corner" | "side" | "pip") => void;
  backgroundBlur: boolean;
  onBlurToggle: (enabled: boolean) => void;
  isNative: boolean;
  features: { smartZoom: boolean; cursorTelemetry: boolean };
  liveSampleCount: number;
  captureMode: string | undefined;
  isDisabled?: boolean;
  // Preview props
  screenStream: MediaStream | null | undefined;
  webcamStream: MediaStream | null | undefined;
  isWebcamOn: boolean;
  isRecording: boolean;
  isPaused: boolean;
  timer: string;
  sessionState: RecorderUiState;
  // Cursor settings
  cursorSourceMode: CursorSourceMode;
  onCursorSourceModeChange: (mode: CursorSourceMode) => void;
  selectedCursorPackId: string | null;
  onSelectCursorPack: (packId: string) => void;
  cursorPreset: CursorPreset;
  onCursorPresetChange: (preset: CursorPreset) => void;
  onPackImported?: (pack: CursorPack) => void;
  // Theme-level cursor scale
  themeScale: CursorSizePreset;
  onThemeScaleChange: (scale: CursorSizePreset) => void;
  // Smooth cursor settings
  smoothCursorEnabled: boolean;
  onSmoothCursorChange: (enabled: boolean) => void;
  smoothingStrength: number;
  onSmoothingStrengthChange: (strength: number) => void;
};

const CARD = "rounded-lg border border-border bg-card p-4 shadow-[var(--shadow-sm)]";

export default function RecordingWorkspace({
  resolution,
  onResolutionChange,
  frameRate,
  onFrameRateChange,
  webcamPosition,
  onWebcamPositionChange,
  backgroundBlur,
  onBlurToggle,
  isNative,
  features,
  liveSampleCount,
  captureMode,
  isDisabled,
  screenStream,
  webcamStream,
  isWebcamOn,
  isRecording,
  isPaused,
  timer,
  sessionState,
  cursorSourceMode,
  onCursorSourceModeChange,
  selectedCursorPackId,
  onSelectCursorPack,
  cursorPreset,
  onCursorPresetChange,
  onPackImported,
  themeScale,
  onThemeScaleChange,
  smoothCursorEnabled,
  onSmoothCursorChange,
  smoothingStrength,
  onSmoothingStrengthChange,
}: RecordingWorkspaceProps) {
  const [activeTab, setActiveTab] = useState("cursor");

  return (
    <div className="flex flex-col h-full min-h-0">
      <Tabs value={activeTab} onValueChange={setActiveTab} className="flex flex-col flex-1 min-h-0">
        {/* Horizontal Navigation Tabs */}
        <div className="shrink-0 border-b border-border pb-0 mb-3">
          <TabsList className="h-10 p-0.5 bg-transparent border-0 gap-1 rounded-none">
            <TabsTrigger
              value="recording"
              className="h-9 text-xs font-semibold px-4 rounded-lg data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:border data-[state=active]:border-border data-[state=active]:shadow-[var(--shadow-sm)] transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out text-muted-foreground hover:text-foreground active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <ComputerScreenShareIcon className="h-3.5 w-3.5 mr-1.5" />
              Recording
            </TabsTrigger>
            <TabsTrigger
              value="cursor"
              className="h-9 text-xs font-semibold px-4 rounded-lg data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:border data-[state=active]:border-border data-[state=active]:shadow-[var(--shadow-sm)] transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out text-muted-foreground hover:text-foreground active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <CursorPointer01Icon className="h-3.5 w-3.5 mr-1.5" />
              Cursor
            </TabsTrigger>
            <TabsTrigger
              value="effects"
              className="h-9 text-xs font-semibold px-4 rounded-lg data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:border data-[state=active]:border-border data-[state=active]:shadow-[var(--shadow-sm)] transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out text-muted-foreground hover:text-foreground active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <SparklesIcon className="h-3.5 w-3.5 mr-1.5" />
              Effects
            </TabsTrigger>
            <TabsTrigger
              value="export"
              className="h-9 text-xs font-semibold px-4 rounded-lg data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:border data-[state=active]:border-border data-[state=active]:shadow-[var(--shadow-sm)] transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out text-muted-foreground hover:text-foreground active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Download01Icon className="h-3.5 w-3.5 mr-1.5" />
              Export
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Tab Content Area */}
        <div className="flex-1 min-h-0 overflow-y-auto py-3 scrollbar-thin scrollbar-thumb-white/10 scrollbar-track-transparent">
          <AnimatePresence mode="wait">
            <TabsContent value="recording" key="recording-tab" forceMount className="mt-0 data-[state=inactive]:hidden">
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.15 }}
                className="space-y-3"
              >
                {/* Preview Window - Hero Card */}
                <div className="rounded-lg border border-border bg-card shadow-[var(--shadow-md)] overflow-hidden">
                  {screenStream ? (
                    <PreviewWindow
                      isWebcamOn={isWebcamOn}
                      webcamPosition={webcamPosition}
                      screenStream={screenStream}
                      webcamStream={webcamStream}
                      isRecording={isRecording}
                      isPaused={isPaused}
                      timer={timer}
                      sessionState={sessionState}
                      liveSampleCount={liveSampleCount}
                    />
                  ) : (
                    <div className="aspect-video w-full bg-secondary flex items-center justify-center">
                      <div className="flex flex-col items-center gap-3 text-muted-foreground">
                        <ComputerIcon className="h-12 w-12 opacity-30" />
                        <p className="text-sm font-medium">Select a screen source to preview</p>
                        <p className="text-xs opacity-50">Your recording preview will appear here</p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Recording Advanced Settings */}
                <div className={CARD}>
                  <div className="flex items-center gap-3 mb-3">
                  <ComputerScreenShareIcon className="h-4 w-4 text-primary shrink-0" />
                  <div>
                    <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground font-semibold">Recording Settings</p>
                    <p className="text-xs text-muted-foreground/60">Configure output quality and performance</p>
                  </div>
                </div>
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-sm text-foreground font-medium">Resolution</label>
                    <div className="flex rounded-lg border border-border bg-secondary p-0.5">
                      {(["1080p", "4K"] as const).map((opt) => (
                        <button
                          key={opt}
                          onClick={() => onResolutionChange(opt)}
                          className={cn(
                            "px-3 py-1 text-xs rounded-md transition-[color,background-color,box-shadow,transform] duration-150 ease-out font-medium active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                            resolution === opt ? "bg-card text-foreground shadow-[var(--shadow-sm)]" : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <label className="text-sm text-foreground font-medium">Frame Rate</label>
                    <div className="flex rounded-lg border border-border bg-secondary p-0.5">
                      {(["30", "60"]).map((fps) => (
                        <button
                          key={fps}
                          onClick={() => onFrameRateChange(fps)}
                          className={cn(
                            "px-3 py-1 text-xs rounded-md transition-[color,background-color,box-shadow,transform] duration-150 ease-out font-medium active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                            frameRate === fps ? "bg-card text-foreground shadow-[var(--shadow-sm)]" : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {fps} fps
                        </button>
                      ))}
                    </div>
                  </div>
                  {isNative && (
                    <div className="flex items-center justify-between">
                      <label className="text-sm text-foreground font-medium">Capture Mode</label>
                      <span className="text-sm text-muted-foreground font-mono">{captureMode ?? "Screen"}</span>
                    </div>
                  )}
                  </div>
                </div>

                {/* Webcam Layout */}
                <div className={CARD}>
                  <div className="flex items-center gap-3 mb-4">
                    <div className="h-8 w-8 rounded-lg bg-secondary border border-border flex items-center justify-center shrink-0">
                      <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5 text-emerald-600">
                        <rect x="1" y="3" width="14" height="10" rx="2" stroke="currentColor" strokeWidth="1.2" />
                        <circle cx="8" cy="8" r="2" fill="currentColor" opacity="0.8" />
                      </svg>
                    </div>
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground font-semibold">Webcam Layout</p>
                      <p className="text-xs text-muted-foreground/60">Position the webcam overlay</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(["corner", "side", "pip"] as const).map((pos) => (
                      <button
                        key={pos}
                        onClick={() => onWebcamPositionChange(pos)}
                        className={cn(
                          "flex flex-col items-center gap-1.5 p-3 rounded-lg border transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                          webcamPosition === pos
                            ? "border-primary/40 bg-primary/5"
                            : "border-border bg-secondary hover:border-primary/20"
                        )}
                      >
                        <div className="h-8 w-10 rounded border border-border bg-background relative flex items-center justify-center">
                          <div className={cn(
                            "rounded",
                            pos === "corner" ? "w-3 h-2.5 absolute bottom-0.5 right-0.5" :
                            pos === "side" ? "w-2.5 h-6 absolute right-0" :
                            "w-4 h-3 absolute bottom-0 left-1"
                          )} style={{ background: "var(--primary)" }} />
                        </div>
                        <span className="text-xs text-muted-foreground capitalize font-medium">{pos}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* System Info */}
                <div className={cn(CARD, "opacity-60")}>
                  <div className="space-y-2">
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Smart Zoom</span>
                      <span className={features.smartZoom ? "text-green-600 font-semibold" : "text-muted-foreground/50"}>
                        {features.smartZoom ? "Available" : "Unavailable"}
                      </span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Cursor Telemetry</span>
                      <span className={features.cursorTelemetry ? "text-green-600 font-semibold" : "text-muted-foreground/50"}>
                        {features.cursorTelemetry ? "Active" : "Inactive"}
                      </span>
                    </div>
                  </div>
                </div>
              </motion.div>
            </TabsContent>

            <TabsContent value="cursor" key="cursor-tab" forceMount className="mt-0 data-[state=inactive]:hidden">
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.15 }}
              >
                <CursorWorkspace
                  sourceMode={cursorSourceMode}
                  onSourceModeChange={onCursorSourceModeChange}
                  selectedPackId={selectedCursorPackId}
                  onSelectPack={onSelectCursorPack}
                  activePreset={cursorPreset}
                  onPresetChange={onCursorPresetChange}
                  onPackImported={onPackImported}
                  themeScale={themeScale}
                  onThemeScaleChange={onThemeScaleChange}
                  smoothCursorEnabled={smoothCursorEnabled}
                  onSmoothCursorChange={onSmoothCursorChange}
                  smoothingStrength={smoothingStrength}
                  onSmoothingStrengthChange={onSmoothingStrengthChange}
                />
              </motion.div>
            </TabsContent>

            <TabsContent value="effects" key="effects-tab" forceMount className="mt-0 data-[state=inactive]:hidden">
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.15 }}
              >
                <EffectsWorkspace />
              </motion.div>
            </TabsContent>

            <TabsContent value="export" key="export-tab" forceMount className="mt-0 data-[state=inactive]:hidden">
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.15 }}
              >
                <ExportWorkspace />
              </motion.div>
            </TabsContent>
          </AnimatePresence>
        </div>
      </Tabs>
    </div>
  );
}
