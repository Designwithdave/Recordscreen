import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ComputerIcon, Mic01Icon, Video01Icon, ComputerScreenShareIcon, CropIcon, ArrowDown01Icon, SparklesIcon, VolumeHighIcon, Settings02Icon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import type { RegionBounds } from "@/hooks/useHybridRecorder";
import SceneListPanel from "./SceneListPanel";
import SceneInspector from "./SceneInspector";
import type { Scene } from "@/types/scene";
import { useSceneStore } from "@/state/sceneStore";
import ZoomPresetSelector from "./ZoomPresetSelector";
import type { ZoomPresetId } from "@/zoom-engine";

type RecordingSetupPanelProps = {
  selectedScreen: string;
  onScreenChange: (v: string) => void;
  selectedMic: string;
  onMicChange: (v: string) => void;
  isWebcamOn: boolean;
  onWebcamToggle: (checked: boolean) => void;
  audioLevel: number;
  onSelectScreen: () => void;
  onSelectRegion: () => void;
  screenStream: MediaStream | null | undefined;
  regionBounds: RegionBounds | null;
  backgroundBlur: boolean;
  onBlurToggle: (enabled: boolean) => void;
  isBlurReady: boolean;
  webcamStream: MediaStream | null | undefined;
  isDisabled: boolean;
  onRecord: () => void;
  onMinimizeToFloating: () => void;
  onOpenSettings: () => void;
  onActivateScene?: (scene: Scene) => void;
  onSelectSceneSource?: (sceneId: string) => void;
  isRecording?: boolean;
  zoomPreset: ZoomPresetId;
  onZoomPresetChange: (value: ZoomPresetId) => void;
  className?: string;
};

const cardBase =
  "rounded-2xl border border-border/8 bg-secondary p-3 backdrop-blur-sm transition-[background-color,border-color,box-shadow,opacity] duration-200 ease-out";

const cardIcon =
  "h-7 w-7 rounded-lg bg-accent border border-border/8 flex items-center justify-center shrink-0";

