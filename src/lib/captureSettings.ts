/**
 * captureSettings
 *
 * Single source of truth for everything the user can configure about a capture
 * before the encoder starts: output resolution, frame rate, container/codec,
 * video bitrate, and microphone format.
 *
 * Rules that this module exists to enforce:
 *  1. Every value the UI shows is a value the encoder actually receives. There
 *     are no decorative read-only rows.
 *  2. A setting can never exceed what the captured source can supply. The UI
 *     asks {@link describeResolutionAvailability} what to show instead of
 *     guessing.
 *  3. Defaults are derived, not duplicated. Changing the bitrate model here
 *     changes what the UI reports everywhere.
 *
 * Everything is a pure function so it can be unit tested without a DOM.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ResolutionId = "720p" | "1080p" | "1440p" | "4K";

/**
 * `"source"` records at whatever the captured display/window natively is and
 * never resamples. It is the default because resampling is lossy in both
 * directions.
 */
export type ResolutionSetting = ResolutionId | "source";

export type FrameRateId = 24 | 30 | 60;

/** `"auto"` picks 60 fps on a high-refresh display and 30 fps otherwise. */
export type FrameRateSetting = FrameRateId | "auto";

export type ContainerId = "webm-vp9" | "webm-vp8";

export type AudioSampleRateId = 44100 | 48000;

export type QualityPresetId = "auto" | "high" | "balanced" | "compact";

/** `null` means the user has hand-tuned a combination that matches no preset. */
export type QualityPresetSetting = QualityPresetId | null;

// ---------------------------------------------------------------------------
// Spec tables
// ---------------------------------------------------------------------------

export interface ResolutionSpec {
  id: ResolutionSetting;
  label: string;
  width: number;
  height: number;
  /** Plain-language hint shown under the control. */
  use: string;
}

/** A named rung of the resolution ladder — never `"source"`. */
export interface NamedResolutionSpec extends Omit<ResolutionSpec, "id"> {
  id: ResolutionId;
}

const RESOLUTION_LADDER: readonly NamedResolutionSpec[] = [
  { id: "720p", label: "720p", width: 1280, height: 720, use: "Smallest file" },
  { id: "1080p", label: "1080p", width: 1920, height: 1080, use: "Standard for demos" },
  { id: "1440p", label: "1440p", width: 2560, height: 1440, use: "Crisp on dense UI" },
  { id: "4K", label: "4K", width: 3840, height: 2160, use: "Maximum detail" },
] as const;

/** The selectable rungs of the ladder. `id` is narrowed so callers can map over it. */
export const RESOLUTIONS: readonly NamedResolutionSpec[] = RESOLUTION_LADDER;

export const SOURCE_RESOLUTION_SPEC: ResolutionSpec = {
  id: "source",
  label: "Source (native)",
  width: 0,
  height: 0,
  use: "Match the captured display",
};

export interface FrameRateSpec {
  id: FrameRateId;
  label: string;
  use: string;
}

export const FRAME_RATES: readonly FrameRateSpec[] = [
  { id: 24, label: "24 fps", use: "Cinematic, film-like motion" },
  { id: 30, label: "30 fps", use: "Demos, tutorials, documents" },
  { id: 60, label: "60 fps", use: "Fast motion, games, cursor work" },
] as const;

/** Frame rates at or above this refresh rate get 60 fps under `"auto"`. */
export const HIGH_REFRESH_HZ = 55;

export interface ContainerSpec {
  id: ContainerId;
  label: string;
  /** Compact label for tight layouts. */
  shortLabel: string;
  /**
   * Codec-identifying MIME types in preference order. These are what capability
   * detection probes — the generic `video/webm` fallback is deliberately excluded
   * because every browser supports it, which would make every container look
   * available and defeat the check.
   */
  codecs: readonly string[];
  use: string;
}

