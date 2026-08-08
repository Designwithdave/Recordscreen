import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import type { ZoomEngineConfig } from "@/zoom-engine/types";

export default function ZoomSettingsPanel({ config, onChange }: { config: ZoomEngineConfig; onChange: (config: ZoomEngineConfig) => void }) {
  const update = (patch: Partial<ZoomEngineConfig>) => onChange({ ...config, ...patch });
  return <div className="space-y-3 rounded-2xl border border-border/8 bg-secondary p-4">
    <div><p className="text-xs font-semibold">Zoom Engine</p><p className="mt-1 text-[11px] text-foreground/45">Tune the live camera without changing your display resolution.</p></div>
    {[{ label: "Auto zoom", value: config.autoZoom, min: 1.05, max: 1.5, step: 0.01, key: "autoZoom" as const, format: (v: number) => `${v.toFixed(2)}×` }, { label: "Click zoom", value: config.clickZoom, min: 1.2, max: 2.5, step: 0.05, key: "clickZoom" as const, format: (v: number) => `${v.toFixed(2)}×` }, { label: "Spotlight radius", value: config.spotlightRadius, min: 150, max: 500, step: 10, key: "spotlightRadius" as const, format: (v: number) => `${Math.round(v)}px` }].map((item) => <div key={item.key} className="space-y-1.5"><div className="flex justify-between"><Label className="text-[11px] text-foreground/60">{item.label}</Label><span className="font-mono text-[10px] text-lime-300">{item.format(item.value)}</span></div><Slider value={[item.value]} min={item.min} max={item.max} step={item.step} onValueChange={([value]) => update({ [item.key]: value })} /></div>)}
    <div className="flex items-center justify-between"><Label className="text-[11px] text-foreground/60">GPU acceleration</Label><Switch checked={config.gpuAcceleration} onCheckedChange={(value) => update({ gpuAcceleration: value })} /></div>
    <div className="flex items-center justify-between gap-3"><Label className="text-[11px] text-foreground/60">Manual hotkey</Label><Input value={config.manualHotkey} maxLength={1} onChange={(event) => update({ manualHotkey: event.target.value.toLowerCase() || "z" })} className="h-7 w-16 text-center text-xs uppercase" /></div>
  </div>;
}
