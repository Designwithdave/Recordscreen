import { useEffect, useState } from "react";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { clamp } from "@/lib/timeUtils";
import { getCursorPack, type CursorSourceMode } from "@/lib/cursorPack";
import { getCursorPackPreviewSvg } from "@/lib/cursorPackImporter";
import {
  cursorIsPostRecordEditable,
  cursorScopeLabel,
  pointerLockState,
} from "@/lib/cursorCaptureMode";
import {
  diagnoseCursor,
  primaryCursorProblem,
  type CursorDiagnostics,
} from "@/lib/cursorDiagnostics";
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

/**
 * One row answering "what cursor is this, and can I still change it?".
 *
 * Previously this was a saturated tinted card (green: "applied to the preview
 * and to the exported video") stacked directly above an amber warning saying the
 * cursor was already baked into the footage. Two blocks, opposite tones, and the
 * first one was false in exactly the case the second one described.
 *
 * The artwork comes from `getCursorPackPreviewSvg` — the same renderer
 * `CursorThemeGallery` uses — rather than `pack.thumbnail`, which is an empty
 * string for every built-in pack.
 */
function PointerStatus({
  cursorPackId,
  sourceMode,
  locked,
  reason,
  remedy,
}: {
  cursorPackId?: string | null;
  sourceMode: CursorSourceMode;
  locked: boolean;
  reason: string;
  remedy?: string;
}) {
  const pack = cursorPackId ? getCursorPack(cursorPackId) : null;
  const previewSvg = pack ? getCursorPackPreviewSvg(pack) : null;

  return (
    <div
      className={cn(
        "rounded-lg border px-2.5 py-2",
        locked ? "border-amber-500/25 bg-amber-500/[0.06]" : "border-border/10 bg-secondary/40"
      )}
    >
      <div className="flex items-center gap-2">
        {/* Artwork. Sized to the text beside it so the row stays one line. */}
        <span
          aria-hidden
          className={cn(
            "grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-md border border-border/15 bg-background/60",
            !previewSvg && "text-foreground/25"
          )}
        >
          {previewSvg ? (
            <span
              className="line-clamp-1 block h-full w-full [&>svg]:h-full [&>svg]:w-full"
              dangerouslySetInnerHTML={{ __html: previewSvg }}
            />
          ) : (
            <CursorPointer01Icon className="h-3.5 w-3.5" />
          )}
        </span>

        <span className="min-w-0 flex-1">
          <span className="block truncate text-[11px] font-medium leading-tight text-foreground/85">
            {pack ? pack.name : cursorPackId ? cursorPackId : "System cursor"}
          </span>
          <span
            className={cn(
              "block truncate text-[10px] leading-tight",
              locked ? "text-amber-600/85 dark:text-amber-300/75" : "text-foreground/40"
            )}
          >
            {cursorScopeLabel(sourceMode)}
          </span>
        </span>

        {/* Status is a word, not a colour. Colour alone is invisible to anyone
            who cannot distinguish the amber from the green. */}
        <span
          className={cn(
            "shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide",
            locked
              ? "bg-amber-500/15 text-amber-700 dark:text-amber-300/90"
              : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300/85"
          )}
        >
          {locked ? "Locked" : "Editable"}
        </span>
      </div>

      {locked && remedy && (
        <p className="mt-1.5 border-t border-amber-500/15 pt-1.5 text-[10px] leading-relaxed text-amber-700/90 dark:text-amber-300/75">
          {reason} {remedy}
        </p>
      )}
    </div>
  );
}

/**
 * Pointer status: which cursor is applied, and — if anything is stopping it
 * from being what the user asked for — what that is.
 *
 * This is the panel's answer to "I changed the cursor and nothing happened".
 * It exists because that question previously had no answer anywhere: the editor
 * reported on none of the inputs that decide what the overlay draws, so every
 * failure looked the same from the outside.
 */
