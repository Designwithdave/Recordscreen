import { cn } from "@/lib/utils";

export type TimelineStatusProps = {
  currentTime: string;
  duration: string;
  isDark: boolean;
  className?: string;
};

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export default function TimelineStatus({ currentTime, duration, isDark, className }: TimelineStatusProps) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-xl border px-4 py-2",
        isDark ? "border-white/10 bg-white/[0.03]" : "border-black/10 bg-black/[0.02]",
        className,
      )}
    >
      <div className={cn("text-[10px] uppercase tracking-[0.15em] font-semibold", isDark ? "text-white/35" : "text-black/35")}>
        Timeline
      </div>
      <div className={cn("font-mono text-sm font-semibold tabular-nums", isDark ? "text-white/86" : "text-black/78")}>
        {currentTime} / {duration}
      </div>
    </div>
  );
}
