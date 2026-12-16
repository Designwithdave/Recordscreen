import { LockIcon } from "hugeicons-react";
import { cameraLayoutLabel } from "@/lib/cameraLayouts";
import { useRecordingLayoutStore } from "@/state/recordingLayoutStore";
import type { RegionBounds } from "@/hooks/useHybridRecorder";
import {
  formatBitrate,
  formatDimensions,
  getContainer,
  type ResolvedCaptureProfile,
} from "@/lib/captureSettings";

type RecordingMetadataCardProps = {
  selectedScreen: string;
  selectedMic: string;
  isWebcamOn: boolean;
  /** Resolved against the live source, so nothing here is a guess. */
  captureProfile: ResolvedCaptureProfile;
  isNative: boolean;
  regionBounds: RegionBounds | null;
};

export default function RecordingMetadataCard({
  selectedScreen,
  selectedMic,
  isWebcamOn,
  captureProfile,
  isNative,
  regionBounds,
}: RecordingMetadataCardProps) {
  const cameraLayout = useRecordingLayoutStore((state) => state.layout);
  const items: [string, string][] = [
    ["Source", regionBounds ? "Region capture" : `Screen ${selectedScreen}`],
    ["Microphone", selectedMic === "none" ? "No audio" : selectedMic],
    ["Camera", isWebcamOn ? `On · ${cameraLayoutLabel(cameraLayout)}` : "Off"],
    ["Resolution", formatDimensions(captureProfile.outputWidth, captureProfile.outputHeight)],
    ["Frame rate", `${captureProfile.frameRate} fps`],
    ["Video bitrate", formatBitrate(captureProfile.videoBitrate)],
    ["Format", getContainer(captureProfile.container).label],
    ["Mode", isNative ? "Native Windows" : "Browser fallback"],
  ];

  return (
    <div className="rounded-2xl border border-border/8 bg-secondary p-3 backdrop-blur-sm">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-foreground/40">
        <LockIcon className="h-3 w-3" />
        Locked setup
      </div>
      <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
        {items.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border/5 bg-background/10 px-2.5 py-2">
            <p className="text-[9px] uppercase tracking-[0.2em] text-foreground/30">{label}</p>
            <p className="mt-0.5 truncate text-[11px] font-medium text-foreground/75">{value}</p>
          </div>
        ))}
      </div>
      <p className="mt-2.5 text-[10px] text-foreground/35 leading-relaxed">
        Source, audio, and layout controls are locked while recording.
      </p>
    </div>
  );
}