export const CONTAINERS: readonly ContainerSpec[] = [
  {
    id: "webm-vp9",
    label: "WebM (VP9)",
    shortLabel: "VP9",
    codecs: ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp9"],
    use: "Best quality per megabyte",
  },
  {
    id: "webm-vp8",
    label: "WebM (VP8)",
    shortLabel: "VP8",
    codecs: ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp8"],
    use: "Fastest encode, widest playback support",
  },
] as const;

/**
 * Last-resort MIME type handed to `MediaRecorder` when no codec-specific type is
 * supported. Applied only at construction time, never during capability checks.
 */
export const GENERIC_WEBM_MIME = "video/webm";

export interface AudioSampleRateSpec {
  id: AudioSampleRateId;
  label: string;
}

export const AUDIO_SAMPLE_RATES: readonly AudioSampleRateSpec[] = [
  { id: 44100, label: "44.1 kHz" },
  { id: 48000, label: "48 kHz" },
] as const;

export interface AudioBitrateSpec {
  id: number;
  label: string;
}

export const AUDIO_BITRATES: readonly AudioBitrateSpec[] = [
  { id: 96_000, label: "96 kbps" },
  { id: 128_000, label: "128 kbps" },
  { id: 192_000, label: "192 kbps" },
] as const;

// ---------------------------------------------------------------------------
// Settings shape
// ---------------------------------------------------------------------------

export interface CaptureSettings {
  /** `null` once the combination no longer matches any preset exactly. */
  preset: QualityPresetSetting;
  resolution: ResolutionSetting;
  frameRate: FrameRateSetting;
  /** `"auto"` derives the bitrate from resolution, frame rate, and preset. */
  videoBitrate: number | "auto";
  container: ContainerId;
  audioSampleRate: AudioSampleRateId;
  audioBitrate: number;
}

export const DEFAULT_CAPTURE_SETTINGS: CaptureSettings = {
  preset: "auto",
  resolution: "source",
  frameRate: "auto",
  videoBitrate: "auto",
  container: "webm-vp9",
  audioSampleRate: 48000,
  audioBitrate: 128_000,
};

/** Bitrate tiers that scale the derived video bitrate. */
export type BitrateTier = "compact" | "balanced" | "high";

// ---------------------------------------------------------------------------
// Bitrate model
// ---------------------------------------------------------------------------

/**
 * Screen content is mostly flat colour and text, so it compresses far better
 * than camera footage. ~0.09 bits per pixel per frame keeps small UI text
 * legible at 1080p60 while staying well under the encoder's practical ceiling.
 */
const BITS_PER_PIXEL_PER_FRAME = 0.09;

const BITRATE_TIER_SCALE: Record<BitrateTier, number> = {
  compact: 0.55,
  balanced: 1,
  high: 1.5,
};

const MIN_VIDEO_BITRATE = 1_000_000;
const MAX_VIDEO_BITRATE = 60_000_000;
const BITRATE_STEP = 500_000;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Snaps to the nearest 0.5 Mbps so the UI never shows `7.3 Mbps`. */
function quantizeBitrate(bitsPerSecond: number): number {
  const stepped = Math.round(bitsPerSecond / BITRATE_STEP) * BITRATE_STEP;
  return clamp(stepped, MIN_VIDEO_BITRATE, MAX_VIDEO_BITRATE);
}

/**
 * Derived video bitrate for a resolution / frame rate / quality tier.
 * This is the only place the numbers come from — the settings readout, the
 * encoder, and the file-size estimate all call it.
 */
export function recommendedVideoBitrate(
  resolution: ResolutionId,
  frameRate: number,
  tier: BitrateTier = "balanced"
): number {
  const spec = getResolution(resolution);
  const raw =
    spec.width * spec.height * frameRate * BITS_PER_PIXEL_PER_FRAME * BITRATE_TIER_SCALE[tier];
  return quantizeBitrate(raw);
}

/**
 * The selectable bitrates for a given resolution / frame rate / quality tier:
 * the recommendation plus sensible headroom below and above it, always including
 * the recommendation.
 */
