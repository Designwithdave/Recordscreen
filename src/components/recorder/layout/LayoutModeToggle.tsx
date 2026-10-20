/**
 * LayoutModeToggle — switches the stage between full screen and split view.
 *
 * Two compact controls rather than one cycling button: in a recorder you reach
 * for "split" or "full screen" as often as you reach for the other, and a single
 * toggle makes the current state ambiguous at a glance.
 */

import React from "react";
import { FullScreenIcon, LayoutTwoColumnIcon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { STUDIO_LAYOUT_MODES, STUDIO_LAYOUT_LABELS, type StudioLayoutMode } from "@/lib/studioLayout";

const ICONS: Record<StudioLayoutMode, React.ComponentType<{ className?: string }>> = {
  fullscreen: FullScreenIcon,
  split: LayoutTwoColumnIcon,
};

export interface LayoutModeToggleProps {
  mode: StudioLayoutMode;
  onModeChange: (mode: StudioLayoutMode) => void;
  disabled?: boolean;
  className?: string;
}

export default function LayoutModeToggle({
  mode,
  onModeChange,
  disabled = false,
  className,
}: LayoutModeToggleProps) {
  return (
    <SegmentedControl<StudioLayoutMode>
      value={mode}
      onChange={onModeChange}
      disabled={disabled}
      className={cn("w-auto", className)}
      options={STUDIO_LAYOUT_MODES.map((value) => ({
        value,
        label: STUDIO_LAYOUT_LABELS[value],
      }))}
    />
  );
}

/**
 * Icon-only variant, for use inside a dense toolbar.
 *
 * Kept separate rather than folding `variant` into the component above: a
 * toolbar button needs a tooltip and an aria-label, a segmented control needs
 * neither, and sharing one component means both get both.
 */
export function LayoutModeIconButton({
  mode,
  onModeChange,
  className,
}: {
  mode: StudioLayoutMode;
  onModeChange: (mode: StudioLayoutMode) => void;
  className?: string;
}) {
  const next = STUDIO_LAYOUT_MODES[(STUDIO_LAYOUT_MODES.indexOf(mode) + 1) % STUDIO_LAYOUT_MODES.length];
  const Icon = ICONS[next];

  return (
    <button
      type="button"
      onClick={() => onModeChange(next)}
      aria-label={`Switch to ${STUDIO_LAYOUT_LABELS[next].toLowerCase()}`}
      title={STUDIO_LAYOUT_LABELS[next]}
      className={cn(
        "flex h-8 w-8 items-center justify-center rounded-lg text-foreground/60",
        "hover:bg-secondary/10 hover:text-foreground transition-colors duration-150",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}