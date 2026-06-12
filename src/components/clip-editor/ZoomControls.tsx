import { memo } from "react";
import { Search01Icon, MinusSignIcon, PlusSignIcon } from "hugeicons-react";
import { cn } from "@/lib/utils";

interface ZoomControlsProps {
  zoom: number;
  autoZoom: boolean;
  onToggleAutoZoom: (checked: boolean) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
}

function ZoomButton({
  label,
  onClick,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex h-9 w-9 items-center justify-center rounded-xl border border-border/10 bg-accent text-foreground/85 transition duration-200 hover:scale-[0.98] hover:bg-accent hover:text-foreground active:scale-95 disabled:cursor-not-allowed disabled:opacity-40",
      )}
    >
      {label === "+" ? <PlusSignIcon className="h-4 w-4" /> : <MinusSignIcon className="h-4 w-4" />}
    </button>
  );
}

function ZoomControls({
  zoom,
  autoZoom,
  onToggleAutoZoom,
  onZoomIn,
  onZoomOut,
}: ZoomControlsProps) {
  return (
    <div className="controls flex items-center justify-between gap-3">
      <div className="flex h-9 min-w-[92px] items-center gap-2 rounded-xl border border-border/10 bg-accent px-3 text-sm text-foreground/80 transition duration-200 hover:scale-[0.98]">
        <Search01Icon className="h-4 w-4 text-foreground/60" />
        <span className="tabular-nums">{zoom.toFixed(1)}x</span>
      </div>

      <div className="right flex items-center gap-2">
        <button
          type="button"
          onClick={() => onToggleAutoZoom(!autoZoom)}
          className={cn(
            "flex h-9 items-center rounded-xl border px-3 text-sm transition duration-200 hover:scale-[0.98]",
            autoZoom
              ? "border-emerald-300/40 bg-[#4ade80] text-slate-950"
              : "border-border/10 bg-accent text-foreground/78",
          )}
        >
          Auto
        </button>
        <div className="flex items-center gap-2">
          <ZoomButton label="-" onClick={onZoomOut} disabled={autoZoom} />
          <ZoomButton label="+" onClick={onZoomIn} disabled={autoZoom} />
        </div>
      </div>
    </div>
  );
}

export default memo(ZoomControls);
