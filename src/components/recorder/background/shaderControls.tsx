import React from "react";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { ShaderConfig, ShaderKind } from "@/lib/editorScene";

/** Shader catalogue shown in the background options dialog. */
export const SHADER_LIBRARY: { kind: ShaderKind; label: string; description: string; gradient: string }[] = [
  { kind: "linewaves", label: "Line Waves", description: "Colorful undulating lines", gradient: "from-cyan-400 via-blue-500 to-purple-500" },
  { kind: "waves", label: "Waves", description: "Smooth flowing waves", gradient: "from-cyan-400 to-blue-500" },
  { kind: "dotfield", label: "Dot Field", description: "Flowing grid of dots", gradient: "from-purple-400 to-pink-400" },
  { kind: "liquidchrome", label: "Liquid Chrome", description: "Reflective liquid metal", gradient: "from-zinc-300 to-zinc-600" },
  { kind: "balatro", label: "Balatro", description: "Psychedelic spin pattern", gradient: "from-red-500 via-blue-500 to-slate-900" },
  { kind: "iridescence", label: "Iridescence", description: "Shimmering color interference", gradient: "from-violet-400 via-fuchsia-400 to-cyan-400" },
  { kind: "threads", label: "Threads", description: "Flowing thread lines", gradient: "from-purple-500 via-pink-500 to-indigo-500" },
  { kind: "faultyterminal", label: "Faulty Terminal", description: "Retro CRT terminal glitch", gradient: "from-green-500 via-black to-green-900" },
  { kind: "dither", label: "Dither", description: "Retro dithered wave field", gradient: "from-zinc-700 via-purple-600 to-zinc-900" },
  { kind: "galaxy", label: "Galaxy", description: "Deep space star field", gradient: "from-indigo-900 via-purple-900 to-black" },
  { kind: "beams", label: "Beams", description: "Vertical light beams", gradient: "from-white/30 via-white/10 to-transparent" },
  { kind: "gradientblinds", label: "Gradient Blinds", description: "Animated gradient blinds", gradient: "from-pink-400 via-purple-500 to-indigo-500" },
  { kind: "rbAurora", label: "RB Aurora", description: "React Bits aurora bands", gradient: "from-violet-500 via-lime-400 to-violet-500" },
  { kind: "softaurora", label: "Soft Aurora", description: "Soft glowing aurora", gradient: "from-white via-fuchsia-500 to-purple-500" },
];

