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
import { Monitor, Video, Mic, ScreenShare, CheckCircle2, Volume2 } from "lucide-react";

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
  screenStream?: MediaStream | null;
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
      className="w-full h-full object-contain bg-black"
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
  screenStream,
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
    <div className="rounded-2xl border border-border/50 bg-card/50 backdrop-blur-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-border/40">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Input Sources</p>
      </div>

      <div className="p-4 space-y-5">
        {/* Screen */}
        <SectionRow
          icon={<Monitor className="h-3.5 w-3.5 text-primary" />}
          label="Screen"
        >
          <button
            onClick={onSelectScreen}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border transition-all text-sm font-medium ${
              screenStream
                ? "bg-green-500/10 border-green-500/30 text-green-400 hover:bg-green-500/15"
                : "bg-secondary/40 border-border/40 text-muted-foreground hover:border-border hover:text-foreground"
            }`}
          >
            {screenStream ? (
              <>
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Screen selected — ready to record</span>
              </>
            ) : (
              <>
                <ScreenShare className="h-4 w-4 shrink-0 opacity-60" />
                <span>Click to choose screen or window</span>
              </>
            )}
          </button>
          {screenStream && (
            <div className="relative aspect-video w-full rounded-xl overflow-hidden border border-white/5 bg-black mt-2">
              <VideoPreview stream={screenStream} />
              <div className="absolute inset-x-0 bottom-0 py-1 px-2 bg-gradient-to-t from-black/60 to-transparent flex items-center justify-end">
                <span className="text-[10px] text-white/60 flex items-center gap-1">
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
          icon={<Video className="h-3.5 w-3.5 text-primary" />}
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
            <div className="relative aspect-video w-full rounded-xl overflow-hidden border border-white/5 bg-black">
              <WebcamPreview stream={webcamStream} />
              <div className="absolute inset-x-0 bottom-0 py-1 px-2 bg-gradient-to-t from-black/60 to-transparent flex items-center justify-end">
                <span className="text-[10px] text-white/60 flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse" />
                  Live
                </span>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 py-2 px-3 rounded-lg bg-secondary/30 text-xs text-muted-foreground border border-border/30">
              <Video className="h-3.5 w-3.5 opacity-40" />
              Camera disabled
            </div>
          )}
        </SectionRow>

        <div className="h-px bg-border/40" />

        {/* Microphone */}
        <SectionRow
          icon={<Mic className="h-3.5 w-3.5 text-primary" />}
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
                    <SelectItem key={d.deviceId || `mic-${i}`} value={d.deviceId || `mic-${i}`}>{d.label}</SelectItem>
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
            <Volume2 className="h-3 w-3 text-muted-foreground shrink-0" />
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
                    className={`flex-1 rounded-sm transition-all duration-75 ${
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