export function bitrateLadder(
  resolution: ResolutionId,
  frameRate: number,
  tier: BitrateTier = "balanced"
): number[] {
  const recommended = recommendedVideoBitrate(resolution, frameRate, tier);
  const multiples = [0.5, 0.75, 1, 1.25, 1.5, 2];
  const values = new Set<number>(multiples.map((m) => quantizeBitrate(recommended * m)));
  values.add(recommended);
  return Array.from(values).sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

export function getResolution(id: ResolutionSetting): ResolutionSpec {
  if (id === "source") return SOURCE_RESOLUTION_SPEC;
  return getNamedResolution(id);
}

/** Looks up a real rung of the ladder. Never returns the `"source"` entry. */
export function getNamedResolution(id: ResolutionId): NamedResolutionSpec {
  return RESOLUTION_LADDER.find((r) => r.id === id) ?? RESOLUTION_LADDER[1];
}

export function isResolutionId(id: unknown): id is ResolutionId {
  return typeof id === "string" && RESOLUTIONS.some((r) => r.id === id);
}

export function isFrameRateId(id: unknown): id is FrameRateId {
  return typeof id === "number" && FRAME_RATES.some((f) => f.id === id);
}

export function isAudioSampleRateId(id: unknown): id is AudioSampleRateId {
  return typeof id === "number" && AUDIO_SAMPLE_RATES.some((a) => a.id === id);
}

export function isContainerId(id: unknown): id is ContainerId {
  return typeof id === "string" && CONTAINERS.some((c) => c.id === id);
}

export function isQualityPresetId(id: unknown): id is QualityPresetId {
  return typeof id === "string" && (["auto", "high", "balanced", "compact"] as const).includes(id as QualityPresetId);
}

export function getContainer(id: ContainerId): ContainerSpec {
  return CONTAINERS.find((c) => c.id === id) ?? CONTAINERS[0];
}

/** The quality tier a preset represents, or `null` for `auto` / custom. */
export function presetTier(preset: QualityPresetSetting): BitrateTier | null {
  if (preset === "high" || preset === "balanced" || preset === "compact") return preset;
  return null;
}

// ---------------------------------------------------------------------------
// Source / display awareness
// ---------------------------------------------------------------------------

export interface SourceInfo {
  width: number;
  height: number;
  /** Display refresh rate in Hz, when known. */
  refreshRate?: number;
}

/**
 * Largest resolution that does not upscale past the source.
 *
 * The encoder cannot invent detail, so offering 4K on a 1080p display would be
 * a lie. The UI uses this to disable options rather than silently clamping.
 */
export function maxResolutionForSource(source: SourceInfo | null): ResolutionId {
  if (!source || source.height <= 0) return "4K";
  let best: ResolutionId = "720p";
  for (const spec of RESOLUTION_LADDER) {
    if (spec.height <= source.height) best = spec.id;
  }
  return best;
}

export interface ResolutionAvailability {
  available: boolean;
  /** Why it is unavailable, phrased for the user. Never empty when unavailable. */
  reason?: string;
  /** True when this option would resample the source *down*. */
  downscales: boolean;
}

/**
 * Whether a resolution option can be offered, and why not when it cannot.
 * `null` source means "not known yet" — everything is offered.
 */
export function describeResolutionAvailability(
  id: ResolutionId,
  source: SourceInfo | null
): ResolutionAvailability {
  const spec = getResolution(id);
  if (!source || source.height <= 0) {
    return { available: true, downscales: false };
  }
  if (spec.height > source.height) {
    return {
      available: false,
      reason: `Source is ${source.width}×${source.height} — ${spec.label} would upscale`,
      downscales: false,
    };
  }
  return { available: true, downscales: spec.height < source.height };
}

/** Resolves the `"auto"` frame rate against the source refresh rate. */
export function resolveFrameRate(setting: FrameRateSetting, source: SourceInfo | null): FrameRateId {
  if (setting !== "auto") return setting;
  const refresh = source?.refreshRate;
  if (typeof refresh === "number" && refresh >= HIGH_REFRESH_HZ) return 60;
  if (typeof refresh === "number" && refresh > 0) return 30;
  // Unknown refresh rate: 30 is the safe, widely-compatible default.
  return 30;
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

export interface QualityPresetSpec {
  id: QualityPresetId;
  label: string;
  description: string;
  /** Settings this preset applies. `null` fields are left untouched. */
  settings: {
    resolution: ResolutionSetting;
    frameRate: FrameRateSetting;
    videoBitrate: number | "auto";
    container: ContainerId;
  };
}

export const QUALITY_PRESETS: readonly QualityPresetSpec[] = [
  {
    id: "auto",
    label: "Auto",
    description: "Match your display, refresh rate included",
    settings: {
      resolution: "source",
      frameRate: "auto",
      videoBitrate: "auto",
      container: "webm-vp9",
    },
  },
  {
    id: "high",
    label: "High",
    description: "Native size, 60 fps, generous bitrate",
    settings: {
      resolution: "source",
      frameRate: 60,
      videoBitrate: "auto",
      container: "webm-vp9",
    },
  },
  {
    id: "balanced",
    label: "Balanced",
    description: "1080p at 30 fps — the everyday default",
    settings: {
      resolution: "1080p",
      frameRate: 30,
      videoBitrate: "auto",
      container: "webm-vp9",
    },
  },
  {
    id: "compact",
    label: "Compact",
    description: "Smaller files for quick sharing",
    settings: {
      resolution: "1080p",
      frameRate: 30,
      videoBitrate: "auto",
      container: "webm-vp8",
    },
  },
] as const;

export function getPreset(id: QualityPresetId): QualityPresetSpec {
  return QUALITY_PRESETS.find((p) => p.id === id) ?? QUALITY_PRESETS[0];
}

export function applyPreset(
  current: CaptureSettings,
  preset: QualityPresetId
): CaptureSettings {
  const { settings } = getPreset(preset);
  return {
    ...current,
    preset,
    resolution: settings.resolution,
    frameRate: settings.frameRate,
    videoBitrate: settings.videoBitrate,
    container: settings.container,
  };
}

/**
 * Which preset (if any) the current settings correspond to.
 *
 * Only the preset-owned fields are compared; audio settings are shared by every
 * preset and must not break the match. Returns `null` for a hand-tuned mix so
 * the UI can show "Custom" instead of falsely highlighting a chip.
 */
export function matchPreset(settings: CaptureSettings): QualityPresetSetting {
  for (const preset of QUALITY_PRESETS) {
    const { settings: target } = preset;
    if (
      settings.resolution === target.resolution &&
      settings.frameRate === target.frameRate &&
      settings.videoBitrate === target.videoBitrate &&
      settings.container === target.container
    ) {
      return preset.id;
    }
  }
  return null;
}

/**
 * Applies a single field change and re-derives the preset.
 *
 * Selecting a preset is *not* routed through here (it uses {@link applyPreset})
 * so that the preset it just applied survives.
 */
export function updateCaptureSettings<K extends keyof CaptureSettings>(
  current: CaptureSettings,
  key: K,
  value: CaptureSettings[K]
): CaptureSettings {
  const presetFields: (keyof CaptureSettings)[] = [
    "resolution",
    "frameRate",
    "videoBitrate",
    "container",
  ];
  const next: CaptureSettings = { ...current, [key]: value };
  if (key === "preset" || !presetFields.includes(key)) return next;
  next.preset = matchPreset(next);
  return next;
}

// ---------------------------------------------------------------------------
// Normalization (hydration + defensive parsing)
// ---------------------------------------------------------------------------

function snapToNearest<T extends number>(value: number, options: readonly T[]): T {
  let best = options[0];
  let bestDistance = Math.abs(value - best);
  for (const option of options) {
    const distance = Math.abs(value - option);
    if (distance < bestDistance) {
      best = option;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Coerces arbitrary parsed JSON into valid settings.
 *
 * Anything unrecognised falls back to the default rather than throwing, so a
 * stale or hand-edited storage entry can never brick the recorder.
 */
export function normalizeCaptureSettings(input: unknown): CaptureSettings {
  if (!input || typeof input !== "object") return { ...DEFAULT_CAPTURE_SETTINGS };
  const raw = input as Partial<Record<keyof CaptureSettings, unknown>>;

  const resolution: ResolutionSetting =
    raw.resolution === "source" || isResolutionId(raw.resolution)
      ? raw.resolution
      : DEFAULT_CAPTURE_SETTINGS.resolution;

  const frameRate: FrameRateSetting =
    raw.frameRate === "auto" || isFrameRateId(raw.frameRate)
      ? raw.frameRate
      : DEFAULT_CAPTURE_SETTINGS.frameRate;

  const videoBitrate: number | "auto" =
    raw.videoBitrate === "auto" ||
    (typeof raw.videoBitrate === "number" &&
      Number.isFinite(raw.videoBitrate) &&
      raw.videoBitrate >= MIN_VIDEO_BITRATE &&
      raw.videoBitrate <= MAX_VIDEO_BITRATE)
      ? (raw.videoBitrate as number | "auto")
      : DEFAULT_CAPTURE_SETTINGS.videoBitrate;

  const audioBitrate =
    typeof raw.audioBitrate === "number" && AUDIO_BITRATES.some((a) => a.id === raw.audioBitrate)
      ? raw.audioBitrate
      : DEFAULT_CAPTURE_SETTINGS.audioBitrate;

  const normalized: CaptureSettings = {
    preset: isQualityPresetId(raw.preset) ? raw.preset : null,
    resolution,
    frameRate,
    videoBitrate,
    container: isContainerId(raw.container) ? raw.container : DEFAULT_CAPTURE_SETTINGS.container,
    audioSampleRate: isAudioSampleRateId(raw.audioSampleRate)
      ? raw.audioSampleRate
      : DEFAULT_CAPTURE_SETTINGS.audioSampleRate,
    audioBitrate,
  };

  // Trust the values, not the stored preset label.
  normalized.preset = matchPreset(normalized);
  return normalized;
}

// ---------------------------------------------------------------------------
// Resolution — the single answer the encoder and the UI both read
// ---------------------------------------------------------------------------

export interface ResolvedCaptureProfile {
  /** `null` means "whatever the source natively is" — no constraint is sent. */
  targetWidth: number | null;
  targetHeight: number | null;
  /** Always concrete, never `"auto"`. */
  frameRate: number;
  videoBitrate: number;
  audioSampleRate: number;
  audioBitrate: number;
  container: ContainerId;
  /**
   * Dimensions the recorder will actually produce, which is the source size
   * when `targetWidth` is `null`. `null` when the source is not known yet.
   */
  outputWidth: number | null;
  outputHeight: number | null;
}

export function resolveCaptureProfile(
  settings: CaptureSettings,
  source: SourceInfo | null = null
): ResolvedCaptureProfile {
  const frameRate = resolveFrameRate(settings.frameRate, source);
  const target: NamedResolutionSpec | null =
    settings.resolution === "source" ? null : getNamedResolution(settings.resolution);

  // Bitrate follows the pixels actually being encoded. Under `"source"` that is
  // the source size, so the nearest rung to the source stands in for it;
  // otherwise it is simply the resolution that was asked for.
  //
  // Read from `settings.resolution` rather than `target?.id`: the spec's `id` is
  // widened to `ResolutionSetting` for the `"source"` pseudo-entry, so the
  // lookup cannot prove it is a rung — but at this point in the function it is
  // one, because `"source"` took the other branch.
  const bitrateResolution: ResolutionId =
    settings.resolution === "source"
      ? source
        ? nearestResolutionId(source.height)
        : "1080p"
      : settings.resolution;

  const tier = presetTier(settings.preset) ?? "balanced";
  const videoBitrate =
    settings.videoBitrate === "auto"
      ? recommendedVideoBitrate(bitrateResolution, frameRate, tier)
      : settings.videoBitrate;

  return {
    targetWidth: target?.width ?? null,
    targetHeight: target?.height ?? null,
    frameRate,
    videoBitrate,
    audioSampleRate: settings.audioSampleRate,
    audioBitrate: settings.audioBitrate,
    container: settings.container,
    outputWidth: target?.width ?? source?.width ?? null,
    outputHeight: target?.height ?? source?.height ?? null,
  };
}

/** The largest named resolution that fits within `height` without upscaling. */
export function nearestResolutionId(height: number): ResolutionId {
  return maxResolutionForSource({ width: 0, height });
}

// ---------------------------------------------------------------------------
// Container capability detection
// ---------------------------------------------------------------------------

/** Injected so the recorder never reaches for `MediaRecorder` at module scope. */
export interface CodecProbe {
  isTypeSupported: (mimeType: string) => boolean;
}

export function getCodecProbe(): CodecProbe | null {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return null;
  }
  return { isTypeSupported: (mime) => MediaRecorder.isTypeSupported(mime) };
}

/**
 * MIME types to hand to `MediaRecorder`, best first.
 *
 * Falls back to generic `video/webm` so a browser that supports WebM but not the
 * requested codec still records, rather than failing outright.
 */
export function mimeTypeCandidates(container: ContainerId, probe: CodecProbe | null): string[] {
  if (!probe) return [GENERIC_WEBM_MIME];
  const supported = getContainer(container).codecs.filter((mime) => probe.isTypeSupported(mime));
  return supported.length > 0 ? [...supported, GENERIC_WEBM_MIME] : [GENERIC_WEBM_MIME];
}

/**
 * First codec-specific MIME type the browser accepts for this container.
 *
 * Returns `null` when the codec itself is unsupported — that is the signal the
 * settings UI uses to disable the option with a reason.
 */
export function pickMimeType(container: ContainerId, probe: CodecProbe | null): string | null {
  if (!probe) return null;
  return getContainer(container).codecs.find((mime) => probe.isTypeSupported(mime)) ?? null;
}

/** The MIME type to actually record with. Never `null` — falls back to WebM. */
export function resolveRecordingMimeType(
  container: ContainerId,
  probe: CodecProbe | null
): string {
  return mimeTypeCandidates(container, probe)[0];
}

export function isContainerSupported(container: ContainerId, probe: CodecProbe | null): boolean {
  return pickMimeType(container, probe) !== null;
}

/** Containers the browser can actually encode, in preference order. */
export function availableContainers(probe: CodecProbe | null): ContainerId[] {
  return CONTAINERS.map((c) => c.id).filter((id) => isContainerSupported(id, probe));
}

// ---------------------------------------------------------------------------
// Formatting — used by the settings readout and the recording summary
// ---------------------------------------------------------------------------

export function formatBitrate(bitsPerSecond: number): string {
  if (bitsPerSecond >= 1_000_000) {
    const mbps = bitsPerSecond / 1_000_000;
    const rounded = Math.round(mbps * 2) / 2;
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} Mbps`;
  }
  return `${Math.round(bitsPerSecond / 1000)} kbps`;
}

/** Combined video + audio throughput. */
export function totalBitrate(profile: ResolvedCaptureProfile): number {
  return profile.videoBitrate + profile.audioBitrate;
}

/**
 * Projected file size for a recording of `minutes` at the current settings.
 * Returns `null` when there is not enough information to be honest about it.
 */
export function estimateFileSizeBytes(
  profile: ResolvedCaptureProfile,
  minutes: number
): number | null {
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  if (profile.videoBitrate <= 0) return null;
  return Math.round((totalBitrate(profile) / 8) * minutes * 60);
}

const SIZE_UNITS = ["B", "KB", "MB", "GB"] as const;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < SIZE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const decimals = value >= 100 || Number.isInteger(value) ? 0 : 1;
  return `${value.toFixed(decimals)} ${SIZE_UNITS[unitIndex]}`;
}

export function formatDimensions(width: number | null, height: number | null): string {
  if (!width || !height) return "Source resolution";
  return `${width}×${height}`;
}