import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import {
  Tick02Icon,
  ArrowDown01Icon,
  Film01Icon,
  KeyboardIcon,
  CursorPointer01Icon,
  MouseLeftClick01Icon,
  ShutDownIcon,
  Target01Icon,
} from "hugeicons-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  DEFAULT_ZOOM_CONFIG,
  ZOOM_PRESETS,
  type ZoomEngineConfig,
  type ZoomEngineState,
  type ZoomPresetId,
} from "./types";
import { useZoomContext } from "./ZoomProvider";

/** localStorage key the settings panel persists the config under. */
export const ZOOM_CONFIG_STORAGE_KEY = "screenrec-zoom-config";

const PRESET_ICONS: Record<ZoomPresetId, ComponentType<{ className?: string }>> = {
  auto: CursorPointer01Icon,
  "focus-click": MouseLeftClick01Icon,
  spotlight: Target01Icon,
  "cinematic-pan": Film01Icon,
  manual: KeyboardIcon,
  off: ShutDownIcon,
};

/* ------------------------------------------------------------------------- */
/* ZoomPresetSelector                                                         */
/* ------------------------------------------------------------------------- */

export interface ZoomPresetSelectorProps {
  activePreset: ZoomPresetId;
  onChange: (preset: ZoomPresetId) => void;
  /** Locked while recording if switching is not allowed. */
  disabled?: boolean;
}

/**
 * Dropdown button that lists every preset with a hover preview of the effect.
 * Selection is allowed mid-recording unless `disabled` is true.
 */
export function ZoomPresetSelector({ activePreset, onChange, disabled = false }: ZoomPresetSelectorProps) {
  const [preview, setPreview] = useState<ZoomPresetId | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const current = ZOOM_PRESETS.find((p) => p.id === activePreset) ?? ZOOM_PRESETS[0];
  const CurrentIcon = PRESET_ICONS[current.id];

  const schedulePreview = (preset: ZoomPresetId) => {
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setPreview(preset), 400);
  };
  const cancelPreview = () => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  };

  return (
    <DropdownMenu onOpenChange={(open) => { if (!open) cancelPreview(); }}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="flex items-center gap-2 rounded-xl border border-border/8 bg-secondary px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary/80 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CurrentIcon className="h-3.5 w-3.5 text-lime-300" />
          <span>{current.label}</span>
          <ArrowDown01Icon className="h-3 w-3 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className="w-[340px] p-1.5">
        <div className="flex gap-1.5">
          <div className="min-w-0 flex-1 space-y-0.5">
            {ZOOM_PRESETS.map((preset) => {
              const PresetIcon = PRESET_ICONS[preset.id];
              const isActive = preset.id === activePreset;
              return (
                <DropdownMenuItem
                  key={preset.id}
                  onSelect={() => onChange(preset.id)}
                  onMouseEnter={() => schedulePreview(preset.id)}
                  onMouseLeave={cancelPreview}
                  className={cn("gap-2", isActive && "bg-accent text-accent-foreground")}
                >
                  <PresetIcon className="h-3.5 w-3.5 shrink-0" />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-xs font-medium">{preset.label}</span>
                    <span className="truncate text-[10px] text-muted-foreground">{preset.description}</span>
                  </div>
                  {isActive && <Tick02Icon className="h-3 w-3 shrink-0 text-lime-300" />}
                </DropdownMenuItem>
              );
            })}
          </div>
          <div className="w-[200px] shrink-0">
            <PresetPreview preset={preview ?? activePreset} />
          </div>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Looping placeholder preview of an effect (used when no GIF/video assets exist). */
function PresetPreview({ preset }: { preset: ZoomPresetId }) {
  const Icon = PRESET_ICONS[preset];
  const label = ZOOM_PRESETS.find((p) => p.id === preset)?.label ?? preset;
  return (
    <div className="relative h-[112px] w-[200px] overflow-hidden rounded-lg border border-border/8 bg-[#0b0d12]">
      <style>{PREVIEW_STYLES}</style>
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.045) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
        }}
      />
      {preset === "auto" && <div className="zc-preview-box" />}
      {preset === "spotlight" && <div className="zc-preview-spot" />}
      {preset === "focus-click" && <div className="zc-preview-ring" />}
      {preset === "cinematic-pan" && (
        <>
          <div className="zc-preview-gridline" style={{ left: "33.33%", top: 0, bottom: 0, width: 1 }} />
          <div className="zc-preview-gridline" style={{ left: "66.66%", top: 0, bottom: 0, width: 1 }} />
          <div className="zc-preview-gridline" style={{ top: "33.33%", left: 0, right: 0, height: 1 }} />
          <div className="zc-preview-gridline" style={{ top: "66.66%", left: 0, right: 0, height: 1 }} />
          <div className="zc-preview-pan" />
        </>
      )}
      {preset === "manual" && <div className="zc-preview-key">Z</div>}
      {preset === "off" && <div className="absolute inset-2 rounded border border-white/20" />}
      <div
        className={cn(
          "zc-preview-dot",
          preset === "auto" && "zc-preview-drift",
          preset === "cinematic-pan" && "zc-preview-dot-pan"
        )}
      />
      <div className="absolute bottom-1 left-1 flex items-center gap-1 rounded bg-black/50 px-1.5 py-0.5 text-[9px] text-white/80">
        <Icon className="h-2.5 w-2.5 text-lime-300" />
        {label}
      </div>
    </div>
  );
}