export const SliderRow = ({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  unit = "",
}: {
  label: string;
  value: number[];
  onChange: (v: number[]) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between text-xs">
      <span className="text-foreground/58">{label}</span>
      <span className="font-medium tabular-nums text-foreground/88">{value[0]}{unit}</span>
    </div>
    <Slider value={value} onValueChange={onChange} min={min} max={max} step={step} />
  </div>
);

interface ShaderControlsProps {
  shaderKind: ShaderKind;
  shaderConfig: ShaderConfig;
  onShaderConfigChange: (config: Partial<ShaderConfig>) => void;
}

/** Per-shader parameter controls (moved unchanged from the old BackgroundPanel). */
export function ShaderControls({ shaderKind, shaderConfig, onShaderConfigChange }: ShaderControlsProps) {
  return (
    <div className="sr-bg-shader-params space-y-2">
            {shaderKind === "linewaves" && (
              <>
                <SliderRow label="Inner Lines" value={[shaderConfig.linewaves.innerLineCount]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, innerLineCount: v } })} min={4} max={64} />
                <SliderRow label="Outer Lines" value={[shaderConfig.linewaves.outerLineCount]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, outerLineCount: v } })} min={4} max={64} />
                <SliderRow label="Warp" value={[shaderConfig.linewaves.warpIntensity]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, warpIntensity: v } })} min={0} max={200} unit="%" />
                <SliderRow label="Speed" value={[shaderConfig.linewaves.speed]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, speed: v } })} min={0} max={100} />
                <SliderRow label="Color Cycle" value={[shaderConfig.linewaves.colorCycleSpeed]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, colorCycleSpeed: v } })} min={0} max={200} unit="%" />
                <SliderRow label="Brightness" value={[shaderConfig.linewaves.brightness]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, brightness: v } })} min={0} max={100} unit="%" />
                <SliderRow label="Rotation" value={[Math.round(shaderConfig.linewaves.rotation + 180)]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, rotation: v - 180 } })} min={-180} max={180} unit="deg" />
                <div className="grid grid-cols-3 gap-2">
                  {[shaderConfig.linewaves.color1, shaderConfig.linewaves.color2, shaderConfig.linewaves.color3].map((c, i) => (
                    <div key={i}>
                      <div className="text-[10px] text-foreground/40 mb-0.5">Color {i + 1}</div>
                      <input
                        type="color"
                        value={c}
                        onChange={(e) => {
                          const key = `color${i + 1}` as "color1" | "color2" | "color3";
                          onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, [key]: e.target.value } });
                        }}
                        className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
            {shaderKind === "dotfield" && (
              <>
                <SliderRow label="Dot Radius" value={[shaderConfig.dotfield.dotRadius]} onChange={([v]) => onShaderConfigChange({ dotfield: { ...shaderConfig.dotfield, dotRadius: v } })} min={0} max={100} />
                <SliderRow label="Dot Spacing" value={[shaderConfig.dotfield.dotSpacing]} onChange={([v]) => onShaderConfigChange({ dotfield: { ...shaderConfig.dotfield, dotSpacing: v } })} min={0} max={100} />
                <SliderRow label="Wave" value={[shaderConfig.dotfield.waveAmplitude]} onChange={([v]) => onShaderConfigChange({ dotfield: { ...shaderConfig.dotfield, waveAmplitude: v } })} min={0} max={100} />
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] text-foreground/40 mb-0.5">From</div>
                    <input
                      type="color"
                      value={shaderConfig.dotfield.gradientFrom}
                      onChange={(e) => onShaderConfigChange({ dotfield: { ...shaderConfig.dotfield, gradientFrom: e.target.value } })}
                      className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                    />
                  </div>
                  <div>
                    <div className="text-[10px] text-foreground/40 mb-0.5">To</div>
                    <input
                      type="color"
                      value={shaderConfig.dotfield.gradientTo}
                      onChange={(e) => onShaderConfigChange({ dotfield: { ...shaderConfig.dotfield, gradientTo: e.target.value } })}
                      className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                    />
                  </div>
                </div>
              </>
            )}
            {shaderKind === "liquidchrome" && (
              <>
                <SliderRow label="Speed" value={[shaderConfig.liquidchrome.speed]} onChange={([v]) => onShaderConfigChange({ liquidchrome: { ...shaderConfig.liquidchrome, speed: v } })} min={0} max={100} />
                <SliderRow label="Amplitude" value={[shaderConfig.liquidchrome.amplitude]} onChange={([v]) => onShaderConfigChange({ liquidchrome: { ...shaderConfig.liquidchrome, amplitude: v } })} min={0} max={100} />
                <SliderRow label="Frequency X" value={[shaderConfig.liquidchrome.frequencyX]} onChange={([v]) => onShaderConfigChange({ liquidchrome: { ...shaderConfig.liquidchrome, frequencyX: v } })} min={0} max={100} />
                <SliderRow label="Frequency Y" value={[shaderConfig.liquidchrome.frequencyY]} onChange={([v]) => onShaderConfigChange({ liquidchrome: { ...shaderConfig.liquidchrome, frequencyY: v } })} min={0} max={100} />
                <div>
                  <div className="text-[10px] text-foreground/40 mb-0.5">Base Color</div>
                  <input
                    type="color"
                    value={shaderConfig.liquidchrome.baseColor}
                    onChange={(e) => onShaderConfigChange({ liquidchrome: { ...shaderConfig.liquidchrome, baseColor: e.target.value } })}
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                  />
                </div>
              </>
            )}
            {shaderKind === "balatro" && (
              <>
                <SliderRow label="Spin Rotation" value={[shaderConfig.balatro.spinRotation]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, spinRotation: v } })} min={-100} max={100} />
                <SliderRow label="Spin Speed" value={[shaderConfig.balatro.spinSpeed]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, spinSpeed: v } })} min={0} max={100} />
                <SliderRow label="Contrast" value={[shaderConfig.balatro.contrast]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, contrast: v } })} min={0} max={100} />
                <SliderRow label="Lighting" value={[shaderConfig.balatro.lighting]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, lighting: v } })} min={0} max={100} />
                <SliderRow label="Spin Amount" value={[shaderConfig.balatro.spinAmount]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, spinAmount: v } })} min={0} max={100} />
                <SliderRow label="Pixel Filter" value={[shaderConfig.balatro.pixelFilter]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, pixelFilter: v } })} min={0} max={100} />
                <SliderRow label="Spin Ease" value={[shaderConfig.balatro.spinEase]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, spinEase: v } })} min={0} max={200} />
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-foreground/50">Auto Rotate</span>
                  <Switch
                    checked={shaderConfig.balatro.isRotate}
                    onCheckedChange={(v) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, isRotate: v } })}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {[shaderConfig.balatro.color1, shaderConfig.balatro.color2, shaderConfig.balatro.color3].map((c, i) => (
                    <div key={i}>
                      <div className="text-[10px] text-foreground/40 mb-0.5">Color {i + 1}</div>
                      <input
                        type="color"
                        value={c}
                        onChange={(e) => {
                          const key = `color${i + 1}` as "color1" | "color2" | "color3";
                          onShaderConfigChange({ balatro: { ...shaderConfig.balatro, [key]: e.target.value } });
                        }}
                        className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
            {shaderKind === "waves" && (
              <>
                <SliderRow label="Wave Speed X" value={[shaderConfig.waves.waveSpeedX]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, waveSpeedX: v } })} min={0} max={100} />
                <SliderRow label="Wave Speed Y" value={[shaderConfig.waves.waveSpeedY]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, waveSpeedY: v } })} min={0} max={100} />
                <SliderRow label="Amplitude X" value={[shaderConfig.waves.waveAmpX]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, waveAmpX: v } })} min={0} max={100} />
                <SliderRow label="Amplitude Y" value={[shaderConfig.waves.waveAmpY]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, waveAmpY: v } })} min={0} max={100} />
                <SliderRow label="X Gap" value={[shaderConfig.waves.xGap]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, xGap: v } })} min={0} max={100} />
                <SliderRow label="Y Gap" value={[shaderConfig.waves.yGap]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, yGap: v } })} min={0} max={100} />
                <SliderRow label="Friction" value={[shaderConfig.waves.friction]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, friction: v } })} min={0} max={100} />
                <SliderRow label="Tension" value={[shaderConfig.waves.tension]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, tension: v } })} min={0} max={100} />
                <SliderRow label="Cursor Move" value={[shaderConfig.waves.maxCursorMove]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, maxCursorMove: v } })} min={0} max={200} />
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] text-foreground/40 mb-0.5">Line Color</div>
                    <input
                      type="color"
                      value={shaderConfig.waves.lineColor}
                      onChange={(e) => onShaderConfigChange({ waves: { ...shaderConfig.waves, lineColor: e.target.value } })}
                      className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                    />
                  </div>
                  <div>
                    <div className="text-[10px] text-foreground/40 mb-0.5">Background</div>
                    <input
                      type="color"
                      value={shaderConfig.waves.backgroundColor === "transparent" ? "#000000" : shaderConfig.waves.backgroundColor}
                      onChange={(e) => onShaderConfigChange({ waves: { ...shaderConfig.waves, backgroundColor: e.target.value } })}
                      className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                    />
                  </div>
                </div>
              </>
            )}
            {shaderKind === "iridescence" && (
              <>
                <SliderRow label="Speed" value={[shaderConfig.iridescence.speed]} onChange={([v]) => onShaderConfigChange({ iridescence: { ...shaderConfig.iridescence, speed: v } })} min={0} max={100} />
                <SliderRow label="Amplitude" value={[shaderConfig.iridescence.amplitude]} onChange={([v]) => onShaderConfigChange({ iridescence: { ...shaderConfig.iridescence, amplitude: v } })} min={0} max={100} />
                <div>
                  <div className="text-[10px] text-foreground/40 mb-0.5">Color</div>
                  <input
                    type="color"
                    value={shaderConfig.iridescence.color}
                    onChange={(e) => onShaderConfigChange({ iridescence: { ...shaderConfig.iridescence, color: e.target.value } })}
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                  />
                </div>
              </>
            )}
            {shaderKind === "threads" && (
              <>
                <SliderRow label="Amplitude" value={[shaderConfig.threads.amplitude]} onChange={([v]) => onShaderConfigChange({ threads: { ...shaderConfig.threads, amplitude: v } })} min={0} max={100} />
                <SliderRow label="Distance" value={[shaderConfig.threads.distance]} onChange={([v]) => onShaderConfigChange({ threads: { ...shaderConfig.threads, distance: v } })} min={0} max={100} />
                <div>
                  <div className="text-[10px] text-foreground/40 mb-0.5">Color</div>
                  <input
                    type="color"
                    value={shaderConfig.threads.color}
                    onChange={(e) => onShaderConfigChange({ threads: { ...shaderConfig.threads, color: e.target.value } })}
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                  />
                </div>
              </>
            )}
            {shaderKind === "faultyterminal" && (
              <>
                <SliderRow label="Scale" value={[shaderConfig.faultyterminal.scale]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, scale: v } })} min={0} max={100} />
                <SliderRow label="Digit Size" value={[shaderConfig.faultyterminal.digitSize]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, digitSize: v } })} min={0} max={100} />
                <SliderRow label="Scanlines" value={[shaderConfig.faultyterminal.scanlineIntensity]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, scanlineIntensity: v } })} min={0} max={100} />
                <SliderRow label="Glitch" value={[shaderConfig.faultyterminal.glitchAmount]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, glitchAmount: v } })} min={0} max={100} />
                <SliderRow label="Flicker" value={[shaderConfig.faultyterminal.flickerAmount]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, flickerAmount: v } })} min={0} max={100} />
                <SliderRow label="Noise" value={[shaderConfig.faultyterminal.noiseAmp]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, noiseAmp: v } })} min={0} max={100} />
                <SliderRow label="Chromatic" value={[shaderConfig.faultyterminal.chromaticAberration]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, chromaticAberration: v } })} min={0} max={100} />
                <SliderRow label="Dither" value={[shaderConfig.faultyterminal.dither]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, dither: v } })} min={0} max={100} />
                <SliderRow label="Curvature" value={[shaderConfig.faultyterminal.curvature]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, curvature: v } })} min={0} max={100} />
                <SliderRow label="Brightness" value={[shaderConfig.faultyterminal.brightness]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, brightness: v } })} min={0} max={200} />
                <SliderRow label="Time Scale" value={[shaderConfig.faultyterminal.timeScale]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, timeScale: v } })} min={0} max={100} />
                <div>
                  <div className="text-[10px] text-foreground/40 mb-0.5">Tint</div>
                  <input
                    type="color"
                    value={shaderConfig.faultyterminal.tint}
                    onChange={(e) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, tint: e.target.value } })}
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                  />
                </div>
              </>
            )}
            {shaderKind === "dither" && (
              <>
                <SliderRow label="Wave Speed" value={[shaderConfig.dither.waveSpeed]} onChange={([v]) => onShaderConfigChange({ dither: { ...shaderConfig.dither, waveSpeed: v } })} min={0} max={100} />
                <SliderRow label="Wave Frequency" value={[shaderConfig.dither.waveFrequency]} onChange={([v]) => onShaderConfigChange({ dither: { ...shaderConfig.dither, waveFrequency: v } })} min={0} max={100} />
                <SliderRow label="Wave Amplitude" value={[shaderConfig.dither.waveAmplitude]} onChange={([v]) => onShaderConfigChange({ dither: { ...shaderConfig.dither, waveAmplitude: v } })} min={0} max={100} />
                <SliderRow label="Colors" value={[shaderConfig.dither.colorNum]} onChange={([v]) => onShaderConfigChange({ dither: { ...shaderConfig.dither, colorNum: v } })} min={2} max={16} />
                <SliderRow label="Pixel Size" value={[shaderConfig.dither.pixelSize]} onChange={([v]) => onShaderConfigChange({ dither: { ...shaderConfig.dither, pixelSize: v } })} min={1} max={100} />
                <div>
                  <div className="text-[10px] text-foreground/40 mb-0.5">Wave Color</div>
                  <input
                    type="color"
                    value={shaderConfig.dither.waveColor}
                    onChange={(e) => onShaderConfigChange({ dither: { ...shaderConfig.dither, waveColor: e.target.value } })}
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                  />
                </div>
              </>
            )}
            {shaderKind === "galaxy" && (
              <>
                <SliderRow label="Star Speed" value={[shaderConfig.galaxy.starSpeed]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, starSpeed: v } })} min={0} max={100} />
                <SliderRow label="Density" value={[shaderConfig.galaxy.density]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, density: v } })} min={0} max={100} />
                <SliderRow label="Hue Shift" value={[shaderConfig.galaxy.hueShift]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, hueShift: v } })} min={0} max={360} />
                <SliderRow label="Speed" value={[shaderConfig.galaxy.speed]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, speed: v } })} min={0} max={100} />
                <SliderRow label="Glow" value={[shaderConfig.galaxy.glowIntensity]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, glowIntensity: v } })} min={0} max={100} />
                <SliderRow label="Saturation" value={[shaderConfig.galaxy.saturation]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, saturation: v } })} min={0} max={100} />
                <SliderRow label="Twinkle" value={[shaderConfig.galaxy.twinkleIntensity]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, twinkleIntensity: v } })} min={0} max={100} />
                <SliderRow label="Rotation" value={[shaderConfig.galaxy.rotationSpeed]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, rotationSpeed: v } })} min={0} max={100} />
                <SliderRow label="Repulsion" value={[shaderConfig.galaxy.repulsionStrength]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, repulsionStrength: v } })} min={0} max={100} />
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-foreground/50">Transparent</span>
                  <Switch
                    checked={shaderConfig.galaxy.transparent}
                    onCheckedChange={(v) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, transparent: v } })}
                  />
                </div>
              </>
            )}
            {shaderKind === "beams" && (
              <>
                <SliderRow label="Beam Width" value={[shaderConfig.beams.beamWidth]} onChange={([v]) => onShaderConfigChange({ beams: { ...shaderConfig.beams, beamWidth: v } })} min={1} max={100} />
                <SliderRow label="Beam Count" value={[shaderConfig.beams.beamNumber]} onChange={([v]) => onShaderConfigChange({ beams: { ...shaderConfig.beams, beamNumber: v } })} min={1} max={32} />
                <SliderRow label="Speed" value={[shaderConfig.beams.speed]} onChange={([v]) => onShaderConfigChange({ beams: { ...shaderConfig.beams, speed: v } })} min={0} max={100} />
                <SliderRow label="Noise" value={[shaderConfig.beams.noiseIntensity]} onChange={([v]) => onShaderConfigChange({ beams: { ...shaderConfig.beams, noiseIntensity: v } })} min={0} max={100} />
                <SliderRow label="Scale" value={[shaderConfig.beams.scale]} onChange={([v]) => onShaderConfigChange({ beams: { ...shaderConfig.beams, scale: v } })} min={0} max={100} />
                <SliderRow label="Rotation" value={[Math.round(shaderConfig.beams.rotation + 180)]} onChange={([v]) => onShaderConfigChange({ beams: { ...shaderConfig.beams, rotation: v - 180 } })} min={0} max={360} unit="deg" />
                <div>
                  <div className="text-[10px] text-foreground/40 mb-0.5">Light Color</div>
                  <input
                    type="color"
                    value={shaderConfig.beams.lightColor}
                    onChange={(e) => onShaderConfigChange({ beams: { ...shaderConfig.beams, lightColor: e.target.value } })}
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                  />
                </div>
              </>
            )}
            {shaderKind === "gradientblinds" && (
              <>
                <SliderRow label="Blind Count" value={[shaderConfig.gradientblinds.blindCount]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, blindCount: v } })} min={1} max={64} />
                <SliderRow label="Angle" value={[Math.round(shaderConfig.gradientblinds.angle + 180)]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, angle: v - 180 } })} min={0} max={360} unit="deg" />
                <SliderRow label="Noise" value={[shaderConfig.gradientblinds.noise]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, noise: v } })} min={0} max={100} />
                <SliderRow label="Spotlight Radius" value={[shaderConfig.gradientblinds.spotlightRadius]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, spotlightRadius: v } })} min={0} max={100} />
                <SliderRow label="Spotlight Softness" value={[shaderConfig.gradientblinds.spotlightSoftness]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, spotlightSoftness: v } })} min={1} max={100} />
                <SliderRow label="Spotlight Opacity" value={[shaderConfig.gradientblinds.spotlightOpacity]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, spotlightOpacity: v } })} min={0} max={100} />
                <SliderRow label="Distort" value={[shaderConfig.gradientblinds.distortAmount]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, distortAmount: v } })} min={0} max={100} />
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-foreground/50">Mirror Gradient</span>
                  <Switch
                    checked={shaderConfig.gradientblinds.mirrorGradient}
                    onCheckedChange={(v) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, mirrorGradient: v } })}
                  />
                </div>
                <div>
                  <div className="text-[10px] text-foreground/40 mb-1">Shine Direction</div>
                  <div className="grid grid-cols-2 gap-1">
                    {(["left", "right"] as const).map((dir) => (
                      <button
                        key={dir}
                        className={cn(
                          "px-2 py-1.5 rounded-md text-[10px] font-medium border border-black/10 hover:border-black/25 transition dark:border-white/10 dark:hover:border-white/30",
                          shaderConfig.gradientblinds.shineDirection === dir ? "bg-foreground/10 text-foreground/80" : "text-foreground/50"
                        )}
                        onClick={() => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, shineDirection: dir } })}
                      >
                        {dir.charAt(0).toUpperCase() + dir.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(shaderConfig.gradientblinds.gradientColors.length < 3
                    ? [...shaderConfig.gradientblinds.gradientColors, "#000000"]
                    : shaderConfig.gradientblinds.gradientColors
                  ).slice(0, 3).map((c, i) => (
                    <div key={i}>
                      <div className="text-[10px] text-foreground/40 mb-0.5">Color {i + 1}</div>
                      <input
                        type="color"
                        value={c}
                        onChange={(e) => {
                          const next = [...shaderConfig.gradientblinds.gradientColors];
                          next[i] = e.target.value;
                          onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, gradientColors: next } });
                        }}
                        className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
            {shaderKind === "rbAurora" && (
              <>
                <SliderRow label="Amplitude" value={[shaderConfig.rbAurora.amplitude]} onChange={([v]) => onShaderConfigChange({ rbAurora: { ...shaderConfig.rbAurora, amplitude: v } })} min={0} max={100} />
                <SliderRow label="Blend" value={[shaderConfig.rbAurora.blend]} onChange={([v]) => onShaderConfigChange({ rbAurora: { ...shaderConfig.rbAurora, blend: v } })} min={0} max={100} />
                <SliderRow label="Speed" value={[shaderConfig.rbAurora.speed]} onChange={([v]) => onShaderConfigChange({ rbAurora: { ...shaderConfig.rbAurora, speed: v } })} min={0} max={100} />
                <div className="grid grid-cols-3 gap-2">
                  {shaderConfig.rbAurora.colorStops.slice(0, 3).map((c, i) => (
                    <div key={i}>
                      <div className="text-[10px] text-foreground/40 mb-0.5">Stop {i + 1}</div>
                      <input
                        type="color"
                        value={c}
                        onChange={(e) => {
                          const next = [...shaderConfig.rbAurora.colorStops];
                          next[i] = e.target.value;
                          onShaderConfigChange({ rbAurora: { ...shaderConfig.rbAurora, colorStops: next } });
                        }}
                        className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
            {shaderKind === "softaurora" && (
              <>
                <SliderRow label="Speed" value={[shaderConfig.softaurora.speed]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, speed: v } })} min={0} max={100} />
                <SliderRow label="Scale" value={[shaderConfig.softaurora.scale]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, scale: v } })} min={0} max={100} />
                <SliderRow label="Brightness" value={[shaderConfig.softaurora.brightness]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, brightness: v } })} min={0} max={200} />
                <SliderRow label="Noise Freq" value={[shaderConfig.softaurora.noiseFrequency]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, noiseFrequency: v } })} min={0} max={100} />
                <SliderRow label="Noise Amp" value={[shaderConfig.softaurora.noiseAmplitude]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, noiseAmplitude: v } })} min={0} max={100} />
                <SliderRow label="Band Height" value={[shaderConfig.softaurora.bandHeight]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, bandHeight: v } })} min={0} max={100} />
                <SliderRow label="Band Spread" value={[shaderConfig.softaurora.bandSpread]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, bandSpread: v } })} min={0} max={100} />
                <SliderRow label="Octave Decay" value={[shaderConfig.softaurora.octaveDecay]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, octaveDecay: v } })} min={0} max={100} />
                <SliderRow label="Layer Offset" value={[shaderConfig.softaurora.layerOffset]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, layerOffset: v } })} min={0} max={100} />
                <SliderRow label="Color Speed" value={[shaderConfig.softaurora.colorSpeed]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, colorSpeed: v } })} min={0} max={100} />
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] text-foreground/40 mb-0.5">Color 1</div>
                    <input
                      type="color"
                      value={shaderConfig.softaurora.color1}
                      onChange={(e) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, color1: e.target.value } })}
                      className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                    />
                  </div>
                  <div>
                    <div className="text-[10px] text-foreground/40 mb-0.5">Color 2</div>
                    <input
                      type="color"
                      value={shaderConfig.softaurora.color2}
                      onChange={(e) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, color2: e.target.value } })}
                      className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                    />
                  </div>
                </div>
              </>
            )}
    </div>
  );
}
