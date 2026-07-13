import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import type { CursorSizePreset } from "@/lib/cursorNormalizer";
import { CURSOR_SIZE_PRESETS, TARGET_CURSOR_SIZE } from "@/lib/cursorNormalizer";

const SIZE_LABELS: Record<number, string> = {
  0.75: "75%",
  1.0: "100%",
  1.25: "125%",
  1.5: "150%",
};

type CursorSizeControlProps = {
  value: CursorSizePreset;
  onChange: (size: CursorSizePreset) => void;
  cursorPreviewSvg?: string | null;
  className?: string;
};

export default function CursorSizeControl({
  value,
  onChange,
  cursorPreviewSvg,
  className,
}: CursorSizeControlProps) {
  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex items-center justify-between">
        <p className="text-[10px] uppercase tracking-[0.2em] text-foreground/45">Cursor Size</p>
        <span className="text-[10px] text-foreground/50 tabular-nums">
          {SIZE_LABELS[value]} · {Math.round(TARGET_CURSOR_SIZE * value)}×{Math.round(TARGET_CURSOR_SIZE * value)}px
        </span>
      </div>

      <div className="flex rounded-lg border border-border/8 bg-secondary p-0.5">
        {CURSOR_SIZE_PRESETS.map((size) => (
          <button
            key={size}
            onClick={() => onChange(size)}
            className={cn(
              "flex-1 px-3 py-1.5 text-[11px] font-medium rounded-md transition-all duration-150",
              value === size
                ? "bg-accent text-foreground shadow-sm"
                : "text-foreground/40 hover:text-foreground/70"
            )}
          >
            {SIZE_LABELS[size]}
          </button>
        ))}
      </div>

      {/* Live cursor size comparison */}
      {cursorPreviewSvg && (
        <CursorSizePreview
          previewSvg={cursorPreviewSvg}
          scale={value}
        />
      )}
    </div>
  );
}

type CursorSizePreviewProps = {
  previewSvg: string;
  scale: CursorSizePreset;
};

function CursorSizePreview({ previewSvg, scale }: CursorSizePreviewProps) {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setIsVisible(true), 100);
    return () => clearTimeout(t);
  }, []);

  const sizes = [0.75, 1.0, 1.25, 1.5] as const;
  const sizePx = (s: number) => Math.round(TARGET_CURSOR_SIZE * s);

  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={isVisible ? { opacity: 1, height: "auto" } : {}}
      className="overflow-hidden"
    >
      <div className="rounded-xl border border-border/8 bg-secondary p-3 space-y-2">
        <p className="text-[9px] uppercase tracking-[0.15em] text-foreground/30">
          Actual Rendered Size
        </p>
        <div className="flex items-end gap-4 justify-center">
          {sizes.map((s) => {
            const px = sizePx(s);
            const isActive = s === scale;
            return (
              <div key={s} className="flex flex-col items-center gap-1">
                <div
                  className={cn(
                    "flex items-center justify-center rounded-lg border transition-all duration-200",
                    isActive
                      ? "border-lime-500/40 bg-lime-500/[0.08] shadow-[0_0_12px_rgba(139,92,246,0.15)]"
                      : "border-border/8 bg-secondary"
                  )}
                  style={{ width: Math.max(px + 16, 36), height: Math.max(px + 16, 36) }}
                >
                  <div
                    className="shrink-0"
                    style={{ width: px, height: px }}
                    dangerouslySetInnerHTML={{ __html: previewSvg }}
                  />
                </div>
                <span
                  className={cn(
                    "text-[9px] tabular-nums transition-colors",
                    isActive ? "text-lime-400" : "text-foreground/30"
                  )}
                >
                  {px}px
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </motion.div>
  );
}
