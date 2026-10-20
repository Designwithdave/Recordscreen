import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  ZOOM_SETTING_BOUNDS,
  type ZoomSettings,
} from "@/lib/zoomSettings";

/** Slider rows, typed against the settings model so a renamed field fails the build. */
const SLIDERS = [
  {
    key: "clickScale",
    label: "Click zoom",
    hint: "How hard a click pushes in",
    format: (v: number) => `${v.toFixed(2)}×`,
  },
  {
    key: "hoverScale",
    label: "Pause zoom",
    hint: "Zoom when the cursor rests on something",
    format: (v: number) => `${v.toFixed(2)}×`,
  },
  {
    key: "clickHoldSecs",
    label: "Hold",
    hint: "How long a click stays zoomed before releasing",
    format: (v: number) => `${v.toFixed(1)}s`,
  },
  {
    key: "zoomInDuration",
    label: "Push-in speed",
    hint: "Lower is snappier",
    format: (v: number) => `${v.toFixed(2)}s`,
  },
  {
    key: "zoomOutDuration",
    label: "Release speed",
    hint: "Lower is snappier",
    format: (v: number) => `${v.toFixed(2)}s`,
  },
] as const;

const TOGGLES = [
  { key: "enableHover", label: "Zoom on cursor pauses" },
  { key: "enableDwell", label: "Zoom on long reading pauses" },
  { key: "enableScroll", label: "Zoom on scroll bursts" },
  { key: "enableMotionIntent", label: "Zoom on direction changes" },
  { key: "enableFollow", label: "Soft cursor follow", hint: "Keeps a light zoom on the cursor between triggers" },
] as const;

export default function ZoomSettingsPanel({
  config,
  onChange,
}: {
  config: ZoomSettings;
  onChange: (config: ZoomSettings) => void;
}) {
  const update = (patch: Partial<ZoomSettings>) => onChange({ ...config, ...patch });

  return (
    <div className="space-y-4 rounded-2xl border border-border/8 bg-secondary p-4">
      <div>
        <p className="text-xs font-semibold">Zoom</p>
        <p className="mt-1 text-[11px] text-foreground/45">
          Applies to the next recording. Every zoom returns to full screen.
        </p>
      </div>

      <div className="space-y-3">
        {SLIDERS.map((item) => {
          const bounds = ZOOM_SETTING_BOUNDS[item.key];
          return (
            <div key={item.key} className="space-y-1.5">
              <div className="flex justify-between">
                <Label className="text-[11px] text-foreground/60">{item.label}</Label>
                <span className="font-mono text-[10px] text-lime-300">
                  {item.format(config[item.key])}
                </span>
              </div>
              <Slider
                value={[config[item.key]]}
                min={bounds.min}
                max={bounds.max}
                step={bounds.step}
                onValueChange={([value]) => update({ [item.key]: value })}
              />
            </div>
          );
        })}
      </div>

      <div className="space-y-2 border-t border-border/8 pt-3">
        {TOGGLES.map((item) => (
          <div key={item.key} className="flex items-center justify-between gap-3">
            <div>
              <Label className="text-[11px] text-foreground/60">{item.label}</Label>
              {"hint" in item && item.hint ? (
                <p className="text-[10px] text-foreground/35">{item.hint}</p>
              ) : null}
            </div>
            <Switch
              checked={config[item.key]}
              onCheckedChange={(value) => update({ [item.key]: value })}
            />
          </div>
        ))}
      </div>
    </div>
  );
}