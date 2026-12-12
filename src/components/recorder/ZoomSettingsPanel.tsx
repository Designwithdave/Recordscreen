import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ArrowReloadHorizontalIcon } from "hugeicons-react";
import {
  DEFAULT_ZOOM_SETTINGS,
  ZOOM_SETTING_BOUNDS,
  type ZoomSettings,
} from "@/lib/zoomSettings";

/** Slider rows, typed against the settings model so a renamed field fails the build. */
const SLIDERS = [
  {
    key: "clickScale",
    label: "Click zoom",
    hint: "How far the view moves in after a click",
    format: (v: number) => `${v.toFixed(2)}×`,
  },
  {
    key: "hoverScale",
    label: "Pause zoom",
    hint: "How far the view moves in when the cursor rests",
    format: (v: number) => `${v.toFixed(2)}×`,
  },
  {
    key: "clickHoldSecs",
    label: "Hold",
    hint: "How long the view stays zoomed in",
    format: (v: number) => `${v.toFixed(1)}s`,
  },
  {
    key: "zoomInDuration",
    label: "Push-in speed",
    hint: "Time to ease into the zoom",
    format: (v: number) => `${v.toFixed(2)}s`,
  },
  {
    key: "zoomOutDuration",
    label: "Release speed",
    hint: "Time to ease back to full screen",
    format: (v: number) => `${v.toFixed(2)}s`,
  },
] as const;

const TOGGLES = [
  { key: "enableHover", label: "The cursor pauses" },
  { key: "enableDwell", label: "You pause to read" },
  { key: "enableScroll", label: "You scroll in bursts" },
  { key: "enableMotionIntent", label: "The cursor changes direction" },
  { key: "enableFollow", label: "Soft cursor follow", hint: "Keeps a light zoom on the cursor between triggers" },
] as const;

function ZoomCyclePreview({ config }: { config: ZoomSettings }) {
  const chartLeft = 44;
  const chartRight = 676;
  const baseline = 154;
  const duration = config.zoomInDuration + config.clickHoldSecs + config.zoomOutDuration;
  const pushX = chartLeft + ((chartRight - chartLeft) * config.zoomInDuration) / duration;
  const holdEndX = pushX + ((chartRight - chartLeft) * config.clickHoldSecs) / duration;
  const scaleY = (scale: number) => baseline - (scale - 1) * 51;

  const pathForScale = (scale: number) => {
    const y = scaleY(scale);
    const pushEase = Math.max(18, (pushX - chartLeft) * 0.5);
    const holdEase = Math.max(18, (holdEndX - pushX) * 0.22);
    const releaseEase = Math.max(18, (chartRight - holdEndX) * 0.5);
    return [
      `M ${chartLeft} ${baseline}`,
      `C ${pushX - pushEase} ${baseline}, ${pushX - pushEase} ${y}, ${pushX} ${y}`,
      `L ${holdEndX} ${y}`,
      `C ${holdEndX + releaseEase} ${y}, ${holdEndX + releaseEase} ${baseline}, ${chartRight} ${baseline}`,
    ].join(" ");
  };

  return (
    <section className="settings-zoom-journey" aria-labelledby="settings-zoom-journey-heading">
      <div className="settings-zoom-journey-header">
        <h3 id="settings-zoom-journey-heading">One zoom, start to finish</h3>
        <div className="settings-zoom-legend" aria-hidden="true">
          <span className="is-click">Click</span>
          <span className="is-pause">Pause</span>
        </div>
      </div>
      <p className="settings-zoom-journey-note">
        Example zoom path based on your current click and pause settings.
      </p>
      <svg
        className="settings-zoom-chart"
        viewBox="0 0 720 218"
        role="img"
        aria-label={`Click zooms to ${config.clickScale.toFixed(2)} times for ${config.clickHoldSecs.toFixed(1)} seconds; pause zoom is ${config.hoverScale.toFixed(2)} times.`}
        preserveAspectRatio="none"
      >
        {[52, 103, baseline].map((y, index) => (
          <g key={y}>
            <line x1="44" y1={y} x2="676" y2={y} className="settings-zoom-grid-line" />
            <text x="4" y={y + 4} className="settings-zoom-axis-label">
              {3 - index}×
            </text>
          </g>
        ))}
        <path d={pathForScale(config.hoverScale)} className="settings-zoom-path-pause" />
        <path d={pathForScale(config.clickScale)} className="settings-zoom-path-click" />
        <circle cx={pushX} cy={scaleY(config.clickScale)} r="5" className="settings-zoom-marker" />
        <line x1="102" y1="184" x2={pushX} y2="184" className="settings-zoom-phase-line is-push" />
        <line x1={pushX} y1="184" x2={holdEndX} y2="184" className="settings-zoom-phase-line is-hold" />
        <line x1={holdEndX} y1="184" x2="620" y2="184" className="settings-zoom-phase-line is-release" />
        <text x="102" y="205" textAnchor="middle" className="settings-zoom-phase-label">In</text>
        <text x="102" y="218" textAnchor="middle" className="settings-zoom-phase-value">{config.zoomInDuration.toFixed(2)}s</text>
        <text x={(pushX + holdEndX) / 2} y="205" textAnchor="middle" className="settings-zoom-phase-label">Hold</text>
        <text x={(pushX + holdEndX) / 2} y="218" textAnchor="middle" className="settings-zoom-phase-value">{config.clickHoldSecs.toFixed(1)}s</text>
        <text x="620" y="205" textAnchor="middle" className="settings-zoom-phase-label">Out</text>
        <text x="620" y="218" textAnchor="middle" className="settings-zoom-phase-value">{config.zoomOutDuration.toFixed(2)}s</text>
      </svg>
    </section>
  );
}

