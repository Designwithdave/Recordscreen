import { memo } from "react";

interface ClipBarProps {
  duration: number;
}

function formatClipDuration(duration: number): string {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const minutes = Math.floor(safeDuration / 60);
  const seconds = Math.floor(safeDuration % 60);
  const hours = Math.floor(minutes / 60);

  if (hours > 0) {
    return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
  }

  return `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
}

function ClipBar({ duration }: ClipBarProps) {
  return (
    <div
      className="relative flex h-9 w-full items-center justify-center overflow-hidden border border-border/10 px-[6px] text-center text-foreground shadow-[inset_0_1px_2px_rgba(255,255,255,0.2)]"
      style={{
        background: "linear-gradient(180deg, #4ade80, #22c55e)",
        borderRadius: 0,
      }}
    >
      <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(255,255,255,0.14),transparent_42%,rgba(255,255,255,0.06)_72%,transparent)] opacity-80" />
      <div className="relative flex flex-col items-center leading-[1.05]">
        <div className="text-xs font-medium tracking-[0.12em] text-foreground/70">
          Clip
        </div>
        <div className="text-sm font-semibold text-foreground">
          {formatClipDuration(duration)}
        </div>
      </div>
    </div>
  );
}

export default memo(ClipBar);
