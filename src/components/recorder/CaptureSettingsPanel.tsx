/**
 * CaptureSettingsPanel
 *
 * The single UI for capture quality. It is rendered by both the Settings modal
 * and the Recording workspace tab so the two can never drift apart again.
 *
 * Shape follows what desktop recorders converged on: a one-click quality preset
 * first, the individual encoder controls behind an "Advanced" disclosure, and a
 * live readout of what will actually be produced. Nothing here is decorative —
 * every row writes to the store and is read back by the encoder.
 */

import * as React from "react";
import {
  ArrowDown01Icon,
  CheckmarkCircle01Icon,
  InformationCircleIcon,
  LockIcon,
  UnfoldLessIcon,
  UnfoldMoreIcon,
} from "hugeicons-react";

import { cn } from "@/lib/utils";
import {
  AUDIO_BITRATES,
  AUDIO_SAMPLE_RATES,
  CONTAINERS,
  FRAME_RATES,
  QUALITY_PRESETS,
  RESOLUTIONS,
  bitrateLadder,
  describeResolutionAvailability,
  estimateFileSizeBytes,
  formatBitrate,
  formatBytes,
  formatDimensions,
  getCodecProbe,
  getContainer,
  getResolution,
  isContainerSupported,
  matchPreset,
  nearestResolutionId,
  presetTier,
  recommendedVideoBitrate,
  resolveCaptureProfile,
  SOURCE_RESOLUTION_SPEC,
  totalBitrate,
  type AudioSampleRateId,
  type CaptureSettings,
  type QualityPresetId,
  type ResolutionId,
  type ResolutionAvailability,
  type ResolutionSetting,
  type ResolvedCaptureProfile,
  type SourceInfo,
} from "@/lib/captureSettings";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export type CaptureSettingsPanelProps = {
  settings: CaptureSettings;
  /** Merges one field change and re-derives the preset. */
  onSettingChange: <K extends keyof CaptureSettings>(key: K, value: CaptureSettings[K]) => void;
  onApplyPreset: (preset: QualityPresetId) => void;
  /** The encoder's resolved configuration, straight from the recorder. */
  captureProfile: ResolvedCaptureProfile;
  /** Real source geometry, or `null` before capture starts. */
  sourceInfo: SourceInfo | null;
  /** Locks every control, e.g. while a recording is running. */
  disabled?: boolean;
  /** Shown in place of the controls' normal helper text. */
  disabledReason?: string;
  className?: string;
};

/* ── Local styles ──────────────────────────────────────────────────────────── */

const SECTION_LABEL =
  "flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-foreground/40";

const ROW_LABEL = "text-xs text-foreground/60";

/** Width that fits "Source (native)" without truncating the widest option. */
const TRIGGER_CLASS = "h-8 w-[9.5rem] rounded-lg bg-background/40 text-xs";

const ESTIMATE_MINUTES = 1;

/* ── Preset chips ──────────────────────────────────────────────────────────── */

type PresetChipProps = {
  preset: (typeof QUALITY_PRESETS)[number];
  active: boolean;
  disabled: boolean;
  summary: string;
  onSelect: () => void;
};

function PresetChip({ preset, active, disabled, summary, onSelect }: PresetChipProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      disabled={disabled}
      onClick={onSelect}
      title={preset.description}
      className={cn(
        "flex flex-col items-start gap-2 rounded-xl border px-2.5 py-2 text-left transition-[background-color,border-color,opacity] duration-150",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
        "disabled:cursor-not-allowed disabled:opacity-50",
        active
          ? "border-primary/35 bg-primary/10"
          : "border-border/10 bg-background/40 hover:border-border/20 hover:bg-background/70"
      )}
    >
      <span className="flex w-full items-start justify-between gap-3">
        <span className="flex min-w-0 flex-col gap-1">
          <span
            className={cn(
              "text-xs font-semibold",
              active ? "text-foreground" : "text-foreground/70"
            )}
          >
            {preset.label}
          </span>
          <span className="preset-chip-description">{preset.description}</span>
        </span>
        {active && <CheckmarkCircle01Icon className="h-3.5 w-3.5 shrink-0 text-primary" />}
      </span>
      <span className="font-mono text-[10px] tabular-nums text-foreground/40">{summary}</span>
    </button>
  );
}