const PREVIEW_STYLES = `
  .zc-preview-dot { position: absolute; width: 8px; height: 8px; left: 50%; top: 50%; margin: -4px 0 0 -4px; border-radius: 9999px; background: #fff; box-shadow: 0 0 8px rgba(255,255,255,0.8); }
  .zc-preview-drift { animation: zc-drift 2.4s ease-in-out infinite; }
  .zc-preview-dot-pan { animation: zc-pan-dot 4s ease-in-out infinite; }
  @keyframes zc-drift { 0% { left: 20px; top: 28px; } 50% { left: 172px; top: 72px; } 100% { left: 20px; top: 28px; } }
  @keyframes zc-pan-dot { 0% { left: 26px; top: 22px; } 25% { left: 160px; top: 22px; } 50% { left: 160px; top: 84px; } 75% { left: 26px; top: 84px; } 100% { left: 26px; top: 22px; } }
  .zc-preview-spot { position: absolute; width: 56px; height: 56px; margin: -28px 0 0 -28px; border-radius: 9999px; background: radial-gradient(circle, rgba(255,255,255,0.9) 0%, rgba(255,255,255,0.2) 55%, transparent 72%); animation: zc-drift 2.4s ease-in-out infinite; }
  .zc-preview-box { position: absolute; left: 42px; right: 42px; top: 16px; bottom: 16px; border-radius: 4px; border: 1px solid rgba(163,230,53,0.55); transform-origin: center; animation: zc-zoom 2.4s ease-in-out infinite; }
  @keyframes zc-zoom { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.35); } }
  .zc-preview-ring { position: absolute; width: 26px; height: 26px; left: 50%; top: 50%; margin: -13px 0 0 -13px; border-radius: 9999px; border: 2px solid rgba(255,255,255,0.85); animation: zc-pulse 1.6s ease-out infinite; }
  @keyframes zc-pulse { 0% { transform: scale(0.35); opacity: 0.9; } 100% { transform: scale(1.9); opacity: 0; } }
  .zc-preview-pan { position: absolute; width: 8px; height: 8px; border-radius: 9999px; background: #fff; animation: zc-pan-dot 4s ease-in-out infinite; }
  .zc-preview-gridline { position: absolute; background: rgba(255,255,255,0.18); }
  .zc-preview-key { position: absolute; left: 50%; top: 50%; width: 36px; height: 36px; margin: -18px 0 0 -18px; display: flex; align-items: center; justify-content: center; border-radius: 6px; border: 1px solid rgba(255,255,255,0.4); background: rgba(255,255,255,0.08); color: #fff; font-size: 11px; font-weight: 700; animation: zc-flash 1.2s steps(2, jump-none) infinite; }
  @keyframes zc-flash { 0%, 100% { opacity: 0.35; } 50% { opacity: 1; } }
`;

