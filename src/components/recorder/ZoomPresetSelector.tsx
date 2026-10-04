import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ZoomInAreaIcon } from "hugeicons-react";
import { ZOOM_PRESETS, type ZoomPresetId } from "@/lib/zoomSettings";

export default function ZoomPresetSelector({
  value,
  onChange,
  isDisabled = false,
}: {
  value: ZoomPresetId;
  onChange: (value: ZoomPresetId) => void;
  isDisabled?: boolean;
}) {
  const preset = ZOOM_PRESETS.find((item) => item.id === value) ?? ZOOM_PRESETS[2];
  return (
    <div className="flex items-center gap-2 rounded-xl border border-border/8 bg-secondary px-2.5 py-1.5">
      <ZoomInAreaIcon className="h-3.5 w-3.5 text-lime-300" />
      <span className="text-[10px] uppercase tracking-[0.18em] text-foreground/40">Zoom</span>
      <Select
        value={value}
        onValueChange={(next) => onChange(next as ZoomPresetId)}
        disabled={isDisabled}
      >
        <SelectTrigger className="h-7 min-w-[122px] border-0 bg-transparent px-1 text-xs font-medium shadow-none focus:ring-0">
          <SelectValue>{preset.label}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {ZOOM_PRESETS.map((item) => (
            <SelectItem key={item.id} value={item.id}>
              <div className="flex flex-col">
                <span>{item.label}</span>
                <span className="text-[10px] text-muted-foreground">{item.description}</span>
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}