/* ── Row helpers ───────────────────────────────────────────────────────────── */

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] leading-snug text-foreground/40">{children}</p>;
}

function Row({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-4">
        <label htmlFor={htmlFor} className={ROW_LABEL}>
          {label}
        </label>
        {children}
      </div>
      {hint && <Hint>{hint}</Hint>}
    </div>
  );
}

/* ── Panel ─────────────────────────────────────────────────────────────────── */

export default function CaptureSettingsPanel({
  settings,
  onSettingChange,
  onApplyPreset,
  captureProfile,
  sourceInfo,
  disabled = false,
  disabledReason,
  className,
}: CaptureSettingsPanelProps) {
  const [advancedOpen, setAdvancedOpen] = React.useState(false);

  // Codec support is a browser property, not a user setting — probed once.
  const [codecProbe] = React.useState(getCodecProbe);

  // The active chip reflects what the settings *actually* are, so a
  // hand-tuned combination shows no chip rather than a wrong one.
  const activePreset = React.useMemo(() => matchPreset(settings), [settings]);

  /**
   * Quality tier the encoder will use for an automatic bitrate. The ladder and
   * the "recommended" marker must be built from this same tier — otherwise a
   * Compact preset would be told its bitrate is 2× the one actually encoded.
   */
  const tier = presetTier(settings.preset) ?? "balanced";

  // Which resolution the bitrate ladder is built around. Under "source" that is
  // the nearest rung at or below the real source height.
  const bitrateResolution = React.useMemo(
    () =>
      settings.resolution === "source"
        ? sourceInfo
          ? nearestResolutionId(sourceInfo.height)
          : ("1080p" as ResolutionId)
        : settings.resolution,
    [settings.resolution, sourceInfo]
  );

  const ladder = React.useMemo(
    () => bitrateLadder(bitrateResolution, captureProfile.frameRate, tier),
    [bitrateResolution, captureProfile.frameRate, tier]
  );

  const recommended = React.useMemo(
    () => recommendedVideoBitrate(bitrateResolution, captureProfile.frameRate, tier),
    [bitrateResolution, captureProfile.frameRate, tier]
  );

  const estimatedBytes = React.useMemo(
    () => estimateFileSizeBytes(captureProfile, ESTIMATE_MINUTES),
    [captureProfile]
  );

  /**
   * The bitrate the encoder will use for the *current* resolution choice, which
   * is what the summary must show — not the ladder default.
   */
  const previewProfile = React.useMemo(
    () => resolveCaptureProfile(settings, sourceInfo),
    [settings, sourceInfo]
  );

  const presetSummaries = React.useMemo(() => {
    const map = new Map<QualityPresetId, string>();
    for (const preset of QUALITY_PRESETS) {
      const profile = resolveCaptureProfile(
        { ...settings, ...preset.settings, videoBitrate: preset.settings.videoBitrate },
        sourceInfo
      );
      map.set(
        preset.id,
        `${profile.frameRate}fps · ${formatBitrate(profile.videoBitrate)}`
      );
    }
    return map;
  }, [settings, sourceInfo]);

  const resolutionItems = React.useMemo(() => {
    const source = SOURCE_RESOLUTION_SPEC;
    const always: ResolutionAvailability = { available: true, downscales: false };
    return [
      {
        id: "source" as ResolutionSetting,
        label: source.label,
        dimensions: sourceInfo
          ? formatDimensions(sourceInfo.width, sourceInfo.height)
          : "Native",
        availability: always,
      },
      ...RESOLUTIONS.map((spec) => ({
        id: spec.id as ResolutionSetting,
        label: spec.label,
        dimensions: formatDimensions(spec.width, spec.height),
        availability: describeResolutionAvailability(spec.id, sourceInfo),
      })),
    ];
  }, [sourceInfo]);

  const activeBitrate = settings.videoBitrate === "auto" ? recommended : settings.videoBitrate;
  const selectedBitrateIndex = ladder.reduce((bestIndex, bitrate, index) =>
    Math.abs(bitrate - activeBitrate) < Math.abs((ladder[bestIndex] ?? bitrate) - activeBitrate)
      ? index
      : bestIndex, 0);

  const disabledHint = disabledReason ?? (disabled ? "Unavailable right now" : undefined);

  return (
    <TooltipProvider delayDuration={200}>
      <div className={cn("space-y-3", className)}>
        {/* ── Quality presets ─────────────────────────────────────────────── */}
        <section
          className="rounded-2xl border border-border/8 bg-secondary p-4"
          aria-labelledby="capture-quality-heading"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 id="capture-quality-heading" className={SECTION_LABEL}>
              Presets
            </h3>
            {activePreset === null && (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-foreground/70">
                Custom
              </span>
            )}
          </div>

          <div
            role="radiogroup"
            aria-label="Quality preset"
            className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
          >
            {QUALITY_PRESETS.map((preset) => (
              <PresetChip
                key={preset.id}
                preset={preset}
                active={activePreset === preset.id}
                disabled={disabled}
                summary={presetSummaries.get(preset.id) ?? ""}
                onSelect={() => onApplyPreset(preset.id)}
              />
            ))}
          </div>

          {disabledHint && <p className="mt-2 text-[11px] text-amber-500/80">{disabledHint}</p>}
        </section>

        {/* ── Advanced controls ───────────────────────────────────────────── */}
        <section className="overflow-hidden rounded-2xl border border-border/8 bg-secondary">
          <h3 className="sr-only">Advanced capture controls</h3>
          <button
            type="button"
            onClick={() => setAdvancedOpen((open) => !open)}
            aria-expanded={advancedOpen}
            aria-controls="capture-advanced"
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-background/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span className={SECTION_LABEL}>Advanced</span>
            <span className="flex items-center gap-2">
              <span className="font-mono text-[10px] tabular-nums text-foreground/40">
                {formatDimensions(previewProfile.outputWidth, previewProfile.outputHeight)} ·{" "}
                {previewProfile.frameRate} fps · {formatBitrate(previewProfile.videoBitrate)}
              </span>
              {advancedOpen ? (
                <UnfoldLessIcon className="h-4 w-4 text-foreground/40" />
              ) : (
                <UnfoldMoreIcon className="h-4 w-4 text-foreground/40" />
              )}
            </span>
          </button>

          {advancedOpen && (
            <div id="capture-advanced" className="space-y-4 border-t border-border/8 px-4 py-4">
              {/* Resolution */}
              <Row
                label="Resolution"
                htmlFor="capture-resolution"
                hint={
                  settings.resolution === "source"
                    ? sourceInfo
                      ? `Recording at the source's own ${formatDimensions(
                          sourceInfo.width,
                          sourceInfo.height
                        )} — no resampling.`
                      : "Records at whatever the captured source is. Pick a screen source to see its size."
                    : getResolution(settings.resolution).use
                }
              >
                <Select
                  value={settings.resolution}
                  onValueChange={(value) =>
                    onSettingChange("resolution", value as CaptureSettings["resolution"])
                  }
                  disabled={disabled}
                >
                  <SelectTrigger id="capture-resolution" className={TRIGGER_CLASS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {resolutionItems.map((item) => {
                      const suffix = item.availability.downscales ? " ↓" : "";
                      return (
                        <SelectItem
                          key={item.id}
                          value={item.id}
                          disabled={!item.availability.available}
                          className="flex items-center justify-between gap-3"
                        >
                          <span className="flex items-center gap-1.5">
                            {item.label}
                            {suffix && (
                              <ArrowDown01Icon className="h-3 w-3 text-foreground/40" />
                            )}
                            {!item.availability.available && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <InformationCircleIcon className="h-3.5 w-3.5 text-amber-500/70" />
                                </TooltipTrigger>
                                <TooltipContent side="left">
                                  {item.availability.reason}
                                </TooltipContent>
                              </Tooltip>
                            )}
                          </span>
                          <span className="font-mono text-[10px] text-foreground/40">
                            {item.dimensions}
                          </span>
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </Row>

              {/* Frame rate */}
              <div className="capture-rate-row">
                <div className="capture-rate-heading">
                  <span>Frame rate</span>
                  <span className="capture-rate-hint">
                    {settings.frameRate === "auto"
                      ? sourceInfo?.refreshRate
                        ? `Following the source's ${sourceInfo.refreshRate} Hz refresh rate.`
                        : "Following the source refresh rate."
                      : FRAME_RATES.find((frameRate) => frameRate.id === settings.frameRate)?.use}
                  </span>
                </div>
                <div className="capture-rate-segments" role="group" aria-label="Frame rate">
                  <button
                    type="button"
                    aria-pressed={settings.frameRate === "auto"}
                    disabled={disabled}
                    onClick={() => onSettingChange("frameRate", "auto")}
                  >Auto</button>
                  {FRAME_RATES.map((spec) => (
                    <button
                      key={spec.id}
                      type="button"
                      aria-pressed={settings.frameRate === spec.id}
                      disabled={disabled}
                      onClick={() => onSettingChange("frameRate", spec.id as CaptureSettings["frameRate"])}
                    >{spec.id}</button>
                  ))}
                </div>
              </div>

              {/* Video bitrate */}
              <Row
                label="Video Bitrate"
                htmlFor="capture-bitrate"
                hint={
                  settings.videoBitrate === "auto"
                    ? `Derived from ${formatDimensions(
                        previewProfile.outputWidth,
                        previewProfile.outputHeight
                      )} at ${previewProfile.frameRate} fps.`
                    : "Manual — quality will not adapt if you change resolution or frame rate."
                }
              >
                <div className="capture-bitrate-control">
                  <div className="capture-bitrate-readout">
                    <output htmlFor="capture-bitrate" className="capture-bitrate-value">
                      {formatBitrate(activeBitrate)}
                    </output>
                    <button
                      type="button"
                      role="switch"
                      aria-label="Automatic video bitrate"
                      aria-checked={settings.videoBitrate === "auto"}
                      className="capture-bitrate-auto"
                      disabled={disabled}
                      onClick={() => onSettingChange(
                        "videoBitrate",
                        settings.videoBitrate === "auto" ? recommended : "auto"
                      )}
                    >Auto</button>
                  </div>
                  <Slider
                    id="capture-bitrate"
                    aria-label="Video bitrate"
                    value={[selectedBitrateIndex]}
                    min={0}
                    max={Math.max(0, ladder.length - 1)}
                    step={1}
                    disabled={disabled || settings.videoBitrate === "auto"}
                    onValueChange={([index]) => onSettingChange("videoBitrate", ladder[Math.round(index)] ?? recommended)}
                  />
                  <div className="capture-bitrate-limits" aria-hidden="true">
                    <span>{formatBitrate(ladder[0] ?? recommended)}</span>
                    <span>{formatBitrate(ladder[ladder.length - 1] ?? recommended)}</span>
                  </div>
                </div>
              </Row>

              {/* Container */}
              <Row
                label="Container"
                htmlFor="capture-container"
                hint={
                  isContainerSupported(settings.container, codecProbe)
                    ? getContainer(settings.container).use
                    : `This browser cannot encode ${
                        getContainer(settings.container).shortLabel
                      }. It will be recorded as generic WebM instead.`
                }
              >
                <Select
                  value={settings.container}
                  onValueChange={(value) =>
                    onSettingChange("container", value as CaptureSettings["container"])
                  }
                  disabled={disabled}
                >
                  <SelectTrigger id="capture-container" className={TRIGGER_CLASS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CONTAINERS.map((container) => {
                      const supported = isContainerSupported(container.id, codecProbe);
                      return (
                        <SelectItem
                          key={container.id}
                          value={container.id}
                          disabled={!supported}
                          className="flex items-center justify-between gap-3"
                        >
                          <span className="flex items-center gap-1.5">
                            {container.label}
                            {!supported && (
                              <InformationCircleIcon className="h-3.5 w-3.5 text-amber-500/70" />
                            )}
                          </span>
                          <span className="text-[10px] text-foreground/40">{container.use}</span>
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </Row>

              {/* Audio */}
              <div className="space-y-2.5 border-t border-border/8 pt-3.5">
                <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-foreground/40">
                  Audio
                </p>

                <Row label="Sample Rate" htmlFor="capture-audio-rate">
                  <Select
                    value={String(settings.audioSampleRate)}
                    onValueChange={(value) =>
                      onSettingChange("audioSampleRate", Number(value) as AudioSampleRateId)
                    }
                    disabled={disabled}
                  >
                    <SelectTrigger id="capture-audio-rate" className={TRIGGER_CLASS}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {AUDIO_SAMPLE_RATES.map((spec) => (
                        <SelectItem key={spec.id} value={String(spec.id)}>
                          {spec.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Row>

                <Row label="Audio Bitrate" htmlFor="capture-audio-bitrate">
                  <Select
                    value={String(settings.audioBitrate)}
                    onValueChange={(value) => onSettingChange("audioBitrate", Number(value))}
                    disabled={disabled}
                  >
                    <SelectTrigger id="capture-audio-bitrate" className={TRIGGER_CLASS}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {AUDIO_BITRATES.map((spec) => (
                        <SelectItem key={spec.id} value={String(spec.id)}>
                          {spec.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Row>

                <p className="text-[11px] leading-snug text-foreground/40">
                  Voice is captured mono. 48 kHz matches video and avoids a resample on export;
                  44.1 kHz matches CD and some older microphones.
                </p>
              </div>
            </div>
          )}
        </section>

        {/* ── Live readout ────────────────────────────────────────────────── */}
        <section className="rounded-2xl border border-border/8 bg-secondary p-4">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h3 className={SECTION_LABEL}>
              {disabled ? (
                <LockIcon className="h-3.5 w-3.5" />
              ) : (
                <CheckmarkCircle01Icon className="h-3.5 w-3.5" />
              )}
              Output
            </h3>
            <span className="font-mono text-[10px] tabular-nums text-foreground/40">
              {estimatedBytes !== null ? `~${formatBytes(estimatedBytes)}/min` : ""}
            </span>
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
            <Readout
              label="Dimensions"
              value={formatDimensions(
                captureProfile.outputWidth,
                captureProfile.outputHeight
              )}
            />
            <Readout label="Frame rate" value={`${captureProfile.frameRate} fps`} />
            <Readout label="Video" value={formatBitrate(captureProfile.videoBitrate)} />
            <Readout label="Audio" value={formatBitrate(captureProfile.audioBitrate)} />
            <Readout label="Total" value={formatBitrate(totalBitrate(captureProfile))} />
            <Readout label="Format" value={getContainer(captureProfile.container).label} />
          </dl>
        </section>
      </div>
    </TooltipProvider>
  );
}

function Readout({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] uppercase tracking-[0.14em] text-foreground/35">{label}</dt>
      <dd className="truncate font-mono text-xs tabular-nums text-foreground/80">{value}</dd>
    </div>
  );
}
