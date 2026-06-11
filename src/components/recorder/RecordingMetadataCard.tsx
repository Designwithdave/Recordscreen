import { Lock } from "lucide-react";
import type { RegionBounds } from "@/hooks/useHybridRecorder";

type RecordingMetadataCardProps = {
  selectedScreen: string;
  selectedMic: string;
  isWebcamOn: boolean;
  webcamPosition: "corner" | "side" | "pip";
  resolution: string;
  safeFrameRate: number;
  isNative: boolean;
  regionBounds: RegionBounds | null;
};

export default function RecordingMetadataCard({
  selectedScreen,
  selectedMic,
  isWebcamOn,
  webcamPosition,
  resolution,
  safeFrameRate,
  isNative,
  regionBounds,
}: RecordingMetadataCardProps) {
  const items: [string, string][] = [
    ["Source", regionBounds ? "Region capture" : `Screen ${selectedScreen}`],
    ["Microphone", selectedMic === "none" ? "No audio" : selectedMic],
    ["Camera", isWebcamOn ? `On · ${webcamPosition}` : "Off"],
    ["Resolution", resolution],
    ["Frame rate", `${safeFrameRate} fps`],
    ["Mode", isNative ? "Native Windows" : "Browser fallback"],
  ];

  return (
    <div className="rounded-2xl border border-white/8 bg-white/[0.03] p-3 backdrop-blur-sm">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/40">
        <Lock className="h-3 w-3" />
        Locked setup
      </div>
      <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
        {items.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-white/5 bg-black/10 px-2.5 py-2">
            <p className="text-[9px] uppercase tracking-[0.2em] text-white/30">{label}</p>
            <p className="mt-0.5 truncate text-[11px] font-medium text-white/75">{value}</p>
          </div>
        ))}
      </div>
      <p className="mt-2.5 text-[10px] text-white/35 leading-relaxed">
        Source, audio, and layout controls are locked while recording.
      </p>
    </div>
  );
}
