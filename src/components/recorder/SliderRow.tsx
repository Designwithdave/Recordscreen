import { Slider } from "@/components/ui/slider";

export default function SliderRow({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  unit = "",
  fillVariant = "cool",
  tickCount = 0,
}: {
  label: string;
  value: number[];
  onChange: (v: number[]) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  fillVariant?: "cool" | "warm";
  tickCount?: number;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-foreground/58">{label}</span>
        <span className="font-medium tabular-nums text-foreground/88">{value[0]}{unit}</span>
      </div>
      <Slider
        value={value}
        onValueChange={onChange}
        min={min}
        max={max}
        step={step}
        fillVariant={fillVariant}
        tickCount={tickCount}
      />
    </div>
  );
}