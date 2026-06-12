import React, { useRef, useEffect, useState, useCallback } from "react";
import { cn } from "@/lib/utils";
import { rgbToHex, rgbToHsl, hslToRgb, hexToRgb, parseColor, addRecentColor, getRecentColors, BRAND_COLORS } from "@/lib/editorScene";

interface ColorPickerProps {
  color: string;
  onChange: (color: string) => void;
  onClose?: () => void;
}

function drawHsvPicker(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  hue: number
) {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = x / width;
      const v = 1 - y / height;
      const { r, g, b } = hslToRgb(hue, s * 100, v * 100);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

function drawHueSlider(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
) {
  const gradient = ctx.createLinearGradient(0, 0, width, 0);
  for (let i = 0; i <= 360; i += 1) {
    const { r, g, b } = hslToRgb(i, 100, 50);
    gradient.addColorStop(i / 360, `rgb(${r},${g},${b})`);
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
}

const ColorPicker: React.FC<ColorPickerProps> = ({ color, onChange, onClose }) => {
  const hsvCanvasRef = useRef<HTMLCanvasElement>(null);
  const hueCanvasRef = useRef<HTMLCanvasElement>(null);
  const parsed = parseColor(color);
  const initialRgb = parsed ?? { r: 128, g: 128, b: 128, hex: "#808080" };
  const initialHsl = rgbToHsl(initialRgb.r, initialRgb.g, initialRgb.b);

  const [hue, setHue] = useState(initialHsl.h);
  const [sat, setSat] = useState(initialHsl.s);
  const [light, setLight] = useState(initialHsl.l);
  const [hexInput, setHexInput] = useState(initialRgb.hex);
  const [rgbInput, setRgbInput] = useState({ r: initialRgb.r, g: initialRgb.g, b: initialRgb.b });
  const [hslInput, setHslInput] = useState({ h: initialHsl.h, s: initialHsl.s, l: initialHsl.l });
  const [colorFormat, setColorFormat] = useState<"hex" | "rgb" | "hsl">("hex");
  const [recentColors, setRecentColors] = useState<string[]>(() => getRecentColors());
  const isDraggingHsv = useRef(false);
  const isDraggingHue = useRef(false);

  const currentRgb = hslToRgb(hue, sat, light);
  const currentHex = rgbToHex(currentRgb.r, currentRgb.g, currentRgb.b);

  const emitColor = useCallback(
    (c: string) => {
      onChange(c);
      addRecentColor(c);
      setRecentColors(getRecentColors());
    },
    [onChange]
  );

  useEffect(() => {
    emitColor(currentHex);
  }, []);

  useEffect(() => {
    const canvas = hsvCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawHsvPicker(ctx, canvas.width, canvas.height, hue);
  }, [hue]);

  useEffect(() => {
    const canvas = hueCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawHueSlider(ctx, canvas.width, canvas.height);
  }, []);

  const getHsvPos = (e: React.MouseEvent | MouseEvent, canvas: HTMLCanvasElement) => {
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handleHsvMouseDown = (e: React.MouseEvent) => {
    isDraggingHsv.current = true;
    updateHsvFromEvent(e);
  };

  const handleHueMouseDown = (e: React.MouseEvent) => {
    isDraggingHue.current = true;
    updateHueFromEvent(e);
  };

  const updateHsvFromEvent = (e: React.MouseEvent | MouseEvent) => {
    const canvas = hsvCanvasRef.current;
    if (!canvas) return;
    const { x, y } = getHsvPos(e, canvas);
    setSat(Math.round(x * 100));
    setLight(Math.round((1 - y) * 100));
    updateInputsFromHsl(hue, Math.round(x * 100), Math.round((1 - y) * 100));
  };

  const updateHueFromEvent = (e: React.MouseEvent | MouseEvent) => {
    const canvas = hueCanvasRef.current;
    if (!canvas) return;
    const { x } = getHsvPos(e, canvas);
    setHue(Math.round(x * 360));
    updateInputsFromHsl(Math.round(x * 360), sat, light);
  };

  const updateInputsFromHsl = (h: number, s: number, l: number) => {
    const rgb = hslToRgb(h, s, l);
    const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
    setHexInput(hex);
    setRgbInput(rgb);
    setHslInput({ h, s, l });
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (isDraggingHsv.current) updateHsvFromEvent(e);
      if (isDraggingHue.current) updateHueFromEvent(e);
    };
    const handleMouseUp = () => {
      if (isDraggingHsv.current || isDraggingHue.current) {
        emitColor(currentHex);
      }
      isDraggingHsv.current = false;
      isDraggingHue.current = false;
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [hue, sat, light, currentHex, emitColor]);

  const handleHexChange = (val: string) => {
    setHexInput(val);
    const parsed = parseColor(val);
    if (parsed) {
      const hsl = rgbToHsl(parsed.r, parsed.g, parsed.b);
      setHue(hsl.h); setSat(hsl.s); setLight(hsl.l);
      setRgbInput(parsed);
      setHslInput(hsl);
      emitColor(parsed.hex);
    }
  };

  const handleRgbChange = (channel: "r" | "g" | "b", val: number) => {
    const next = { ...rgbInput, [channel]: val };
    setRgbInput(next);
    const hsl = rgbToHsl(next.r, next.g, next.b);
    setHue(hsl.h); setSat(hsl.s); setLight(hsl.l);
    setHexInput(rgbToHex(next.r, next.g, next.b));
    setHslInput(hsl);
    emitColor(rgbToHex(next.r, next.g, next.b));
  };

  const handleHslChange = (channel: "h" | "s" | "l", val: number) => {
    const next = { ...hslInput, [channel]: val };
    setHslInput(next);
    setHue(next.h); setSat(next.s); setLight(next.l);
    const rgb = hslToRgb(next.h, next.s, next.l);
    setRgbInput(rgb);
    setHexInput(rgbToHex(rgb.r, rgb.g, rgb.b));
    emitColor(rgbToHex(rgb.r, rgb.g, rgb.b));
  };

  const hsvPickerW = 200;
  const hsvPickerH = 160;
  const sX = (sat / 100) * hsvPickerW;
  const vY = ((100 - light) / 100) * hsvPickerH;

  return (
    <div className="color-picker space-y-4">
      <div className="flex gap-3">
        <div className="space-y-1.5">
          <div
            className="relative rounded-lg overflow-hidden border border-white/10 cursor-crosshair"
            style={{ width: hsvPickerW, height: hsvPickerH }}
            onMouseDown={handleHsvMouseDown}
          >
            <canvas ref={hsvCanvasRef} width={hsvPickerW} height={hsvPickerH} className="block" />
            <div
              className="absolute pointer-events-none w-3 h-3 rounded-full border-2 border-white shadow-lg"
              style={{
                left: sX - 6,
                top: vY - 6,
                background: currentHex,
                boxShadow: "0 0 0 1px rgba(0,0,0,0.3), 0 2px 8px rgba(0,0,0,0.4)",
              }}
            />
          </div>
          <div
            className="relative rounded-full overflow-hidden border border-white/10 cursor-pointer"
            style={{ width: hsvPickerW, height: 14 }}
            onMouseDown={handleHueMouseDown}
          >
            <canvas ref={hueCanvasRef} width={hsvPickerW} height={14} className="block" />
            <div
              className="absolute top-1/2 pointer-events-none w-3.5 h-3.5 rounded-full border-2 border-white shadow-lg"
              style={{
                left: `${(hue / 360) * 100}%`,
                transform: "translate(-50%, -50%)",
                boxShadow: "0 0 0 1px rgba(0,0,0,0.3), 0 2px 8px rgba(0,0,0,0.4)",
              }}
            />
          </div>
        </div>
        <div className="flex flex-col gap-2 flex-1">
          <div
            className="w-full h-14 rounded-lg border border-white/10"
            style={{ background: currentHex }}
          />
          <div className="flex items-center gap-2 mb-1">
            {(["hex", "rgb", "hsl"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setColorFormat(f)}
                className={cn(
                  "text-[10px] font-medium px-2 py-0.5 rounded-md uppercase tracking-wider transition",
                  colorFormat === f
                    ? "bg-foreground/10 text-foreground/80"
                    : "text-foreground/40 hover:text-foreground/60"
                )}
              >
                {f}
              </button>
            ))}
          </div>
          {colorFormat === "hex" && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-foreground/50">#</span>
              <input
                value={hexInput.replace("#", "")}
                onChange={(e) => handleHexChange(`#${e.target.value}`)}
                className="w-full h-7 border border-white/10 bg-foreground/[0.035] rounded-md px-2 text-xs text-foreground/80 font-mono outline-none focus:border-primary/45"
                maxLength={7}
              />
            </div>
          )}
          {colorFormat === "rgb" && (
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-xs text-red-400 w-4">R</span>
                <input
                  type="number"
                  value={rgbInput.r}
                  onChange={(e) => handleRgbChange("r", Math.max(0, Math.min(255, Number(e.target.value) || 0)))}
                  className="w-full h-7 border border-white/10 bg-foreground/[0.035] rounded-md px-2 text-xs text-foreground/80 font-mono outline-none focus:border-primary/45"
                  min={0} max={255}
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-green-400 w-4">G</span>
                <input
                  type="number"
                  value={rgbInput.g}
                  onChange={(e) => handleRgbChange("g", Math.max(0, Math.min(255, Number(e.target.value) || 0)))}
                  className="w-full h-7 border border-white/10 bg-foreground/[0.035] rounded-md px-2 text-xs text-foreground/80 font-mono outline-none focus:border-primary/45"
                  min={0} max={255}
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-blue-400 w-4">B</span>
                <input
                  type="number"
                  value={rgbInput.b}
                  onChange={(e) => handleRgbChange("b", Math.max(0, Math.min(255, Number(e.target.value) || 0)))}
                  className="w-full h-7 border border-white/10 bg-foreground/[0.035] rounded-md px-2 text-xs text-foreground/80 font-mono outline-none focus:border-primary/45"
                  min={0} max={255}
                />
              </div>
            </div>
          )}
          {colorFormat === "hsl" && (
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-xs text-foreground/50 w-4">H</span>
                <input
                  type="number"
                  value={hslInput.h}
                  onChange={(e) => handleHslChange("h", Math.max(0, Math.min(360, Number(e.target.value) || 0)))}
                  className="w-full h-7 border border-white/10 bg-foreground/[0.035] rounded-md px-2 text-xs text-foreground/80 font-mono outline-none focus:border-primary/45"
                  min={0} max={360}
                />
                <span className="text-xs text-foreground/30">deg</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-foreground/50 w-4">S</span>
                <input
                  type="number"
                  value={hslInput.s}
                  onChange={(e) => handleHslChange("s", Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                  className="w-full h-7 border border-white/10 bg-foreground/[0.035] rounded-md px-2 text-xs text-foreground/80 font-mono outline-none focus:border-primary/45"
                  min={0} max={100}
                />
                <span className="text-xs text-foreground/30">%</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-foreground/50 w-4">L</span>
                <input
                  type="number"
                  value={hslInput.l}
                  onChange={(e) => handleHslChange("l", Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                  className="w-full h-7 border border-white/10 bg-foreground/[0.035] rounded-md px-2 text-xs text-foreground/80 font-mono outline-none focus:border-primary/45"
                  min={0} max={100}
                />
                <span className="text-xs text-foreground/30">%</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {recentColors.length > 0 && (
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground/40 mb-1.5">Recent Colors</div>
          <div className="flex gap-1.5 flex-wrap">
            {recentColors.map((c, i) => (
              <button
                key={`${c}-${i}`}
                className="w-6 h-6 rounded-md border border-white/10 hover:scale-110 transition-transform"
                style={{ background: c }}
                onClick={() => handleHexChange(c)}
                title={c}
              />
            ))}
          </div>
        </div>
      )}

      <div>
        <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground/40 mb-1.5">Brand Colors</div>
        <div className="flex gap-1.5 flex-wrap">
          {BRAND_COLORS.map((bc) => (
            <button
              key={bc.name}
              className="w-6 h-6 rounded-md border border-white/10 hover:scale-110 transition-transform"
              style={{ background: bc.color }}
              onClick={() => handleHexChange(bc.color)}
              title={bc.name}
            />
          ))}
        </div>
      </div>
    </div>
  );
};

export default ColorPicker;