/* ------------------------------------------------------------------------- */
/* ZoomSettingsPanel                                                          */
/* ------------------------------------------------------------------------- */

export interface ZoomSettingsPanelProps {
  config: ZoomEngineConfig;
  onChange: (config: ZoomEngineConfig) => void;
}

/**
 * Editable controls grouped by preset. Every change is persisted to
 * localStorage under `screenrec-zoom-config`.
 */
export function ZoomSettingsPanel({ config, onChange }: ZoomSettingsPanelProps) {
  const update = (patch: Partial<ZoomEngineConfig>) => onChange({ ...config, ...patch });

  useEffect(() => {
    try {
      localStorage.setItem(ZOOM_CONFIG_STORAGE_KEY, JSON.stringify(config));
    } catch {
      // storage unavailable (privacy mode / non-browser); ignore
    }
  }, [config]);

  return (
    <div className="space-y-3">
      <SettingsGroup title="Auto">
        <SliderRow
          label="Auto zoom"
          value={config.autoZoom}
          min={1.05}
          max={1.5}
          step={0.01}
          format={(v) => `${v.toFixed(2)}×`}
          onChange={(v) => update({ autoZoom: v })}
        />
        <SliderRow
          label="Click zoom"
          value={config.clickZoom}
          min={1.2}
          max={2.5}
          step={0.05}
          format={(v) => `${v.toFixed(2)}×`}
          onChange={(v) => update({ clickZoom: v })}
        />
        <SliderRow
          label="Click duration"
          value={config.clickDurationMs}
          min={200}
          max={800}
          step={10}
          format={(v) => `${Math.round(v)}ms`}
          onChange={(v) => update({ clickDurationMs: v })}
        />
      </SettingsGroup>

      <SettingsGroup title="Auto-Zoom Camera">
        <SliderRow
          label="Base zoom"
          value={config.baseZoom}
          min={1.0}
          max={1.3}
          step={0.01}
          format={(v) => `${v.toFixed(2)}×`}
          onChange={(v) => update({ baseZoom: v })}
        />
        <SliderRow
          label="Focus zoom"
          value={config.focusZoom}
          min={1.2}
          max={2.0}
          step={0.05}
          format={(v) => `${v.toFixed(2)}×`}
          onChange={(v) => update({ focusZoom: v })}
        />
        <SliderRow
          label="Click boost"
          value={config.clickBoost}
          min={0.05}
          max={0.4}
          step={0.01}
          format={(v) => `${v.toFixed(2)}×`}
          onChange={(v) => update({ clickBoost: v })}
        />
        <SliderRow
          label="Focus delay"
          value={config.focusDelay}
          min={100}
          max={800}
          step={10}
          format={(v) => `${Math.round(v)}ms`}
          onChange={(v) => update({ focusDelay: v })}
        />
        <SliderRow
          label="Idle delay"
          value={config.idleDelay}
          min={300}
          max={2000}
          step={50}
          format={(v) => `${Math.round(v)}ms`}
          onChange={(v) => update({ idleDelay: v })}
        />
        <SliderRow
          label="Pan speed"
          value={config.panSpeed}
          min={0.01}
          max={1.0}
          step={0.01}
          format={(v) => v.toFixed(2)}
          onChange={(v) => update({ panSpeed: v })}
        />
        <SliderRow
          label="Zoom speed"
          value={config.zoomSpeed}
          min={0.01}
          max={1.0}
          step={0.01}
          format={(v) => v.toFixed(2)}
          onChange={(v) => update({ zoomSpeed: v })}
        />
        <SliderRow
          label="Edge padding"
          value={config.edgePadding}
          min={0.0}
          max={0.3}
          step={0.01}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => update({ edgePadding: v })}
        />
        <SliderRow
          label="Cursor bias"
          value={config.cursorBias}
          min={0.3}
          max={0.5}
          step={0.01}
          format={(v) => v.toFixed(2)}
          onChange={(v) => update({ cursorBias: v })}
        />
        <SliderRow
          label="Focus exit dist"
          value={config.focusExitDistance}
          min={50}
          max={400}
          step={10}
          format={(v) => `${Math.round(v)}px`}
          onChange={(v) => update({ focusExitDistance: v })}
        />
      </SettingsGroup>

      <SettingsGroup title="Spotlight">
        <SliderRow
          label="Halo radius"
          value={config.spotlightRadius}
          min={100}
          max={300}
          step={5}
          format={(v) => `${Math.round(v)}px`}
          onChange={(v) => update({ spotlightRadius: v })}
        />
        <SliderRow
          label="Dim strength"
          value={config.spotlightDim}
          min={0.1}
          max={0.6}
          step={0.01}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => update({ spotlightDim: v })}
        />
      </SettingsGroup>

      <SettingsGroup title="Manual">
        <div className="flex items-center justify-between gap-3">
          <Label className="text-[11px] text-foreground/60">Hotkey</Label>
          <Input
            value={config.manualHotkey}
            maxLength={1}
            onChange={(event) => update({ manualHotkey: event.target.value.toLowerCase() || "z" })}
            className="h-7 w-16 text-center text-xs uppercase"
          />
        </div>
      </SettingsGroup>

      <SettingsGroup title="Cinematic Pan">
        <SliderRow
          label="Pan zoom"
          value={config.cinematicPanZoom}
          min={1.1}
          max={1.5}
          step={0.01}
          format={(v) => `${v.toFixed(2)}×`}
          onChange={(v) => update({ cinematicPanZoom: v })}
        />
      </SettingsGroup>

      <SettingsGroup title="Global">
        <div className="flex items-center justify-between">
          <Label className="text-[11px] text-foreground/60">GPU acceleration</Label>
          <Switch checked={config.gpuAcceleration} onCheckedChange={(value) => update({ gpuAcceleration: value })} />
        </div>
      </SettingsGroup>
    </div>
  );
}

