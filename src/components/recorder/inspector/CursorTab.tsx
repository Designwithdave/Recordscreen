import { BUILT_IN_CURSOR_PACKS } from "@/lib/cursorPack";
import { getCursorPackPreviewSvg } from "@/lib/cursorPackImporter";
import { OptionCard, SectionLabel, Slider, SwitchRow } from "@/components/ui/studio-foundations";
import type { CursorTabProps, CursorZoomProfile } from "./types";

const POINTER_OPTIONS = BUILT_IN_CURSOR_PACKS.slice(0, 6);
const POINTER_LABELS: Record<string, { name: string; description: string }> = {
  "windows-default": { name: "Default", description: "System" },
  presentation: { name: "Present", description: "Tutorial pointer" },
  creator: { name: "Creator", description: "Creator pointer" },
  accessibility: { name: "Access", description: "High contrast" },
  minimal: { name: "Minimal", description: "Monochrome" },
  neon: { name: "Neon", description: "Colorful cursor" },
};

export const ZOOM_PROFILES: CursorZoomProfile[] = [
  { label: "Subtle", click: 1.35, idle: 1.05, hold: 1.6 },
  { label: "Focus", click: 1.85, idle: 1.12, hold: 2.2 },
  { label: "Dramatic", click: 2.35, idle: 1.2, hold: 2.8 },
];

export default function CursorTab({
  cursorPackId,
  onCursorPackChange,
  showCursor,
  onShowCursorChange,
  cursorScale,
  onCursorScaleChange,
  cursorSmoothingStrength,
  onCursorSmoothingStrengthChange,
  cursorClickAnimationEnabled,
  onCursorClickAnimationEnabledChange,
}: CursorTabProps) {
  return (
    <section className="editor-inspector-flow sr-inspector-content">
      <SectionLabel>Cursor</SectionLabel>
      <div className="sr-cursor-options" role="group" aria-label="Pointer style">
        {POINTER_OPTIONS.map((pack) => {
          const previewSvg = getCursorPackPreviewSvg(pack);
          const label = POINTER_LABELS[pack.id] ?? { name: pack.name, description: pack.description };
          return (
            <OptionCard
              key={pack.id}
              name={label.name}
              description={label.description}
              preview={previewSvg ? <span dangerouslySetInnerHTML={{ __html: previewSvg }} /> : <span aria-hidden="true">↖</span>}
              selected={cursorPackId === pack.id || (!cursorPackId && pack.id === "windows-default")}
              onClick={() => onCursorPackChange?.(pack.id)}
              aria-label={`Use ${pack.name} pointer style`}
            />
          );
        })}
      </div>

      <div className="sr-inspector-slider-group">
        <Slider label="Size" value={cursorScale[0] ?? 1} min={0.6} max={2.0} step={0.05} formatValue={(value) => `${value.toFixed(2)}×`} onChange={(value) => onCursorScaleChange([value])} />
        <Slider label="Smoothing" value={cursorSmoothingStrength} min={0} max={100} step={1} formatValue={(value) => `${Math.round(value)}%`} onChange={onCursorSmoothingStrengthChange} />
      </div>

      <div className="sr-inspector-switch-group">
        <SwitchRow title="Click effect" description="Animate cursor clicks in the video." checked={cursorClickAnimationEnabled} onCheckedChange={onCursorClickAnimationEnabledChange} />
        <SwitchRow title="Show cursor" description="Include the cursor in the preview and export." checked={showCursor} onCheckedChange={onShowCursorChange} />
        {/* TODO(design): wire Hide when idle to cursor visibility timing once the editor exposes that state. */}
        <SwitchRow title="Hide when idle" description="Unavailable for this recording." />
      </div>
    </section>
  );
}