export default function ZoomSettingsPanel({
  config,
  onChange,
}: {
  config: ZoomSettings;
  onChange: (config: ZoomSettings) => void;
}) {
  const update = (patch: Partial<ZoomSettings>) => onChange({ ...config, ...patch });

  return (
    <div className="settings-zoom-layout">
      <ZoomCyclePreview config={config} />
      <div className="settings-zoom-card space-y-4 rounded-2xl border border-border/8 bg-secondary p-4">
      <h3 className="settings-zoom-kicker">Amount &amp; timing</h3>
      <div className="space-y-3">
        {SLIDERS.map((item) => {
          const bounds = ZOOM_SETTING_BOUNDS[item.key];
          const defaultValue = DEFAULT_ZOOM_SETTINGS[item.key];
          const defaultPosition = ((defaultValue - bounds.min) / (bounds.max - bounds.min)) * 100;
          const isDefault = config[item.key] === defaultValue;
          return (
            <div key={item.key} className="settings-zoom-slider-row">
              <div className="settings-zoom-slider-heading">
                <div>
                  <Label className="text-[11px] text-foreground/60">{item.label}</Label>
                  <p>{item.hint}</p>
                </div>
                <div className="settings-zoom-slider-actions">
                  <output className={isDefault ? "settings-zoom-value" : "settings-zoom-value is-custom"}>
                    {item.format(config[item.key])}
                  </output>
                  <button
                    type="button"
                    className="settings-zoom-reset"
                    aria-label={`Reset ${item.label.toLowerCase()} to ${item.format(defaultValue)}`}
                    title="Reset to default"
                    disabled={isDefault}
                    onClick={() => update({ [item.key]: defaultValue })}
                  >
                    <ArrowReloadHorizontalIcon aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className="settings-zoom-slider">
                <span className="settings-zoom-default-tick" style={{ left: `${defaultPosition}%` }} aria-hidden="true" />
                <Slider
                  value={[config[item.key]]}
                  min={bounds.min}
                  max={bounds.max}
                  step={bounds.step}
                  aria-label={item.label}
                  onValueChange={([value]) => update({ [item.key]: value })}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className="space-y-2 border-t border-border/8 pt-3">
        <h3 className="settings-zoom-kicker">Zoom in when</h3>
        <div className="settings-zoom-trigger-grid">
        {TOGGLES.map((item) => (
          <div key={item.key} className={`settings-zoom-trigger${item.key === "enableFollow" ? " is-wide" : ""}`}>
            <div>
              <Label className="text-[11px] text-foreground/60">{item.label}</Label>
              {"hint" in item && item.hint ? (
                <p className="text-[10px] text-foreground/35">{item.hint}</p>
              ) : null}
            </div>
            <Switch
              checked={config[item.key]}
              onCheckedChange={(value) => update({ [item.key]: value })}
              aria-label={item.label}
            />
          </div>
        ))}
        </div>
      </div>
      </div>
    </div>
  );
}
