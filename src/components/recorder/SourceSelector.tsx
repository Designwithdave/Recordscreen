import React, { useEffect, useRef, useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { ComputerIcon, Video01Icon, Mic01Icon, ComputerScreenShareIcon, CheckmarkCircle02Icon, VolumeHighIcon, CropIcon, SparklesIcon, ArrowDown01Icon } from "hugeicons-react";
import type { RegionBounds } from "@/hooks/useHybridRecorder";
import { cn } from "@/lib/utils";

interface MediaDeviceOption {
  deviceId: string;
  label: string;
}

interface SourceSelectorProps {
  selectedScreen: string;
  onScreenChange: (value: string) => void;
  isWebcamOn: boolean;
  onWebcamToggle: (checked: boolean) => void;
  selectedMic: string;
  onMicChange: (value: string) => void;
  audioLevel?: number; // 0-100
  webcamStream?: MediaStream | null;
  onSelectScreen?: () => void;
  /** Called when the user wants to drag-select a region */
  onSelectRegion?: () => void;
  screenStream?: MediaStream | null;
  /** Non-null when a region has been selected */
  regionBounds?: RegionBounds | null;
  /** Whether AI background blur is enabled */
  backgroundBlur?: boolean;
  /** Called when user toggles background blur */
  onBlurToggle?: (enabled: boolean) => void;
  /** True while the segmentation model is loading */
  isBlurReady?: boolean;
  /** Locks interactive source controls while recording is active. */
  disabled?: boolean;
}

const WebcamPreview = ({ stream }: { stream: MediaStream | null | undefined }) => {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (stream) {
      video.srcObject = stream;
      video.play().catch(() => {});
    } else {
      video.srcObject = null;
    }
  }, [stream]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted
      className="w-full h-full object-cover"
    />
  );
};

const VideoPreview = ({ stream }: { stream: MediaStream | null | undefined }) => {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (stream) {
      video.srcObject = stream;
      video.play().catch(() => {});
    } else {
      video.srcObject = null;
    }
  }, [stream]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted
      className="w-full h-full object-contain bg-background"
    />
  );
};