export default function RecordingSetupPanel({
  selectedScreen,
  selectedMic,
  onMicChange,
  isWebcamOn,
  onWebcamToggle,
  audioLevel,
  onSelectScreen,
  onSelectRegion,
  screenStream,
  regionBounds,
  backgroundBlur,
  onBlurToggle,
  isBlurReady,
  webcamStream,
  isDisabled,
  onRecord,
  onMinimizeToFloating,
  onOpenSettings,
  onActivateScene,
  onSelectSceneSource,
  isRecording,
  zoomPreset,
  onZoomPresetChange,
  className,
}: RecordingSetupPanelProps) {
  const hasSource = !!screenStream;
  const hasRegion = !!regionBounds;
  const selectedSceneId = useSceneStore((s) => s.selectedSceneId);
  const selectScene = useSceneStore((s) => s.selectScene);

  return (
    <div className={cn("space-y-2.5", className)}>
      {/* Recording Actions — always visible */}
      <div className="flex items-center gap-2">
        <Button onClick={onRecord} className="flex-1 h-10 rounded-xl text-sm font-semibold">
          Start Recording
        </Button>
        <Button
          variant="outline"
          onClick={onMinimizeToFloating}
          className="h-10 rounded-xl text-xs"
        >
          Floating
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={onOpenSettings}
          className="h-10 w-10 rounded-xl"
          title="Settings"
        >
          <Settings02Icon className="h-4 w-4" />
        </Button>
      </div>
      <ZoomPresetSelector value={zoomPreset} onChange={onZoomPresetChange} isDisabled={isDisabled} />

      <motion.div
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.15 }}
        className="space-y-2.5"
      >
        {/* Screen Source Card */}
        <div className={cn(cardBase, isDisabled && "pointer-events-none opacity-50")}>
          <div className="flex items-center gap-2.5">
            <div className={cardIcon}>
              <ComputerIcon className="h-3.5 w-3.5 text-lime-400" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[11px] uppercase tracking-[0.16em] text-foreground/55">Screen Source</p>
              <p className="text-xs font-medium text-foreground/80 truncate">
                {hasRegion ? "Region capture" : hasSource ? "Screen source active" : "Select a source"}
              </p>
              {hasRegion && regionBounds && (
                <p className="text-[10px] text-lime-400/70 font-mono mt-0.5">
                  {Math.round(regionBounds.width)}×{Math.round(regionBounds.height)}
                </p>
              )}
            </div>
          </div>
          <div className="mt-2 flex gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              onClick={onSelectScreen}
              className="flex-1 h-8 rounded-lg text-xs bg-secondary border border-border/8 hover:bg-accent"
            >
              <ComputerScreenShareIcon className="h-3 w-3 mr-1" />
              Choose Source
              <ArrowDown01Icon className="h-2.5 w-2.5 ml-0.5 opacity-50" />
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={onSelectRegion}
              className={cn(
                "h-8 rounded-lg text-xs bg-secondary border border-border/8 hover:bg-accent",
                hasRegion && "border-lime-500/30 bg-lime-500/10 text-lime-300"
              )}
            >
              <CropIcon className="h-3 w-3 mr-1" />
              Region
            </Button>
          </div>
        </div>

        {/* Audio Card */}
        <div className={cn(cardBase, isDisabled && "pointer-events-none opacity-50")}>
          <div className="flex items-center gap-2.5">
            <div className={cardIcon}>
              <Mic01Icon className="h-3.5 w-3.5 text-blue-400" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[11px] uppercase tracking-[0.16em] text-foreground/55">Audio</p>
              <p className="text-xs font-medium text-foreground/80 truncate">
                {selectedMic === "none" ? "No audio" : selectedMic === "default" ? "Default Microphone" : selectedMic}
              </p>
            </div>
          </div>
          <div className="mt-2 space-y-1.5">
            <Select value={selectedMic} onValueChange={onMicChange} disabled={isDisabled}>
              <SelectTrigger className="h-8 text-xs bg-secondary border-border/8 hover:border-border/15">
                <SelectValue placeholder="Select microphone" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="default">Default Microphone</SelectItem>
                <SelectItem value="none">No Audio</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex items-center gap-1.5">
              <VolumeHighIcon className="h-2.5 w-2.5 text-foreground/30 shrink-0" />
              <div className="flex-1 flex gap-px h-2 items-end">
                {Array.from({ length: 16 }).map((_, i) => {
                  const threshold = (i / 16) * 100;
                  const active = threshold < audioLevel;
                  return (
                    <div
                      key={i}
                      className={`flex-1 rounded-sm transition-colors duration-75 ease-out ${
                        active ? (i < 11 ? "bg-green-500" : i < 13 ? "bg-yellow-500" : "bg-red-500") : "bg-white/10"
                      }`}
                      style={{ height: `${30 + (i / 16) * 70}%` }}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Camera Card */}
        <div className={cn(cardBase, isDisabled && "pointer-events-none opacity-50")}>
          <div className="flex items-center gap-2.5">
            <div className={cardIcon}>
              <Video01Icon className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[11px] uppercase tracking-[0.16em] text-foreground/55">Camera</p>
              <p className="text-xs font-medium text-foreground/80">
                {isWebcamOn ? "Enabled" : "Disabled"}
              </p>
            </div>
            <Switch checked={isWebcamOn} onCheckedChange={onWebcamToggle} disabled={isDisabled} />
          </div>
          {isWebcamOn && (
            <div className="mt-2 flex items-center justify-between bg-secondary rounded-lg px-2.5 py-1.5 border border-border/5">
              <div className="flex items-center gap-1">
                <SparklesIcon className="h-2.5 w-2.5 text-lime-400" />
                <span className="text-xs text-foreground/70">Background Blur</span>
                {backgroundBlur && !isBlurReady && (
                  <span className="text-[10px] text-lime-400/80 animate-pulse">loading…</span>
                )}
                {backgroundBlur && isBlurReady && (
                  <span className="text-[10px] text-green-400/90">active</span>
                )}
              </div>
              <Switch
                checked={backgroundBlur}
                onCheckedChange={onBlurToggle}
                className="scale-75 data-[state=checked]:bg-lime-500"
                disabled={isDisabled}
              />
            </div>
          )}
        </div>

        {/* Recording Status Preview (compact) */}
        {isDisabled && (
          <div className={cn(cardBase, "space-y-1.5")}>
            <div className="flex items-center gap-2">
              <div className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse" />
              <p className="text-[10px] uppercase tracking-[0.2em] text-red-400/70">Preparing</p>
            </div>
            <p className="text-2xl font-mono font-semibold tabular-nums text-foreground/60">00:00</p>
            <p className="text-[10px] text-foreground/25">No Preview</p>
          </div>
        )}

        {/* Camera Preview */}
        {webcamStream && isWebcamOn && !isDisabled && (
          <div className={cn(cardBase, "relative aspect-video overflow-hidden p-0")}>
            <video
              autoPlay
              playsInline
              muted
              ref={(el) => {
                if (el) {
                  el.srcObject = webcamStream;
                  el.play().catch(() => {});
                }
              }}
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-x-0 bottom-0 py-1 px-2 bg-gradient-to-t from-black/60 to-transparent">
              <span className="text-[9px] text-foreground/60 flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse" />
                Camera preview
              </span>
            </div>
          </div>
        )}

        {/* Scene Management */}
        <div className={cn(cardBase, "p-2")}>
          <SceneListPanel
            isRecording={!!isRecording}
            onActivateScene={onActivateScene ?? (() => {})}
            onSelectSource={onSelectSceneSource ?? (() => {})}
            previewStream={screenStream}
            isDisabled={isDisabled}
          />
        </div>

        {/* Scene Inspector */}
        <SceneInspector
          open={!!selectedSceneId}
          onClose={() => selectScene(null)}
          isDisabled={isDisabled}
        />
      </motion.div>
    </div>
  );
}
