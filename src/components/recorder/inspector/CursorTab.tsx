import { useEffect, useState } from "react";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { clamp } from "@/lib/timeUtils";
import { getCursorPack } from "@/lib/cursorPack";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  CursorPointer01Icon,
  ZoomInAreaIcon,
  LockIcon,
  SparklesIcon,
  Loading01Icon,
  Alert02Icon,
} from "../editorIcons";
import { ChevronDownIcon } from "@radix-ui/react-icons";
import SidebarSection from "../SidebarSection";
import CursorThemeGallery from "../CursorThemeGallery";
import type { CursorTabProps, CursorZoomProfile } from "./types";
import {
  getAiProviderConfig,
  setAiProviderConfig,
  AI_PROVIDER_PRESETS,
  type AiProvider,
} from "@/lib/aiZoomTuner";

export const ZOOM_PROFILES: CursorZoomProfile[] = [
  { label: "Subtle", click: 1.35, idle: 1.05, hold: 1.6 },
  { label: "Focus", click: 1.85, idle: 1.12, hold: 2.2 },
  { label: "Dramatic", click: 2.35, idle: 1.2, hold: 2.8 },
];

export default function CursorTab({
  sections,
  isBrowserFallback,
  cursorSourceMode,
  cursorPackId,
  onCursorPackChange,
  cursorDataset,
  showCursor,
  onShowCursorChange,
  cursorScale,
  onCursorScaleChange,
  cursorShadowEnabled,
  onCursorShadowEnabledChange,
  cursorSpotlightEnabled,
  onCursorSpotlightEnabledChange,
  cursorSpeedScaleEnabled,
  onCursorSpeedScaleEnabledChange,
  cursorClickAnimationEnabled,
  onCursorClickAnimationEnabledChange,
  autoZoom,
  onAutoZoomChange,
  followCursorZoom,
  onFollowCursorZoomChange,
  zoomProfiles = ZOOM_PROFILES,
  onZoomProfileSelect,
  clickZoomStrength,
  onClickZoomStrengthChange,
  hoverZoomStrength,
  onHoverZoomStrengthChange,
  clickZoomHold,
  onClickZoomHoldChange,
  cursorShowTrail,
  onCursorShowTrailChange,
  useCustomCursor,
  onUseCustomCursorChange,
  cursorStyle,
  onCursorStyleChange,
  cursorColor,
  onCursorColorChange,
  accentColor,
  onAccentColorChange,
  onAiTuneZoom,
  isAiTuneLoading,
  aiTuneMessage,
}: CursorTabProps) {
  const { shouldShowSection, isSectionExpanded, toggleSection } = sections;
  const [configDraft, setConfigDraft] = useState(getAiProviderConfig());
  const [savedConfig, setSavedConfig] = useState(getAiProviderConfig);
  const [showPackPicker, setShowPackPicker] = useState(false);
  const hasDataset = !!cursorDataset && cursorDataset.totalSamples > 0;
  const isConfigured =
    savedConfig.provider === "local" || savedConfig.apiKey.trim().length > 0;

  const updateDraft = (patch: Partial<typeof configDraft>) => {
    setConfigDraft((prev) => {
      const next = { ...prev, ...patch };
      // When switching provider, prefill defaults if the current values came from another preset.
      if (patch.provider && patch.provider !== prev.provider) {
        const preset = AI_PROVIDER_PRESETS[patch.provider];
        if (!next.baseUrl?.trim() || next.baseUrl === AI_PROVIDER_PRESETS[prev.provider].defaultBaseUrl) {
          next.baseUrl = preset.defaultBaseUrl;
        }
        if (!next.model?.trim() || next.model === AI_PROVIDER_PRESETS[prev.provider].defaultModel) {
          next.model = preset.defaultModel;
        }
      }
      return next;
    });
  };

  const handleSaveConfig = () => {
    const next = setAiProviderConfig(configDraft);
    setSavedConfig(next);
  };

  const hasUnsavedChanges =
    configDraft.provider !== savedConfig.provider ||
    configDraft.apiKey !== savedConfig.apiKey ||
    configDraft.model !== savedConfig.model ||
    configDraft.baseUrl !== savedConfig.baseUrl;

  const handleAiClick = () => {
    const configToUse = hasUnsavedChanges ? setAiProviderConfig(configDraft) : savedConfig;
    setSavedConfig(configToUse);
    if (configToUse.provider !== "local" && !configToUse.apiKey.trim()) return;
    onAiTuneZoom?.();
  };

  return (
    <>
      {shouldShowSection("pointer", ["cursor", "pointer", "overlay cursor", "cursor size", "highlight clicks", "click pulse", "replace the os cursor", "cursor magnification"]) && (
      <SidebarSection
        sectionId="cursor-pointer"
        expanded={isSectionExpanded("cursor-pointer")}
        onToggle={toggleSection}
        icon={<CursorPointer01Icon className="h-4 w-4 text-amber-400" />}
        title="Pointer"
        description="Style the cursor overlay and click treatment"
      >
        {isBrowserFallback && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-400/90">
            Cursor magnification is only available in native capture mode.
          </div>
        )}
        {cursorSourceMode === "theme" && cursorPackId && (
          <div className="rounded-xl border border-lime-500/30 bg-lime-500/10 p-3 text-[11px]">
            <p className="text-lime-400/80 font-medium">Cursor Pack</p>
            <p className="text-lime-400/60 mt-0.5">
              {(() => {
                const pack = getCursorPack(cursorPackId);
                return pack ? pack.name : cursorPackId;
              })()}
            </p>
            <p className="text-foreground/30 mt-0.5 text-[10px]">
              Applied to the preview and to the exported video.
            </p>
          </div>
        )}

        {/*
          Cursor pack selector.

          This was the missing half of the panel above: the pack was recorded once
          and then frozen, so swapping cursors meant going back to the recorder.
          `CursorThemeGallery` already existed and was fully built — nothing in the
          editor imported it, so it was dead code.
        */}
        {onCursorPackChange && (
          <Collapsible open={showPackPicker} onOpenChange={setShowPackPicker}>
            <CollapsibleTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-between text-[11px]"
              >
                <span>{cursorPackId ? "Change cursor pack" : "Choose a cursor pack"}</span>
                <ChevronDownIcon
                  className={cn(
                    "h-3.5 w-3.5 transition-transform",
                    showPackPicker && "rotate-180"
                  )}
                />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="mt-2">
              <p className={cn("text-[10px] mb-2", "text-black/40 dark:text-foreground/50")}>
                Swapping the pack updates the preview immediately and the exported
                file. The recorded cursor positions are unchanged.
              </p>
              <CursorThemeGallery
                selectedPackId={cursorPackId}
                onSelectPack={onCursorPackChange}
                size="sm"
              />
            </CollapsibleContent>
          </Collapsible>
        )}
        <div className="flex items-center justify-between">
          <div>
            <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Show Cursor</Label>
            <p className={cn("text-[10px] mt-0.5", "text-black/30 dark:text-foreground/45")}>Display the cursor in exported video.</p>
          </div>
          <Switch checked={showCursor} onCheckedChange={onShowCursorChange} className="scale-90" />
        </div>
        <div className="flex items-center justify-between">
          <div>
            <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Replace OS Cursor</Label>
            <p className={cn("text-[10px] mt-0.5", "text-black/30 dark:text-foreground/45")}>Show the styled cursor overlay in the editor preview.</p>
          </div>
          <Switch checked={useCustomCursor} onCheckedChange={onUseCustomCursorChange} className="scale-90" />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Cursor Style</span>
          </div>
          <div className="flex rounded-lg border border-border/8 bg-secondary p-0.5">
            {(["default", "dot", "ring"] as const).map((style) => (
              <button
                key={style}
                onClick={() => onCursorStyleChange(style)}
                className={cn(
                  "flex-1 px-2 py-1 text-[11px] font-medium rounded-md transition-all duration-150 capitalize",
                  cursorStyle === style
                    ? "bg-accent text-foreground shadow-sm"
                    : "text-foreground/40 hover:text-foreground/70"
                )}
              >
                {style}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between">
          <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Cursor Color</Label>
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-foreground/50 tabular-nums uppercase">{cursorColor}</span>
            <input
              type="color"
              value={cursorColor}
              onChange={(e) => onCursorColorChange(e.target.value)}
              className="h-6 w-6 cursor-pointer rounded border border-border/20 bg-transparent p-0"
            />
          </div>
        </div>
        <div className="flex items-center justify-between">
          <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Accent Color</Label>
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-foreground/50 tabular-nums uppercase">{accentColor}</span>
            <input
              type="color"
              value={accentColor}
              onChange={(e) => onAccentColorChange(e.target.value)}
              className="h-6 w-6 cursor-pointer rounded border border-border/20 bg-transparent p-0"
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Cursor Size</span>
            <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{Math.round((cursorScale[0] ?? 1) * 100)}%</span>
          </div>
          <Slider
            value={cursorScale}
            onValueChange={onCursorScaleChange}
            min={1}
            max={3}
            step={0.1}
            fillVariant="warm"
            tickCount={5}
          />
          <div className="flex justify-between text-[10px] text-foreground/40 px-0.5">
            <span>100%</span>
            <span>150%</span>
            <span>200%</span>
            <span>250%</span>
            <span>300%</span>
          </div>
        </div>
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between">
            <div>
              <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Shadow</Label>
              <p className={cn("text-[10px] mt-0.5", "text-black/30 dark:text-foreground/45")}>Soft shadow behind cursor.</p>
            </div>
            <Switch checked={cursorShadowEnabled} onCheckedChange={onCursorShadowEnabledChange} className="scale-90" />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Spotlight</Label>
              <p className={cn("text-[10px] mt-0.5", "text-black/30 dark:text-foreground/45")}>Glow behind cursor for visibility.</p>
            </div>
            <Switch checked={cursorSpotlightEnabled} onCheckedChange={onCursorSpotlightEnabledChange} className="scale-90" />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Speed Scaling</Label>
              <p className={cn("text-[10px] mt-0.5", "text-black/30 dark:text-foreground/45")}>Shrink the cursor while it moves fast.</p>
            </div>
            <Switch checked={cursorSpeedScaleEnabled} onCheckedChange={onCursorSpeedScaleEnabledChange} className="scale-90" />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Click Animation</Label>
              <p className={cn("text-[10px] mt-0.5", "text-black/30 dark:text-foreground/45")}>Ripple effect on click.</p>
            </div>
            <Switch checked={cursorClickAnimationEnabled} onCheckedChange={onCursorClickAnimationEnabledChange} className="scale-90" />
          </div>
        </div>
      </SidebarSection>
      )}
      {shouldShowSection("zoom", ["zoom", "follow cursor", "track during zoom", "keep attention on motion and clicks"]) && (
      <SidebarSection
        sectionId="cursor-zoom"
        expanded={isSectionExpanded("cursor-zoom")}
        onToggle={toggleSection}
        icon={<ZoomInAreaIcon className="h-4 w-4 text-sky-400" />}
        title="Zoom"
        description="Link camera movement to cursor attention"
      >
        <div className={cn(
          "flex items-center justify-between rounded-xl bg-secondary p-3",
          isBrowserFallback && "opacity-50"
        )}>
          <div>
            <div className="flex items-center gap-1.5">
              <p className={cn("text-xs font-medium", "text-black/70 dark:text-foreground/80")}>Follow Cursor</p>
              {isBrowserFallback && <LockIcon size={10} className="text-amber-400/70" />}
            </div>
            <p className={cn("text-[10px] mt-0.5", "text-black/40 dark:text-foreground/50")}>Keep attention on motion and clicks.</p>
          </div>
          <Switch checked={autoZoom} onCheckedChange={onAutoZoomChange} className="scale-90" disabled={isBrowserFallback} />
        </div>
        <div className="flex items-center justify-between">
          <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Track During Zoom</Label>
          <Switch checked={followCursorZoom} onCheckedChange={onFollowCursorZoomChange} className="scale-90" disabled={!autoZoom || isBrowserFallback} />
        </div>
        <div className="mt-3 space-y-3 border-t border-border/20 pt-3">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Zoom profile</span>
              <span className={cn("text-[10px]", "text-black/35 dark:text-foreground/35")}>Start with Focus</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {zoomProfiles.map((profile) => (
                <button
                  key={profile.label}
                  type="button"
                  onClick={() => onZoomProfileSelect(profile)}
                  className={cn(
                    "rounded-lg border px-2 py-1.5 text-[10px] font-medium transition-colors active:scale-[0.98]",
                    "border-black/10 bg-black/[0.02] text-black/55 hover:bg-black/[0.06] dark:border-white/10 dark:bg-white/[0.03] dark:text-foreground/60 dark:hover:bg-white/[0.08]"
                  )}
                >
                  {profile.label}
                </button>
              ))}
            </div>
          </div>

          {!isBrowserFallback && (
            <div className="space-y-2 rounded-xl border border-primary/10 bg-primary/[0.03] p-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className={cn("text-xs font-medium", "text-black/70 dark:text-foreground/80")}>AI Tune Zoom</p>
                  <p className={cn("text-[10px] mt-0.5", "text-black/40 dark:text-foreground/50")}>
                    Let AI adjust zoom strength from cursor telemetry.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={isAiTuneLoading || !hasDataset}
                  onClick={handleAiClick}
                  className="h-7 gap-1 rounded-lg bg-primary/90 px-2.5 text-[11px] hover:bg-primary"
                >
                  {isAiTuneLoading ? (
                    <Loading01Icon className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <SparklesIcon className="h-3.5 w-3.5" />
                  )}
                  {!isConfigured || hasUnsavedChanges ? "Save & Tune" : "Tune"}
                </Button>
              </div>

              <div className="space-y-1.5">
                <label className="space-y-1">
                  <span className={cn("text-[10px]", "text-black/50 dark:text-foreground/58")}>Provider</span>
                  <select
                    value={configDraft.provider}
                    onChange={(event) => updateDraft({ provider: event.target.value as AiProvider })}
                    className="h-7 w-full rounded-lg border border-black/10 bg-secondary px-2 text-[11px] text-foreground outline-none dark:border-white/10"
                  >
                    {Object.entries(AI_PROVIDER_PRESETS).map(([value, preset]) => (
                      <option key={value} value={value}>{preset.label}</option>
                    ))}
                  </select>
                </label>

                {configDraft.provider !== "local" && (
                  <>
                    <label className="space-y-1">
                      <span className={cn("text-[10px]", "text-black/50 dark:text-foreground/58")}>Model</span>
                      <Input
                        value={configDraft.model}
                        onChange={(event) => updateDraft({ model: event.target.value })}
                        placeholder={AI_PROVIDER_PRESETS[configDraft.provider].defaultModel}
                        className="h-7 text-[11px]"
                      />
                    </label>

                    <Label className={cn("text-[10px]", "text-black/50 dark:text-foreground/58")}>
                      API key
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        type="password"
                        value={configDraft.apiKey}
                        onChange={(event) => updateDraft({ apiKey: event.target.value })}
                        placeholder={
                          configDraft.provider === "openai"
                            ? "sk-..."
                            : configDraft.provider === "custom"
                              ? "your-api-key"
                              : "sk-or-v1-..."
                        }
                        className="h-7 flex-1 text-[11px]"
                      />
                    </div>
                  </>
                )}

                {configDraft.provider === "custom" && (
                  <label className="space-y-1">
                    <span className={cn("text-[10px]", "text-black/50 dark:text-foreground/58")}>Base URL</span>
                    <Input
                      value={configDraft.baseUrl}
                      onChange={(event) => updateDraft({ baseUrl: event.target.value })}
                      placeholder="http://localhost:11434/v1"
                      className="h-7 text-[11px]"
                    />
                  </label>
                )}

                {configDraft.provider !== "local" && (
                  <p className={cn("text-[9px]", "text-black/35 dark:text-foreground/40")}>
                    Credentials are stored locally in your browser.
                  </p>
                )}

                {configDraft.provider === "local" && (
                  <p className={cn("text-[9px]", "text-black/35 dark:text-foreground/40")}>
                    Uses a built-in local model — no internet or API key required.
                  </p>
                )}
              </div>

              {aiTuneMessage && (
                <div
                  className={cn(
                    "flex items-start gap-1.5 rounded-lg p-2 text-[10px]",
                    aiTuneMessage.startsWith("Error") || aiTuneMessage.startsWith("Failed")
                      ? "bg-red-500/10 text-red-400"
                      : "bg-lime-500/10 text-lime-600 dark:text-lime-400"
                  )}
                >
                  {aiTuneMessage.startsWith("Error") || aiTuneMessage.startsWith("Failed") ? (
                    <Alert02Icon className="mt-0.5 h-3 w-3 shrink-0" />
                  ) : (
                    <SparklesIcon className="mt-0.5 h-3 w-3 shrink-0" />
                  )}
                  <span className="leading-tight">{aiTuneMessage}</span>
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Click zoom</span>
              <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{clickZoomStrength[0]?.toFixed(2)}x</span>
            </div>
            <Slider value={clickZoomStrength} onValueChange={onClickZoomStrengthChange} min={1.1} max={3.2} step={0.05} fillVariant="cool" tickCount={5} />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Idle zoom</span>
              <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{hoverZoomStrength[0]?.toFixed(2)}x</span>
            </div>
            <Slider value={hoverZoomStrength} onValueChange={onHoverZoomStrengthChange} min={1.0} max={1.6} step={0.05} fillVariant="cool" tickCount={4} />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Click hold</span>
              <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{clickZoomHold[0]?.toFixed(1)}s</span>
            </div>
            <Slider value={clickZoomHold} onValueChange={onClickZoomHoldChange} min={0.8} max={4.0} step={0.1} fillVariant="cool" tickCount={5} />
          </div>
        </div>
        <div className="flex items-center justify-between pt-2">
          <div>
            <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Ghost trail</Label>
            <p className={cn("text-[10px] mt-0.5", "text-black/35 dark:text-foreground/40")}>Subtle motion history behind the cursor.</p>
          </div>
          <Switch checked={cursorShowTrail} onCheckedChange={onCursorShowTrailChange} className="scale-90" />
        </div>
      </SidebarSection>
      )}
    </>
  );
}
