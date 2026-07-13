import { memo, useMemo } from "react";

interface TimeScaleProps {
  duration: number;
  zoom: number;
  autoZoom: boolean;
  containerWidth: number;
}

function formatTickLabel(seconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safeSeconds / 60);
  const remainder = safeSeconds % 60;
  return `${minutes}:${remainder.toString().padStart(2, "0")}`;
}

function TimeScale({
  duration,
  zoom,
  autoZoom,
  containerWidth,
}: TimeScaleProps) {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 1;
  const resolvedContainerWidth = Math.max(1, containerWidth);

  const majorTicks = useMemo(() => {
    const spacing = autoZoom
      ? resolvedContainerWidth / safeDuration
      : 30 * zoom;
    const visibleSeconds = Math.max(
      5,
      Math.min(safeDuration, resolvedContainerWidth / Math.max(1, spacing)),
    );

    const nextMajorTicks: Array<{ left: number; label: string }> = [];
    for (let second = 5; second <= visibleSeconds + 0.001; second += 5) {
      const left = Math.min(
        resolvedContainerWidth,
        second * spacing,
      );

      nextMajorTicks.push({
        left,
        label: formatTickLabel(second),
      });
    }

    if (nextMajorTicks.length === 0) {
      nextMajorTicks.push({
        left: Math.min(resolvedContainerWidth, spacing * Math.min(5, safeDuration)),
        label: formatTickLabel(Math.min(5, safeDuration)),
      });
    }

    return nextMajorTicks;
  }, [autoZoom, resolvedContainerWidth, safeDuration, zoom]);

  return (
    <div className="relative h-6 overflow-hidden rounded-xl border border-border/8 bg-secondary px-2">
      <div className="absolute inset-x-2 top-1/2 h-px -translate-y-1/2 bg-white/10" />
      <div className="absolute inset-x-2 inset-y-0 transition-all duration-300">
        <div
          className="absolute top-[2px] flex flex-col items-center gap-1"
          style={{ left: 0 }}
        >
          <span className="text-[11px] font-medium tabular-nums text-foreground/60">
            0:00
          </span>
          <span className="h-2.5 w-px bg-white/45" />
        </div>
        {majorTicks.map((tick, index) => (
          <div
            key={`major-${tick.left}`}
            className="absolute top-[2px] flex flex-col items-center gap-1 transition-all duration-300"
            style={{
              left: `${tick.left}px`,
              transform:
                index === majorTicks.length - 1 &&
                tick.left >= resolvedContainerWidth - 1
                  ? "translateX(-100%)"
                  : "translateX(-50%)",
            }}
          >
            <span className="text-[11px] font-medium tabular-nums text-foreground/60">
              {tick.label}
            </span>
            <span className="h-2.5 w-px bg-white/45" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default memo(TimeScale);
