import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  MonitorPlay,
  MousePointer2,
  Sparkles,
  Download,
  Monitor,
} from "lucide-react";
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
  disabled?: boolean;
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
};

const CARD = "rounded-2xl border border-white/8 bg-white/[0.04] p-4 backdrop-blur-sm";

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
  disabled,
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
}: RecordingWorkspaceProps) {
  const [activeTab, setActiveTab] = useState("cursor");

  return (
    <div className="flex flex-col h-full min-h-0">
      <Tabs value={activeTab} onValueChange={setActiveTab} className="flex flex-col flex-1 min-h-0">
        {/* Horizontal Navigation Tabs */}
        <div className="shrink-0 border-b border-white/5 pb-0">
          <TabsList className="h-10 p-0.5 bg-transparent border-0 gap-1 rounded-none">
            <TabsTrigger
              value="recording"
              className="h-9 text-xs px-4 rounded-lg data-[state=active]:bg-white/[0.08] data-[state=active]:text-white data-[state=active]:shadow-none font-medium transition-all duration-150"
            >
              <MonitorPlay className="h-3.5 w-3.5 mr-1.5" />
              Recording
            </TabsTrigger>
            <TabsTrigger
              value="cursor"
              className="h-9 text-xs px-4 rounded-lg data-[state=active]:bg-white/[0.08] data-[state=active]:text-white data-[state=active]:shadow-none font-medium transition-all duration-150"
            >
              <MousePointer2 className="h-3.5 w-3.5 mr-1.5" />
              Cursor
            </TabsTrigger>
            <TabsTrigger
              value="effects"
              className="h-9 text-xs px-4 rounded-lg data-[state=active]:bg-white/[0.08] data-[state=active]:text-white data-[state=active]:shadow-none font-medium transition-all duration-150"
            >
              <Sparkles className="h-3.5 w-3.5 mr-1.5" />
              Effects
            </TabsTrigger>
            <TabsTrigger
              value="export"
              className="h-9 text-xs px-4 rounded-lg data-[state=active]:bg-white/[0.08] data-[state=active]:text-white data-[state=active]:shadow-none font-medium transition-all duration-150"
            >
              <Download className="h-3.5 w-3.5 mr-1.5" />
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
                {/* Preview Window */}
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
                  <div className="aspect-video w-full rounded-2xl border border-white/8 bg-black/80 flex items-center justify-center">
                    <div className="flex flex-col items-center gap-2 text-white/25">
                      <Monitor className="h-10 w-10" />
                      <p className="text-xs">Select a screen source to preview</p>
                    </div>
                  </div>
                )}

                {/* Recording Advanced Settings */}
                <div className={CARD}>
                  <div className="flex items-center gap-3 mb-3">
                    <MonitorPlay className="h-4 w-4 text-lime-400 shrink-0" />
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.22em] text-white/45">Recording Settings</p>
                      <p className="text-xs text-white/55">Configure output quality and performance</p>
                    </div>
                  </div>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="text-xs text-white/60">Resolution</label>
                      <div className="flex rounded-lg border border-white/8 bg-white/[0.03] p-0.5">
                        {(["1080p", "4K"] as const).map((opt) => (
                          <button
                            key={opt}
                            onClick={() => onResolutionChange(opt)}
                            className={cn(
                              "px-3 py-1 text-xs rounded-md transition-all",
                              resolution === opt ? "bg-white/[0.12] text-white" : "text-white/40 hover:text-white/70"
                            )}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <label className="text-xs text-white/60">Frame Rate</label>
                      <div className="flex rounded-lg border border-white/8 bg-white/[0.03] p-0.5">
                        {(["30", "60"]).map((fps) => (
                          <button
                            key={fps}
                            onClick={() => onFrameRateChange(fps)}
                            className={cn(
                              "px-3 py-1 text-xs rounded-md transition-all",
                              frameRate === fps ? "bg-white/[0.12] text-white" : "text-white/40 hover:text-white/70"
                            )}
                          >
                            {fps} fps
                          </button>
                        ))}
                      </div>
                    </div>
                    {isNative && (
                      <div className="flex items-center justify-between">
                        <label className="text-xs text-white/60">Capture Mode</label>
                        <span className="text-xs text-white/40 font-mono">{captureMode ?? "Screen"}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Webcam Layout */}
                <div className={CARD}>
                  <div className="flex items-center gap-3 mb-3">
                    <div className="h-5 w-5 rounded-lg bg-white/[0.06] border border-white/8 flex items-center justify-center shrink-0">
                      <svg viewBox="0 0 16 16" fill="none" className="h-3 w-3 text-emerald-400">
                        <rect x="1" y="3" width="14" height="10" rx="2" stroke="currentColor" strokeWidth="1.2" />
                        <circle cx="8" cy="8" r="2" fill="currentColor" opacity="0.8" />
                      </svg>
                    </div>
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.22em] text-white/45">Webcam Layout</p>
                      <p className="text-xs text-white/55">Position the webcam overlay</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(["corner", "side", "pip"] as const).map((pos) => (
                      <button
                        key={pos}
                        onClick={() => onWebcamPositionChange(pos)}
                        className={cn(
                          "flex flex-col items-center gap-1.5 p-3 rounded-xl border transition-all",
                          webcamPosition === pos
                            ? "border-lime-500/40 bg-lime-500/[0.08]"
                            : "border-white/8 bg-white/[0.02] hover:border-white/15"
                        )}
                      >
                        <div className="h-8 w-10 rounded border border-white/10 bg-white/[0.03] relative flex items-center justify-center">
                          <div className={cn(
                            "rounded",
                            pos === "corner" ? "w-3 h-2.5 absolute bottom-0.5 right-0.5" :
                            pos === "side" ? "w-2.5 h-6 absolute right-0" :
                            "w-4 h-3 absolute bottom-0 left-1"
                          )} style={{ background: "rgba(139,92,246,0.4)" }} />
                        </div>
                        <span className="text-[10px] text-white/50 capitalize">{pos}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* System Info (read-only) */}
                <div className={cn(CARD, "opacity-60")}>
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-[10px]">
                      <span className="text-white/40">Smart Zoom</span>
                      <span className={features.smartZoom ? "text-green-400" : "text-white/25"}>
                        {features.smartZoom ? "Available" : "Unavailable"}
                      </span>
                    </div>
                    <div className="flex justify-between text-[10px]">
                      <span className="text-white/40">Cursor Telemetry</span>
                      <span className={features.cursorTelemetry ? "text-green-400" : "text-white/25"}>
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
