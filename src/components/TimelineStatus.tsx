import { cn } from "@/lib/utils";

export type TimelineStatusProps = {
  currentTime: string;
  duration: string;
  className?: string;
};

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export default function TimelineStatus({ currentTime, duration, className }: TimelineStatusProps) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-xl border border-black/10 bg-background/[0.02] px-4 py-2 dark:border-border/10 dark:bg-secondary",
        className,
      )}
    >
      <div className={cn("text-[10px] uppercase tracking-[0.15em] font-semibold", "text-foreground/35")}>
        Timeline
      </div>
      <div className={cn("font-mono text-sm font-semibold tabular-nums", "text-foreground/90")}>
        {currentTime} / {duration}
      </div>
    </div>
  );
}