function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-2 rounded-xl border border-border/8 bg-secondary/60 p-3">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-foreground/50">{title}</p>
      {children}
    </div>
  );
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
}

function SliderRow({ label, value, min, max, step, format, onChange }: SliderRowProps) {
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between">
        <Label className="text-[11px] text-foreground/60">{label}</Label>
        <span className="font-mono text-[10px] text-lime-300">{format(value)}</span>
      </div>
      <Slider value={[value]} min={min} max={max} step={step} onValueChange={([next]) => onChange(next)} />
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* ZoomRecordingIndicator                                                     */
/* ------------------------------------------------------------------------- */

export interface ZoomRecordingIndicatorProps {
  activePreset: ZoomPresetId;
  engineState: ZoomEngineState;
}

/**
 * Small floating pill shown during recording that reflects the active preset
 * and live-camera health (green = active, yellow = idle-freeze in Auto).
 * Clicking it opens a popover to switch presets without stopping the session.
 */
export function ZoomRecordingIndicator({ activePreset, engineState }: ZoomRecordingIndicatorProps) {
  const zoom = useZoomContext();
  const config = zoom?.config ?? DEFAULT_ZOOM_CONFIG;
  const frozen = activePreset === "auto" && engineState.idleTimer > config.idleFreezeMs;
  const Icon = PRESET_ICONS[activePreset];
  const label = ZOOM_PRESETS.find((p) => p.id === activePreset)?.label ?? activePreset;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Zoom preset: ${label}`}
          className="fixed right-3 top-3 z-[9999] flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/70 text-white shadow-lg backdrop-blur transition-transform hover:scale-105"
        >
          <Icon className="h-3.5 w-3.5 text-lime-300" />
          <span
            className={cn(
              "absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ring-black/50",
              frozen ? "bg-yellow-400" : "bg-emerald-400"
            )}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-56 p-1.5">
        <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground/50">
          Switch preset
        </p>
        <div className="space-y-0.5">
          {ZOOM_PRESETS.map((preset) => {
            const PresetIcon = PRESET_ICONS[preset.id];
            const isActive = preset.id === activePreset;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => zoom?.setPreset(preset.id)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground",
                  isActive && "bg-accent text-accent-foreground"
                )}
              >
                <PresetIcon className="h-3.5 w-3.5 shrink-0" />
                <span className="flex-1">{preset.label}</span>
                {isActive && <Tick02Icon className="h-3 w-3 text-lime-300" />}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
