/**
 * CursorThemePanel
 *
 * Main cursor theme settings panel for the Screenrec flow.
 * Provides:
 *   - Cursor source mode toggle (System / Theme)
 *   - Cursor theme gallery with preview
 *   - Recording cursor presets (Normal, Tutorial, Presentation, Accessibility)
 *   - Custom pack import/management
 *   - Koso cursor collection access
 */

import { useState, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { CursorPointer01Icon, PaintBrush01Icon, ZapIcon, Settings02Icon, ArrowRight01Icon, FolderOpenIcon, Wrench01Icon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import CursorThemeGallery from "./CursorThemeGallery";
import CursorPackManager from "./CursorPackManager";
import WindowsCursorTestPanel from "./WindowsCursorTestPanel";
import type { CursorSourceMode } from "@/lib/cursorPack";
import type { CursorPack } from "@/lib/cursorPack";
import type { CursorPreset } from "@/lib/cursorPresets";
import { getPresetList, getPresetSettings } from "@/lib/cursorPresets";
import type { CursorSettings } from "@/lib/cursorSettings";

type CursorThemePanelProps = {
  sourceMode: CursorSourceMode;
  onSourceModeChange: (mode: CursorSourceMode) => void;
  selectedPackId: string | null;
  onSelectPack: (packId: string) => void;
  activePreset: CursorPreset;
  onPresetChange: (preset: CursorPreset) => void;
  onPackImported?: (pack: CursorPack) => void;
};

const cardBase =
  "rounded-3xl border border-border/10 bg-secondary p-4 backdrop-blur-sm transition-all duration-200 hover:border-border/20";

const cardIcon =
  "h-8 w-8 rounded-xl bg-accent border border-border/8 flex items-center justify-center shrink-0";

export default function CursorThemePanel({
  sourceMode,
  onSourceModeChange,
  selectedPackId,
  onSelectPack,
  activePreset,
  onPresetChange,
  onPackImported,
}: CursorThemePanelProps) {
  const [showGallery, setShowGallery] = useState(sourceMode === "theme");
  const [showPackManager, setShowPackManager] = useState(false);
  const [showDevTools, setShowDevTools] = useState(false);

  const handleModeToggle = useCallback(
    (checked: boolean) => {
      const mode: CursorSourceMode = checked ? "theme" : "system";
      onSourceModeChange(mode);
      setShowGallery(checked);
    },
    [onSourceModeChange]
  );

  const presetList = getPresetList();

  return (
    <div className="space-y-4">
      {/* Cursor Source Mode */}
      <div className={cn(cardBase)}>
        <div className="flex items-center gap-3 mb-1">
          <div className={cardIcon}>
            <CursorPointer01Icon className="h-4 w-4 text-lime-400" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[11px] uppercase tracking-[0.22em] text-foreground/45">
              Cursor Behavior
            </p>
          </div>
        </div>

        {/* System Cursor option */}
        <button
          onClick={() => handleModeToggle(false)}
          className={cn(
            "w-full flex items-center gap-3 rounded-xl border p-3 text-left transition-all duration-150",
            sourceMode === "system"
              ? "border-lime-500/50 bg-lime-500/[0.08]"
              : "border-border/8 bg-secondary hover:border-border/15 hover:bg-secondary"
          )}
        >
          <div className={cn(
            "h-4 w-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors",
            sourceMode === "system"
              ? "border-lime-400"
              : "border-border/25"
          )}>
            {sourceMode === "system" && (
              <div className="h-2 w-2 rounded-full bg-lime-400" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <p className={cn(
              "text-sm font-medium transition-colors",
              sourceMode === "system" ? "text-foreground/90" : "text-foreground/55"
            )}>
              Use Current System Cursor
            </p>
            <p className="text-[10px] text-foreground/35 leading-relaxed">
              Records your actual Windows cursor as it appears — including custom cursor packs, accessibility cursors, and third-party themes.
            </p>
          </div>
        </button>

        {/* Screenrec Theme option */}
        <button
          onClick={() => handleModeToggle(true)}
          className={cn(
            "w-full flex items-center gap-3 rounded-xl border p-3 text-left transition-all duration-150 mt-2",
            sourceMode === "theme"
              ? "border-lime-500/50 bg-lime-500/[0.08]"
              : "border-border/8 bg-secondary hover:border-border/15 hover:bg-secondary"
          )}
        >
          <div className={cn(
            "h-4 w-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors",
            sourceMode === "theme"
              ? "border-lime-400"
              : "border-border/25"
          )}>
            {sourceMode === "theme" && (
              <div className="h-2 w-2 rounded-full bg-lime-400" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <p className={cn(
                "text-sm font-medium transition-colors",
                sourceMode === "theme" ? "text-foreground/90" : "text-foreground/55"
              )}>
                Apply Screenrec Cursor Theme During Recording
              </p>
              <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 font-medium border border-amber-500/25">
                Experimental
              </span>
            </div>
            <p className="text-[10px] text-foreground/35 leading-relaxed">
              Applies a temporary cursor theme during recording and restores your original cursor afterward.
            </p>
          </div>
        </button>
      </div>

      <AnimatePresence mode="wait">
        {sourceMode === "theme" && (
          <motion.div
            key="theme-settings"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden space-y-4"
          >
            {/* Recording Presets */}
            <div className={cn(cardBase)}>
              <div className="flex items-center gap-3 mb-3">
                <div className={cardIcon}>
                  <ZapIcon className="h-4 w-4 text-amber-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[11px] uppercase tracking-[0.22em] text-foreground/45">
                    Recording Presets
                  </p>
                  <p className="mt-0.5 text-xs text-foreground/55">
                    One-click cursor configurations for different use cases
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {presetList.map((preset) => (
                  <button
                    key={preset.id}
                    onClick={() => onPresetChange(preset.id)}
                    className={cn(
                      "flex flex-col gap-1 rounded-2xl border p-3 text-left transition-all duration-150",
                      activePreset === preset.id
                        ? "border-lime-500/50 bg-lime-500/[0.08] shadow-[0_0_12px_rgba(139,92,246,0.12)]"
                        : "border-border/8 bg-secondary hover:border-border/15 hover:bg-secondary"
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm">{preset.icon}</span>
                      <span className="text-xs font-medium text-foreground/80">
                        {preset.name}
                      </span>
                    </div>
                    <span className="text-[10px] text-foreground/35">
                      {preset.scaleLabel}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Cursor Theme Gallery */}
            <Collapsible open={showGallery} onOpenChange={setShowGallery}>
              <div className={cn(cardBase)}>
                <CollapsibleTrigger asChild>
                  <button className="flex items-center gap-3 w-full text-left">
                    <div className={cardIcon}>
                      <PaintBrush01Icon className="h-4 w-4 text-emerald-400" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[11px] uppercase tracking-[0.22em] text-foreground/45">
                        Cursor Themes
                      </p>
                      <p className="mt-0.5 text-sm font-medium text-foreground/80">
                        {selectedPackId
                          ? `Selected: ${selectedPackId}`
                          : "Choose a theme"}
                      </p>
                    </div>
                    <ArrowRight01Icon
                      className={cn(
                        "h-4 w-4 text-foreground/30 transition-transform duration-200",
                        showGallery && "rotate-90"
                      )}
                    />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="mt-3">
                  <CursorThemeGallery
                    selectedPackId={selectedPackId}
                    onSelectPack={onSelectPack}
                    size="sm"
                  />
                </CollapsibleContent>
              </div>
            </Collapsible>

            {/* Custom Pack Manager */}
            <Collapsible open={showPackManager} onOpenChange={setShowPackManager}>
              <div className={cn(cardBase)}>
                <CollapsibleTrigger asChild>
                  <button className="flex items-center gap-3 w-full text-left">
                    <div className={cardIcon}>
                      <FolderOpenIcon className="h-4 w-4 text-orange-400" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[11px] uppercase tracking-[0.22em] text-foreground/45">
                        Custom Packs
                      </p>
                      <p className="mt-0.5 text-xs text-foreground/50">
                        Import and manage custom cursor packs
                      </p>
                    </div>
                    <ArrowRight01Icon
                      className={cn(
                        "h-4 w-4 text-foreground/30 transition-transform duration-200",
                        showPackManager && "rotate-90"
                      )}
                    />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="mt-3">
                  <CursorPackManager onPackImported={onPackImported} />
                </CollapsibleContent>
              </div>
            </Collapsible>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Advanced — hidden by default, developer diagnostics */}
      <Collapsible open={showDevTools} onOpenChange={setShowDevTools}>
        <div className={cn(cardBase, "border-border/[0.04] bg-white/[0.01]")}>
          <CollapsibleTrigger asChild>
            <button className="flex items-center gap-3 w-full text-left opacity-30 hover:opacity-60 transition-opacity">
              <div className={cn(cardIcon, "bg-secondary border-border/[0.04]")}>
                <Wrench01Icon className="h-3 w-3 text-foreground/40" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[10px] uppercase tracking-[0.15em] text-foreground/25">
                  Advanced
                </p>
              </div>
              <ArrowRight01Icon className={cn("h-3 w-3 text-foreground/20 transition-transform duration-200", showDevTools && "rotate-90")} />
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-3">
            <WindowsCursorTestPanel />
          </CollapsibleContent>
        </div>
      </Collapsible>
    </div>
  );
}
