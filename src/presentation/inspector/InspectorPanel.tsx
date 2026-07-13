import React, { useCallback } from "react";
import { usePresentationStore, getSelectedObjects } from "../store";
import type { PresentationObject, PresentationFillType, AnimationPreset } from "../types";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { FONT_FAMILIES, COLOR_PRESETS } from "../constants";

interface InspectorPanelProps {
  className?: string;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({ className }) => {
  const { objects, selectedIds, updateObject } = usePresentationStore();
  const selected = getSelectedObjects(objects, selectedIds);
  const obj = selected.length === 1 ? selected[0] : null;

  if (!obj) {
    return (
      <div className={cn("flex items-center justify-center p-6 text-foreground/40 text-xs", className)}>
        Select an object to edit its properties
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col gap-3 overflow-y-auto p-3", className)}>
      <SectionHeader title="Position & Size" sectionId="pos-size" />
      <div className="grid grid-cols-2 gap-2">
        <SliderLabeled
          label="X"
          value={obj.x}
          min={0}
          max={1}
          step={0.001}
          onChange={(v) => updateObject(obj.id, { x: v })}
          display={(v) => (v * 100).toFixed(1) + "%"}
        />
        <SliderLabeled
          label="Y"
          value={obj.y}
          min={0}
          max={1}
          step={0.001}
          onChange={(v) => updateObject(obj.id, { y: v })}
          display={(v) => (v * 100).toFixed(1) + "%"}
        />
        <SliderLabeled
          label="W"
          value={obj.width}
          min={10}
          max={2000}
          step={1}
          onChange={(v) => updateObject(obj.id, { width: v })}
          display={(v) => Math.round(v) + "px"}
        />
        <SliderLabeled
          label="H"
          value={obj.height}
          min={10}
          max={2000}
          step={1}
          onChange={(v) => updateObject(obj.id, { height: v })}
          display={(v) => Math.round(v) + "px"}
        />
        <SliderLabeled
          label="Rotation"
          value={obj.rotation}
          min={0}
          max={360}
          step={1}
          onChange={(v) => updateObject(obj.id, { rotation: v })}
          display={(v) => Math.round(v) + "\u00B0"}
        />
        <SliderLabeled
          label="Opacity"
          value={obj.opacity}
          min={0}
          max={1}
          step={0.01}
          onChange={(v) => updateObject(obj.id, { opacity: v })}
          display={(v) => Math.round(v * 100) + "%"}
        />
      </div>

      <SectionHeader title="Fill" sectionId="fill" />
      <StyleSelector
        value={obj.fill.type}
        options={[
          { value: "transparent", label: "None" },
          { value: "solid", label: "Solid" },
          { value: "gradient", label: "Gradient" },
        ]}
        onChange={(v) =>
          updateObject(obj.id, {
            fill: { ...obj.fill, type: v as PresentationFillType },
          })
        }
      />
      {obj.fill.type !== "transparent" && (
        <div className="space-y-2">
          <ColorPickerRow
            color={obj.fill.color}
            onChange={(c) =>
              updateObject(obj.id, {
                fill: { ...obj.fill, color: c },
              })
            }
          />
          <SliderLabeled
            label="Fill Opacity"
            value={obj.fill.opacity}
            min={0}
            max={1}
            step={0.01}
            onChange={(v) =>
              updateObject(obj.id, {
                fill: { ...obj.fill, opacity: v },
              })
            }
            display={(v) => Math.round(v * 100) + "%"}
          />
        </div>
      )}

      <SectionHeader title="Stroke" sectionId="stroke" />
      <ColorPickerRow
        color={obj.stroke.color}
        onChange={(c) =>
          updateObject(obj.id, {
            stroke: { ...obj.stroke, color: c },
          })
        }
      />
      <div className="grid grid-cols-2 gap-2">
        <SliderLabeled
          label="Width"
          value={obj.stroke.width}
          min={0}
          max={20}
          step={0.5}
          onChange={(v) =>
            updateObject(obj.id, {
              stroke: { ...obj.stroke, width: v },
            })
          }
          display={(v) => v.toFixed(1) + "px"}
        />
        <StyleSelector
          value={obj.stroke.style}
          options={[
            { value: "solid", label: "Solid" },
            { value: "dashed", label: "Dashed" },
            { value: "dotted", label: "Dotted" },
          ]}
          onChange={(v) =>
            updateObject(obj.id, {
              stroke: { ...obj.stroke, style: v as "solid" | "dashed" | "dotted" },
            })
          }
        />
      </div>

      {(obj.type === "text" || obj.type === "callout") && (
        <>
          <SectionHeader title="Typography" sectionId="typography" />
          <div className="space-y-2">
            <textarea
              className="w-full rounded-md border bg-background px-2 py-1 text-xs resize-y min-h-[40px]"
              value={obj.text ?? ""}
              onChange={(e) => updateObject(obj.id, { text: e.target.value })}
              rows={2}
            />
            <div className="grid grid-cols-2 gap-2">
              <SliderLabeled
                label="Font Size"
                value={obj.typography?.fontSize ?? 24}
                min={8}
                max={200}
                step={1}
                onChange={(v) =>
                  updateObject(obj.id, {
                    typography: { ...obj.typography!, fontSize: v },
                  })
                }
                display={(v) => Math.round(v) + "px"}
              />
              <Select
                value={obj.typography?.fontFamily ?? FONT_FAMILIES[0]}
                onValueChange={(v) =>
                  updateObject(obj.id, {
                    typography: { ...obj.typography!, fontFamily: v },
                  })
                }
              >
                <SelectTrigger className="h-7 text-[11px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FONT_FAMILIES.map((f) => (
                    <SelectItem key={f} value={f}>
                      {f.split(",")[0]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <ColorPickerRow
              color={obj.typography?.color ?? "#ffffff"}
              onChange={(c) =>
                updateObject(obj.id, {
                  typography: { ...obj.typography!, color: c },
                })
              }
              label="Text Color"
            />
          </div>
        </>
      )}

      <SectionHeader title="Shadow" sectionId="shadow" />
      <div className="flex items-center justify-between">
        <Label className="text-[11px]">Enabled</Label>
        <Switch
          checked={obj.shadow.enabled}
          onCheckedChange={(v) =>
            updateObject(obj.id, {
              shadow: { ...obj.shadow, enabled: v },
            })
          }
        />
      </div>
      {obj.shadow.enabled && (
        <div className="grid grid-cols-2 gap-2">
          <ColorPickerRow
            color={obj.shadow.color}
            onChange={(c) =>
              updateObject(obj.id, {
                shadow: { ...obj.shadow, color: c },
              })
            }
          />
          <SliderLabeled
            label="Blur"
            value={obj.shadow.blur}
            min={0}
            max={50}
            step={1}
            onChange={(v) =>
              updateObject(obj.id, {
                shadow: { ...obj.shadow, blur: v },
              })
            }
            display={(v) => Math.round(v) + "px"}
          />
          <SliderLabeled
            label="Offset X"
            value={obj.shadow.offsetX}
            min={-30}
            max={30}
            step={1}
            onChange={(v) =>
              updateObject(obj.id, {
                shadow: { ...obj.shadow, offsetX: v },
              })
            }
            display={(v) => Math.round(v) + "px"}
          />
          <SliderLabeled
            label="Offset Y"
            value={obj.shadow.offsetY}
            min={-30}
            max={30}
            step={1}
            onChange={(v) =>
              updateObject(obj.id, {
                shadow: { ...obj.shadow, offsetY: v },
              })
            }
            display={(v) => Math.round(v) + "px"}
          />
        </div>
      )}

      <SectionHeader title="Animation" sectionId="animation" />
      <StyleSelector
        value={obj.animation.preset}
        options={[
          { value: "none", label: "None" },
          { value: "fadeIn", label: "Fade In" },
          { value: "slideInLeft", label: "Slide Left" },
          { value: "slideInRight", label: "Slide Right" },
          { value: "slideInUp", label: "Slide Up" },
          { value: "slideInDown", label: "Slide Down" },
          { value: "pop", label: "Pop" },
          { value: "bounce", label: "Bounce" },
        ]}
        onChange={(v) => {
          const preset = v as AnimationPreset;
          updateObject(obj.id, {
            animation: {
              ...obj.animation,
              enabled: preset !== "none",
              preset,
            },
          });
        }}
      />
      {obj.animation.enabled && obj.animation.preset !== "none" && (
        <SliderLabeled
          label="Duration"
          value={obj.animation.presetDuration}
          min={0.1}
          max={5}
          step={0.1}
          onChange={(v) =>
            updateObject(obj.id, {
              animation: {
                ...obj.animation,
                presetDuration: v,
              },
            })
          }
          display={(v) => v.toFixed(1) + "s"}
        />
      )}

      <SectionHeader title="Timing" sectionId="timing" />
      <div className="grid grid-cols-2 gap-2">
        <SliderLabeled
          label="Start"
          value={obj.startTime}
          min={0}
          max={Math.max(60, obj.endTime + 1)}
          step={0.1}
          onChange={(v) => updateObject(obj.id, { startTime: v })}
          display={(v) => v.toFixed(1) + "s"}
        />
        <SliderLabeled
          label="End"
          value={obj.endTime}
          min={Math.max(0.1, obj.startTime + 0.1)}
          max={Math.max(60, obj.startTime + 10)}
          step={0.1}
          onChange={(v) => updateObject(obj.id, { endTime: v })}
          display={(v) => v.toFixed(1) + "s"}
        />
      </div>
      <SliderLabeled
        label="Layer"
        value={obj.layerIndex}
        min={0}
        max={100}
        step={1}
        onChange={(v) => updateObject(obj.id, { layerIndex: v })}
        display={(v) => String(Math.round(v))}
      />

      <div className="flex gap-2 pt-2">
        <Button
          variant="outline"
          size="sm"
          className="flex-1 text-[11px] h-7"
          onClick={() =>
            updateObject(obj.id, { locked: !obj.locked })
          }
        >
          {obj.locked ? "\u{1F512} Unlock" : "\u{1F513} Lock"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="flex-1 text-[11px] h-7"
          onClick={() =>
            updateObject(obj.id, { hidden: !obj.hidden })
          }
        >
          {obj.hidden ? "\u{1F441} Show" : "\u{1F576} Hide"}
        </Button>
      </div>
    </div>
  );
};

function SectionHeader({
  title,
  sectionId,
}: {
  title: string;
  sectionId: string;
}) {
  return (
    <div className="flex items-center gap-2 pt-1 pb-0.5">
      <div className="h-px flex-1 bg-border" />
      <span className="text-[10px] font-semibold tracking-wider text-foreground/50 uppercase">
        {title}
      </span>
      <div className="h-px flex-1 bg-border" />
    </div>
  );
}

function SliderLabeled({
  label,
  value,
  min,
  max,
  step,
  onChange,
  display,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  display: (v: number) => string;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <Label className="text-[10px] text-foreground/60">{label}</Label>
        <span className="text-[10px] tabular-nums text-foreground/70">
          {display(value)}
        </span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([v]) => onChange(v)}
        className="h-3"
      />
    </div>
  );
}

function ColorPickerRow({
  color,
  onChange,
  label,
}: {
  color: string;
  onChange: (c: string) => void;
  label?: string;
}) {
  return (
    <div className="space-y-1">
      {label && (
        <Label className="text-[10px] text-foreground/60">{label}</Label>
      )}
      <div className="flex items-center gap-1.5">
        <input
          type="color"
          value={color}
          onChange={(e) => onChange(e.target.value)}
          className="w-6 h-6 rounded cursor-pointer border p-0 bg-transparent"
        />
        <div className="flex flex-wrap gap-1">
          {COLOR_PRESETS.map((c) => (
            <button
              key={c}
              type="button"
              className={cn(
                "w-4 h-4 rounded-sm border hover:scale-110 transition-transform",
                c === color && "ring-1 ring-foreground ring-offset-1"
              )}
              style={{ backgroundColor: c }}
              onClick={() => onChange(c)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function StyleSelector<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger className="h-7 text-[11px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((opt) => (
          <SelectItem key={opt.value} value={opt.value}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
