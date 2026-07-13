import { useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { CursorPointer01Icon, ZapIcon, PaintBrush01Icon, ArrowRight01Icon, FolderOpenIcon, Settings02Icon, Maximize01Icon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import ThemeDrawer from "./ThemeDrawer";
import CursorPackManager from "./CursorPackManager";
import CursorSizeControl from "./CursorSizeControl";
import type { CursorSourceMode } from "@/lib/cursorPack";
import type { CursorPack } from "@/lib/cursorPack";
import type { CursorPreset } from "@/lib/cursorPresets";
import { getPresetList } from "@/lib/cursorPresets";
import { getCursorPack } from "@/lib/cursorPack";
import type { CursorSizePreset } from "@/lib/cursorNormalizer";
import { getCursorPackPreviewSvg } from "@/lib/cursorPackImporter";

type CursorWorkspaceProps = {
  sourceMode: CursorSourceMode;
  onSourceModeChange: (mode: CursorSourceMode) => void;
  selectedPackId: string | null;
  onSelectPack: (packId: string) => void;
  activePreset: CursorPreset;
  onPresetChange: (preset: CursorPreset) => void;
  onPackImported?: (pack: CursorPack) => void;
  themeScale: CursorSizePreset;
  onThemeScaleChange: (scale: CursorSizePreset) => void;
  smoothCursorEnabled: boolean;
  onSmoothCursorChange: (enabled: boolean) => void;
  smoothingStrength: number;
  onSmoothingStrengthChange: (strength: number) => void;
};

const CARD = "rounded-2xl border border-border/8 bg-secondary p-4 backdrop-blur-sm";

export default function CursorWorkspace({
  sourceMode,
  onSourceModeChange,
  selectedPackId,
  onSelectPack,
  activePreset,
  onPresetChange,
  onPackImported,
  themeScale,
  onThemeScaleChange,
  smoothCursorEnabled,
  onSmoothCursorChange,
  smoothingStrength,
  onSmoothingStrengthChange,
}: CursorWorkspaceProps) {
  const [showDrawer, setShowDrawer] = useState(false);
  const presetList = getPresetList();
  const activePresetConfig = presetList.find((p) => p.id === activePreset);

  const selectedPack = useMemo(
    () => (selectedPackId ? getCursorPack(selectedPackId) : null),
    [selectedPackId]
  );
  const previewSvg = useMemo(
    () => (selectedPack ? getCursorPackPreviewSvg(selectedPack) : null),
    [selectedPack]
  );

  return (
    <div className="space-y-3">
      {/* Section 1: Cursor Mode */}
      <div>
        <p className="text-[11px] uppercase tracking-[0.22em] text-foreground/45 mb-2">Cursor Mode</p>
        <div className={cn(CARD, "space-y-1.5")}>
          <button
            onClick={() => onSourceModeChange("system")}
            className={cn(
              "w-full flex items-center gap-3 rounded-xl p-3 text-left transition-all duration-150",
              sourceMode === "system"
                ? "border border-lime-500/40 bg-lime-500/[0.08]"
                : "border border-transparent hover:border-border/8 hover:bg-secondary"
            )}
          >
            <div className={cn(
              "h-4 w-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors",
              sourceMode === "system" ? "border-lime-400" : "border-border/25"
            )}>
              {sourceMode === "system" && <div className="h-2 w-2 rounded-full bg-lime-400" />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-foreground/85">Use System Cursor</p>
              <p className="text-[10px] text-foreground/35">Record your actual Windows cursor as-is</p>
            </div>
          </button>
          <button
            onClick={() => onSourceModeChange("theme")}
            className={cn(
              "w-full flex items-center gap-3 rounded-xl p-3 text-left transition-all duration-150",
              sourceMode === "theme"
                ? "border border-lime-500/40 bg-lime-500/[0.08]"
                : "border border-transparent hover:border-border/8 hover:bg-secondary"
            )}
          >
            <div className={cn(
              "h-4 w-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors",
              sourceMode === "theme" ? "border-lime-400" : "border-border/25"
            )}>
              {sourceMode === "theme" && <div className="h-2 w-2 rounded-full bg-lime-400" />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-foreground/85">Apply ScreenRec Cursor Theme</p>
              <p className="text-[10px] text-foreground/35">Temporary theme during recording</p>
            </div>
          </button>
        </div>
      </div>

      {/* Section 2: Recording Presets (only shown in theme mode) */}
      <AnimatePresence>
        {sourceMode === "theme" && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden space-y-3"
          >
            {/* Presets */}
            <div>
              <p className="text-[11px] uppercase tracking-[0.22em] text-foreground/45 mb-2">Preset</p>
              <div className={cn(CARD)}>
                <div className="flex flex-wrap gap-1.5">
                  {presetList.map((preset) => (
                    <button
                      key={preset.id}
                      onClick={() => onPresetChange(preset.id)}
                      className={cn(
                        "flex-1 min-w-0 px-3 py-2 rounded-xl text-xs font-medium transition-all duration-150 border",
                        activePreset === preset.id
                          ? "border-lime-500/50 bg-lime-500/[0.12] text-foreground shadow-[0_0_12px_rgba(139,92,246,0.12)]"
                          : "border-border/8 bg-secondary text-foreground/50 hover:text-foreground/80 hover:border-border/15"
                      )}
                    >
                      <span className="mr-1">{preset.icon}</span>
                      {preset.name}
                    </button>
                  ))}
                </div>
                {activePresetConfig && (
                  <motion.div
                    key={activePresetConfig.id}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.15 }}
                    className="mt-2 pt-2 border-t border-border/5"
                  >
                    <p className="text-[11px] text-foreground/50 leading-relaxed">
                      {activePresetConfig.description}
                    </p>
                    <p className="text-[10px] text-lime-400/60 mt-1">
                      Cursor size: {activePresetConfig.scaleLabel}
                      {activePresetConfig.settings.spotlightEnabled && " · Spotlight enabled"}
                      {activePresetConfig.settings.clickAnimationEnabled && " · Click animation enabled"}
                    </p>
                  </motion.div>
                )}
              </div>
            </div>

            {/* Section 3: Theme Selector */}
            <div>
              <p className="text-[11px] uppercase tracking-[0.22em] text-foreground/45 mb-2">Theme</p>
              <div className={cn(CARD)}>
                <div className="flex gap-2">
                  <button
                    onClick={() => setShowDrawer(true)}
                    className={cn(
                      "flex-1 flex items-center justify-between rounded-xl border p-3 text-left transition-all duration-150",
                      selectedPackId
                        ? "border-lime-500/30 bg-lime-500/[0.06]"
                        : "border-border/8 bg-secondary hover:border-border/15"
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <PaintBrush01Icon className="h-4 w-4 text-foreground/40 shrink-0" />
                      <span className="text-sm text-foreground/75">
                        {selectedPackId ?? "Select a theme..."}
                      </span>
                    </div>
                    <ArrowRight01Icon className="h-4 w-4 text-foreground/30" />
                  </button>
                </div>
              </div>
            </div>

            {/* Section 3.5: Cursor Size Control */}
            <div>
              <p className="text-[11px] uppercase tracking-[0.22em] text-foreground/45 mb-2">Rendered Size</p>
              <div className={cn(CARD)}>
                <CursorSizeControl
                  value={themeScale}
                  onChange={onThemeScaleChange}
                  cursorPreviewSvg={previewSvg}
                />
              </div>
            </div>

            {/* Section 4: Advanced Settings Accordion */}
            <div>
              <p className="text-[11px] uppercase tracking-[0.22em] text-foreground/45 mb-2">Advanced</p>
              <div className={cn(CARD, "p-0")}>
                <Accordion type="single" collapsible>
                  <AccordionItem value="advanced" className="border-0">
                    <AccordionTrigger className="px-4 py-3 text-xs text-foreground/50 hover:text-foreground/70 hover:no-underline">
                      <div className="flex items-center gap-2">
                        <Settings02Icon className="h-3.5 w-3.5 text-foreground/30" />
                        Cursor Effects &amp; Smoothing
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="px-4 pb-3 space-y-3">
                      {/* Smooth Cursor Toggle */}
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-[11px] text-foreground/65 font-medium">Smooth Cursor</p>
                          <p className="text-[10px] text-foreground/35">Interpolate cursor motion for fluid playback</p>
                        </div>
                        <Switch checked={smoothCursorEnabled} onCheckedChange={onSmoothCursorChange} className="scale-90" />
                      </div>
                      {/* Smoothing Strength Slider */}
                      {smoothCursorEnabled && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          className="space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] text-foreground/45">Smoothing Strength</span>
                            <span className="text-[10px] text-foreground/70 font-medium tabular-nums">{smoothingStrength}%</span>
                          </div>
                          <Slider
                            value={[smoothingStrength]}
                            onValueChange={([v]) => onSmoothingStrengthChange(v ?? 50)}
                            min={0}
                            max={100}
                            step={1}
                            fillVariant="cool"
                          />
                          <div className="flex justify-between text-[9px] text-foreground/30 px-0.5">
                            <span>Raw</span>
                            <span>Subtle</span>
                            <span>Balanced</span>
                            <span>Smooth</span>
                            <span>Max</span>
                          </div>
                        </motion.div>
                      )}
                    </AccordionContent>
                  </AccordionItem>
                  <AccordionItem value="custom-packs" className="border-0">
                    <AccordionTrigger className="px-4 py-3 text-xs text-foreground/50 hover:text-foreground/70 hover:no-underline">
                      <div className="flex items-center gap-2">
                        <FolderOpenIcon className="h-3.5 w-3.5 text-foreground/30" />
                        Custom Packs
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="px-4 pb-3">
                      <CursorPackManager onPackImported={onPackImported} />
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Provide visual anchor when system mode is active */}
      <AnimatePresence>
        {sourceMode === "system" && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={cn(CARD, "text-center py-8")}
          >
            <CursorPointer01Icon className="h-8 w-8 text-foreground/15 mx-auto mb-2" />
            <p className="text-xs text-foreground/30">
              Using your system cursor as-is. <br />
              No theme configuration needed.
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Theme Browser Drawer */}
      <ThemeDrawer
        open={showDrawer}
        onOpenChange={setShowDrawer}
        selectedPackId={selectedPackId}
        onSelectPack={(packId) => {
          onSelectPack(packId);
          setShowDrawer(false);
        }}
      />
    </div>
  );
}