function CursorStatus({
  diagnostics,
}: {
  diagnostics: CursorDiagnostics;
}) {
  const problem = primaryCursorProblem(diagnostics);
  const tone = problem
    ? problem.severity === "error"
      ? "border-red-500/30 bg-red-500/[0.07] text-red-700 dark:text-red-300/85"
      : problem.severity === "warning"
        ? "border-amber-500/25 bg-amber-500/[0.07] text-amber-700 dark:text-amber-300/85"
        : "border-border/10 bg-secondary/40 text-foreground/60"
    : "border-border/10 bg-secondary/40 text-foreground/60";

  return (
    <div className={cn("rounded-lg border px-2.5 py-2", tone)}>
      {/* Always visible: which cursor is actually applied. Having to infer this
          from a preview is part of why changing it felt unreliable. */}
      <p className="text-[11px] font-medium leading-tight">
        {diagnostics.summary}
      </p>

      {problem && (
        <>
          <p className="mt-1 text-[10px] font-medium leading-snug">{problem.title}</p>
          {problem.remedy && (
            <p className="mt-0.5 text-[10px] leading-relaxed opacity-80">
              {problem.remedy}
            </p>
          )}
        </>
      )}

      {diagnostics.problems.length > 1 && (
        <ul className="mt-1.5 space-y-0.5 border-t border-current/10 pt-1.5">
          {diagnostics.problems.slice(1).map((p) => (
            <li key={p.id} className="text-[10px] leading-snug opacity-70">
              • {p.title}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function CursorTab({
  sections,
  isBrowserFallback,
  cursorSourceMode,
  cursorPackId,
  onCursorPackChange,
  cursorDataset,
  cursorDiagnostics,
  showCursor,
  onShowCursorChange,
  cursorScale,
  onCursorScaleChange,
  cursorShadowEnabled,
  onCursorShadowEnabledChange,
  cursorSpotlightEnabled,
  onCursorSpotlightEnabledChange,
  cursorHighlightRingEnabled = false,
  onCursorHighlightRingEnabledChange,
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
  cursorBurnedIn,
  coverRecordedCursor,
  onCoverRecordedCursorChange,
  cursorCleanupEnabled,
  onCursorCleanupEnabledChange,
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

  const pointerLock = pointerLockState(cursorSourceMode ?? "system");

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
        {/*
          Cursor status.

          This replaces two stacked tinted cards — a green "applied to the
          preview and to the exported video" panel above an amber warning saying
          the cursor is baked into the footage. They contradicted each other,
          and the green one was simply false: in theme mode the export now skips
          the cursor pass entirely, so a pack cannot reach the exported video at
          all.

          One row, one status, one truthful scope line.
        */}
        <PointerStatus
          cursorPackId={cursorPackId}
          sourceMode={cursorSourceMode ?? "system"}
          locked={pointerLock.locked}
          reason={pointerLock.reason}
          remedy={pointerLock.remedy}
        />

        {/* Always-on status: which cursor is applied, and what is stopping it
            from being what the user asked for. Without this the panel silently
            swallows every such failure. */}
        {cursorDiagnostics && <CursorStatus diagnostics={cursorDiagnostics} />}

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
              {/*
                Only claim the export when the export will actually use it.
              */}
              <p className={cn("text-[10px] mb-2", "text-black/40 dark:text-foreground/50")}>
                {cursorIsPostRecordEditable(cursorSourceMode ?? "system")
                  ? "Swapping the pack updates the preview immediately and the exported file. The recorded cursor positions are unchanged."
                  : "Swapping the pack updates the preview. Theme mode exports your captured Windows cursor, so the pack cannot change the video."}
              </p>
              <CursorThemeGallery
                selectedPackId={cursorPackId}
                onSelectPack={onCursorPackChange}
                size="sm"
              />
            </CollapsibleContent>
          </Collapsible>
        )}
        {/*
          Appearance controls.

          In theme mode these are all inert on export — the renderer skips the
          cursor pass entirely because the real Windows cursor is already in the
          frames. Leaving nine switches and sliders looking live, then quietly
          dropping their effect at export, is the worst thing this panel could
          do: the user adjusts a glow, exports, and the glow is absent with no
          explanation anywhere.

          So they are disabled rather than lying, and the reason is already in
          `PointerStatus` directly above. The Zoom section below stays enabled —
          it transforms the frame around the cursor and is unaffected.
        */}
        <div
          className={cn(
            "space-y-2 transition-opacity duration-200",
            pointerLock.locked && "pointer-events-none opacity-40 select-none"
          )}
          /*
            `inert` rather than `aria-hidden`, because this subtree still
            contains focusable switches and sliders: marking a focusable
            subtree `aria-hidden` is an ARIA violation, and `pointer-events-none`
            alone leaves it reachable by keyboard — which would tab the user
            through controls that do nothing. React 18 does not type `inert`, so
            it goes through a spread.
          */
          {...(pointerLock.locked ? ({ inert: "" } as Record<string, string>) : {})}
        >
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
        {/*
          Cover control.

          A cursor already rasterised into the video cannot be removed — there is
          no inpainting anywhere in this codebase. So the only way to be left with
          just the studio cursor is to draw it slightly larger, directly on top.
          That is on by default when the dataset says the footage contains a
          cursor, but it is a real control rather than a derived read-only value:
          `cursorBurnedIn` records what the capture *asked* for, so a silently
          ignored `cursor: "never"` leaves it claiming "clean" while the footage
          plainly shows the Windows pointer. Someone watching that in the preview
          should be able to fix it without re-recording.
        */}
        {/*
          Pixel repair.

          Drawing a bigger cursor over the baked one only mostly works — the
          arrow's outline survives around it at any size the replacement still
          looks right. This actually repairs the pixels: the cursor's box is
          rebuilt from a per-pixel median of frames where the pointer was
          elsewhere, which is why the background comes back and the cursor does
          not. It needs its own short pass over the video before encoding, so it
          is opt-in rather than automatic.
        */}
        <div className="flex items-start justify-between gap-3 rounded-lg border border-border/10 bg-secondary/40 px-2.5 py-2">
          <div className="min-w-0">
            <Label className={cn("text-[11px]", "text-black/60 dark:text-foreground/70")}>
              Erase the recorded cursor
            </Label>
            <p className={cn("text-[10px] mt-0.5 leading-snug", "text-black/35 dark:text-foreground/45")}>
              Repairs the pixels behind the cursor from frames where it was
              elsewhere. Cleanest result; costs a short extra pass over the video.
              Content that genuinely moves under the cursor may smear slightly.
            </p>
          </div>
          <Switch
            checked={cursorCleanupEnabled}
            onCheckedChange={onCursorCleanupEnabledChange}
            className="mt-0.5 scale-90 shrink-0"
          />
        </div>

        <div className="flex items-start justify-between gap-3 rounded-lg border border-border/10 bg-secondary/40 px-2.5 py-2">
          <div className="min-w-0">
            <Label className={cn("text-[11px]", "text-black/60 dark:text-foreground/70")}>
              Hide the recorded cursor
            </Label>
            <p className={cn("text-[10px] mt-0.5 leading-snug", "text-black/35 dark:text-foreground/45")}>
              {cursorBurnedIn
                ? "This recording captured the Windows cursor. It cannot be erased, so the studio cursor is drawn larger on top of it."
                : "Turn on if a Windows cursor shows in the video that the studio cursor is not covering."}
            </p>
          </div>
          <Switch
            checked={coverRecordedCursor}
            onCheckedChange={onCoverRecordedCursorChange}
            className="mt-0.5 scale-90 shrink-0"
          />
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
              <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Highlight Ring</Label>
              <p className={cn("text-[10px] mt-0.5", "text-black/30 dark:text-foreground/45")}>Ring that tracks the cursor.</p>
            </div>
            <Switch checked={cursorHighlightRingEnabled} onCheckedChange={onCursorHighlightRingEnabledChange ?? (() => {})} className="scale-90" />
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