const SectionRow = ({
  icon,
  label,
  children,
  action,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) => (
  <div className="space-y-2.5">
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        <div className="h-6 w-6 rounded-md bg-primary/10 flex items-center justify-center">
          {icon}
        </div>
        <Label className="text-sm font-medium text-foreground/90">{label}</Label>
      </div>
      {action}
    </div>
    {children}
  </div>
);

const SourceSelector = ({
  selectedScreen,
  onScreenChange,
  isWebcamOn,
  onWebcamToggle,
  selectedMic,
  onMicChange,
  audioLevel = 0,
  webcamStream,
  onSelectScreen,
  onSelectRegion,
  screenStream,
  regionBounds,
  backgroundBlur = false,
  onBlurToggle,
  isBlurReady = false,
  disabled = false,
}: SourceSelectorProps) => {
  const [micDevices, setMicDevices] = useState<MediaDeviceOption[]>([]);
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceOption[]>([]);

  // Enumerate real media devices
  useEffect(() => {
    const enumerate = async () => {
      try {
        // Request permission to see device labels
        await navigator.mediaDevices.getUserMedia({ audio: true }).then(s => s.getTracks().forEach(t => t.stop())).catch(() => {});
        const devices = await navigator.mediaDevices.enumerateDevices();
        const mics = devices
          .filter(d => d.kind === "audioinput")
          .map(d => ({ deviceId: d.deviceId, label: d.label || `Microphone ${d.deviceId.slice(0, 4)}` }));
        const cameras = devices
          .filter(d => d.kind === "videoinput")
          .map(d => ({ deviceId: d.deviceId, label: d.label || `Camera ${d.deviceId.slice(0, 4)}` }));
        if (mics.length > 0) setMicDevices(mics);
        if (cameras.length > 0) setCameraDevices(cameras);
      } catch {
        // Permissions not granted yet — use defaults
      }
    };
    enumerate();
    navigator.mediaDevices.addEventListener("devicechange", enumerate);
    return () => navigator.mediaDevices.removeEventListener("devicechange", enumerate);
  }, []);

  return (
    <div
      className={cn(
        "rounded-2xl overflow-hidden backdrop-blur-sm transition-[background-color,border-color,box-shadow,opacity] duration-300 ease-out",
        disabled && "pointer-events-none opacity-50 saturate-50"
      )}
      style={{
        background: "linear-gradient(145deg, rgba(28,24,56,0.97) 0%, rgba(20,16,44,0.98) 50%, rgba(14,11,32,1) 100%)",
        border: "1px solid rgba(139,92,246,0.18)",
        boxShadow: "0 20px 48px rgba(0,0,0,0.4), 0 0 0 1px rgba(255,255,255,0.02), inset 0 1px 0 rgba(255,255,255,0.06)",
      }}
    >
      <div
        className="px-4 py-3 flex items-center gap-2"
        style={{
          borderBottom: "1px solid rgba(255,255,255,0.06)",
          background: "linear-gradient(90deg, rgba(139,92,246,0.06), transparent)",
        }}
      >
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground/70">Input Sources</p>
      </div>

      <div className="p-4 space-y-5">
        {disabled && (
          <div className="flex items-center justify-between rounded-xl border border-border/8 bg-secondary px-3 py-2 text-xs text-foreground/55">
            <span>Source controls locked while recording</span>
            <span className="font-medium text-red-300/80">Live session</span>
          </div>
        )}

        {/* Screen */}
        <SectionRow
          icon={<ComputerIcon className="h-3.5 w-3.5 text-primary" />}
          label="Screen"
        >
          {/* Segmented control: Full Screen | Region */}
          <div
            className="flex p-1 rounded-xl gap-1"
            style={{
              background: "rgba(0,0,0,0.3)",
              border: "1px solid rgba(255,255,255,0.08)",
              boxShadow: "inset 0 1px 3px rgba(0,0,0,0.4)",
            }}
          >
            <button
              onClick={onSelectScreen}
              className={`relative flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                screenStream && !regionBounds
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground/70"
              }`}
              style={
                screenStream && !regionBounds
                  ? {
                      background: "linear-gradient(135deg, rgba(139,92,246,0.45) 0%, rgba(99,60,220,0.35) 50%, rgba(59,130,246,0.28) 100%)",
                      border: "1px solid rgba(139,92,246,0.5)",
                      boxShadow: "0 0 16px rgba(139,92,246,0.25), 0 2px 8px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.1)",
                    }
                  : {
                      border: "1px solid transparent",
                    }
              }
            >
              {screenStream && !regionBounds ? (
                <CheckmarkCircle02Icon className="h-3.5 w-3.5 shrink-0 text-lime-300" />
              ) : (
                <ComputerScreenShareIcon className="h-3.5 w-3.5 shrink-0 opacity-40" />
              )}
              <span className="truncate">{screenStream && !regionBounds ? "Source selected" : "Choose Source"}</span>
              <ArrowDown01Icon className="h-3 w-3 shrink-0 opacity-50 ml-auto" />
            </button>

            <button
              onClick={onSelectRegion}
              className={`relative flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                regionBounds
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground/70"
              }`}
              style={
                regionBounds
                  ? {
                      background: "linear-gradient(135deg, rgba(139,92,246,0.45) 0%, rgba(99,60,220,0.35) 50%, rgba(59,130,246,0.28) 100%)",
                      border: "1px solid rgba(139,92,246,0.5)",
                      boxShadow: "0 0 16px rgba(139,92,246,0.25), 0 2px 8px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.1)",
                    }
                  : {
                      border: "1px solid transparent",
                    }
              }
            >
              {regionBounds ? (
                <CheckmarkCircle02Icon className="h-3.5 w-3.5 shrink-0 text-lime-300" />
              ) : (
                <CropIcon className="h-3.5 w-3.5 shrink-0 opacity-40" />
              )}
              <span>Region</span>
            </button>
          </div>

          {/* Region badge */}
          {regionBounds && (
            <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-lime-500/10 border border-lime-500/20 text-xs text-lime-400 font-mono">
              <CropIcon className="h-3 w-3 shrink-0" />
              <span>
                {Math.round(regionBounds.width)} × {Math.round(regionBounds.height)}
                {" "}at ({Math.round(regionBounds.x)}, {Math.round(regionBounds.y)})
              </span>
            </div>
          )}

          {screenStream && (
            <div className="relative aspect-video w-full rounded-xl overflow-hidden border border-border/5 bg-background mt-2">
              <VideoPreview stream={screenStream} />
              {regionBounds && (
                <div
                  className="absolute border-2 border-lime-400/80 rounded-sm pointer-events-none"
                  style={{
                    // Scale the region indicator relative to the preview dimensions
                    left: `${(regionBounds.x / (window.screen.width || 1920)) * 100}%`,
                    top: `${(regionBounds.y / (window.screen.height || 1080)) * 100}%`,
                    width: `${(regionBounds.width / (window.screen.width || 1920)) * 100}%`,
                    height: `${(regionBounds.height / (window.screen.height || 1080)) * 100}%`,
                    boxShadow: "inset 0 0 0 1px rgba(163,230,53,0.3)",
                  }}
                />
              )}
              <div className="absolute inset-x-0 bottom-0 py-1 px-2 bg-gradient-to-t from-black/60 to-transparent flex items-center justify-end">
                <span className="text-[10px] text-foreground/60 flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-blue-400 animate-pulse" />
                  Preview
                </span>
              </div>
            </div>
          )}
        </SectionRow>

        <div className="h-px bg-border/40" />

        {/* Webcam */}
        <SectionRow
          icon={<Video01Icon className="h-3.5 w-3.5 text-primary" />}
          label="Camera"
          action={
            <Switch
              checked={isWebcamOn}
              onCheckedChange={onWebcamToggle}
              className="scale-90"
            />
          }
        >
          {isWebcamOn ? (
            <div className="relative aspect-video w-full rounded-xl overflow-hidden border border-border/5 bg-background">
              <WebcamPreview stream={webcamStream} />
              <div className="absolute inset-x-0 bottom-0 py-1 px-2 bg-gradient-to-t from-black/60 to-transparent flex items-center justify-end">
                <span className="text-[10px] text-foreground/60 flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse" />
                  Live
                </span>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 py-2 px-3 rounded-lg bg-secondary/30 text-xs text-muted-foreground border border-border/30">
              <Video01Icon className="h-3.5 w-3.5 opacity-40" />
              Camera disabled
            </div>
          )}

          {/* Background blur toggle — shown when webcam is on */}
          {isWebcamOn && (
            <div className="flex items-center justify-between mt-2 px-1">
              <div className="flex items-center gap-1.5">
                <SparklesIcon className="h-3 w-3 text-lime-400" />
                <span className="text-[11px] text-muted-foreground">
                  Background Blur
                  {backgroundBlur && !isBlurReady && (
                    <span className="ml-1.5 text-[10px] text-lime-400/70 animate-pulse">loading…</span>
                  )}
                  {backgroundBlur && isBlurReady && (
                    <span className="ml-1.5 text-[10px] text-green-400/80">● active</span>
                  )}
                </span>
              </div>
              <Switch
                checked={backgroundBlur}
                onCheckedChange={onBlurToggle}
                className="scale-75 data-[state=checked]:bg-lime-500"
              />
            </div>
          )}
        </SectionRow>

        <div className="h-px bg-border/40" />

        {/* Microphone */}
        <SectionRow
          icon={<Mic01Icon className="h-3.5 w-3.5 text-primary" />}
          label="Microphone"
        >
          <Select value={selectedMic} onValueChange={onMicChange}>
            <SelectTrigger className="h-9 text-sm bg-secondary/40 border-border/40 hover:border-border focus:ring-1 focus:ring-primary/30">
              <SelectValue placeholder="Select microphone" />
            </SelectTrigger>
            <SelectContent>
              {micDevices.length > 0 ? (
                <>
                  {micDevices.filter(d => d.deviceId !== "").map((d, i) => (
                    <SelectItem key={d.deviceId || `Mic01Icon-${i}`} value={d.deviceId || `Mic01Icon-${i}`}>{d.label}</SelectItem>
                  ))}
                  <SelectItem value="none">No Audio</SelectItem>
                </>
              ) : (
                <>
                  <SelectItem value="default">Default Microphone</SelectItem>
                  <SelectItem value="none">No Audio</SelectItem>
                </>
              )}
            </SelectContent>
          </Select>

          {/* Audio level meter */}
          <div className="flex items-center gap-2 mt-2">
            <VolumeHighIcon className="h-3 w-3 text-muted-foreground shrink-0" />
            <div className="flex-1 flex gap-px h-3 items-end">
              {Array.from({ length: 24 }).map((_, i) => {
                const threshold = (i / 24) * 100;
                const active = threshold < audioLevel;
                const color = i < 16
                  ? "bg-green-500"
                  : i < 21
                  ? "bg-yellow-500"
                  : "bg-red-500";
                return (
                  <div
                    key={i}
                    className={`flex-1 rounded-sm transition-colors duration-75 ease-out ${
                      active ? color : "bg-secondary"
                    }`}
                    style={{ height: `${40 + (i / 24) * 60}%` }}
                  />
                );
              })}
            </div>
          </div>
        </SectionRow>
      </div>
    </div>
  );
};

export default SourceSelector;
