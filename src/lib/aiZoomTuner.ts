/**
 * AI Zoom Tuner
 *
 * Uses OpenRouter to recommend zoom parameters after a recording is complete.
 * The model analyzes cursor telemetry statistics (not raw frames) and suggests
 * tuned values for the export keyframe generator and the editor preview sliders.
 */

import type { CursorDataset, NativeCursorSample } from "./nativeBridge";
import type { ZoomKeyframeGeneratorOptions } from "./zoomKeyframes";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AiZoomRecommendation {
  /** Short explanation of why these values were chosen. */
  reasoning: string;
  /** Strength of zoom on mouse clicks (1.1–3.2). */
  clickZoomStrength: number;
  /** Base follow/zoom level when cursor pauses (1.0–1.6). */
  hoverZoomStrength: number;
  /** How long a click zoom is held before returning (0.8–4.0 seconds). */
  clickZoomHold: number;
  /** Optional fine-tuned keyframe generator overrides. */
  generatorOptions?: Partial<ZoomKeyframeGeneratorOptions>;
}

export interface CursorDatasetStats {
  durationSeconds: number;
  totalSamples: number;
  totalClicks: number;
  totalScrolls: number;
  clicksPerMinute: number;
  scrollsPerMinute: number;
  meanVelocity: number;
  maxVelocity: number;
  hoverTimeRatio: number;
  motionIntentCount: number;
  regionThirds: {
    left: number;
    center: number;
    right: number;
    top: number;
    middle: number;
    bottom: number;
  };
  cursorTypes: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Provider configuration
// ---------------------------------------------------------------------------

export type AiProvider = "local" | "openrouter" | "openai" | "custom";

export interface AiProviderConfig {
  provider: AiProvider;
  apiKey: string;
  model: string;
  /** Optional custom base URL. Required when provider is "custom". */
  baseUrl?: string;
}

export const AI_PROVIDER_PRESETS: Record<
  AiProvider,
  { label: string; defaultModel: string; defaultBaseUrl: string }
> = {
  local: {
    label: "Local AI (no API key)",
    defaultModel: "",
    defaultBaseUrl: "",
  },
  openrouter: {
    label: "OpenRouter",
    defaultModel: "openai/gpt-4o-mini",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
  },
  openai: {
    label: "OpenAI",
    defaultModel: "gpt-4o-mini",
    defaultBaseUrl: "https://api.openai.com/v1",
  },
  custom: {
    label: "Custom (OpenAI-compatible)",
    defaultModel: "",
    defaultBaseUrl: "",
  },
};

const AI_PROVIDER_STORAGE_KEY = "screenrec-ai-provider";
const AI_API_KEY_STORAGE_KEY = "screenrec-ai-api-key";
const AI_MODEL_STORAGE_KEY = "screenrec-ai-model";
const AI_BASE_URL_STORAGE_KEY = "screenrec-ai-base-url";

export function getAiProviderConfig(): AiProviderConfig {
  try {
    const provider = (localStorage.getItem(AI_PROVIDER_STORAGE_KEY) as AiProvider) || "local";
    const preset = AI_PROVIDER_PRESETS[provider];
    const apiKey = localStorage.getItem(AI_API_KEY_STORAGE_KEY) || "";
    const model = localStorage.getItem(AI_MODEL_STORAGE_KEY) || preset.defaultModel;
    const baseUrl = localStorage.getItem(AI_BASE_URL_STORAGE_KEY) || preset.defaultBaseUrl;
    return { provider, apiKey, model, baseUrl };
  } catch {
    return { provider: "local", apiKey: "", model: "" };
  }
}

export function setAiProviderConfig(config: Partial<AiProviderConfig>): AiProviderConfig {
  const current = getAiProviderConfig();
  const next = { ...current, ...config };
  try {
    localStorage.setItem(AI_PROVIDER_STORAGE_KEY, next.provider);
    localStorage.setItem(AI_API_KEY_STORAGE_KEY, next.apiKey);
    localStorage.setItem(AI_MODEL_STORAGE_KEY, next.model);
    localStorage.setItem(AI_BASE_URL_STORAGE_KEY, next.baseUrl || AI_PROVIDER_PRESETS[next.provider].defaultBaseUrl);
  } catch {
    // Storage unavailable — ignore.
  }
  return next;
}

/** @deprecated Use getAiProviderConfig instead. */
export function getOpenRouterApiKey(): string | null {
  const config = getAiProviderConfig();
  return config.provider === "openrouter" ? config.apiKey : null;
}

/** @deprecated Use setAiProviderConfig instead. */
export function setOpenRouterApiKey(apiKey: string): void {
  setAiProviderConfig({ provider: "openrouter", apiKey });
}

/** @deprecated Use getAiProviderConfig instead. */
export function getOpenRouterModel(): string {
  const config = getAiProviderConfig();
  return config.provider === "openrouter" ? config.model : AI_PROVIDER_PRESETS.openrouter.defaultModel;
}

/** @deprecated Use setAiProviderConfig instead. */
export function setOpenRouterModel(model: string): void {
  setAiProviderConfig({ provider: "openrouter", model });
}

// ---------------------------------------------------------------------------
// Dataset statistics
// ---------------------------------------------------------------------------

export function computeCursorDatasetStats(dataset: CursorDataset): CursorDatasetStats {
  const durationSeconds = Math.max(0.1, dataset.duration);
  const samples = dataset.samples;
  const totalSamples = samples.length;
  const totalClicks = dataset.clicks.length;
  const totalScrolls = dataset.scrolls.length;

  let velocitySum = 0;
  let maxVelocity = 0;
  let hoverSamples = 0;
  let motionIntentCount = 0;
  const cursorTypes: Record<string, number> = {};

  let leftThird = 0;
  let centerThird = 0;
  let rightThird = 0;
  let topThird = 0;
  let middleThird = 0;
  let bottomThird = 0;

  for (const s of samples) {
    const v = s.velocity ?? 0;
    velocitySum += v;
    maxVelocity = Math.max(maxVelocity, v);
    if (s.hover) hoverSamples++;
    if (s.motionIntent) motionIntentCount++;

    const type = s.cursorType ?? "unknown";
    cursorTypes[type] = (cursorTypes[type] ?? 0) + 1;

    if (s.x < 33.33) leftThird++;
    else if (s.x < 66.66) centerThird++;
    else rightThird++;

    if (s.y < 33.33) topThird++;
    else if (s.y < 66.66) middleThird++;
    else bottomThird++;
  }

  const total = Math.max(1, totalSamples);
  const meanVelocity = velocitySum / total;

  return {
    durationSeconds,
    totalSamples,
    totalClicks,
    totalScrolls,
    clicksPerMinute: (totalClicks / durationSeconds) * 60,
    scrollsPerMinute: (totalScrolls / durationSeconds) * 60,
    meanVelocity,
    maxVelocity,
    hoverTimeRatio: hoverSamples / total,
    motionIntentCount,
    regionThirds: {
      left: leftThird / total,
      center: centerThird / total,
      right: rightThird / total,
      top: topThird / total,
      middle: middleThird / total,
      bottom: bottomThird / total,
    },
    cursorTypes,
  };
}

// ---------------------------------------------------------------------------
// Prompt construction
// ---------------------------------------------------------------------------

function formatStats(stats: CursorDatasetStats): string {
  const topCursorTypes = Object.entries(stats.cursorTypes)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([type, count]) => `${type}: ${count}`)
    .join(", ");

  return `Recording statistics:
- Duration: ${stats.durationSeconds.toFixed(1)}s
- Cursor samples: ${stats.totalSamples}
- Clicks: ${stats.totalClicks} (${stats.clicksPerMinute.toFixed(1)}/min)
- Scrolls: ${stats.totalScrolls} (${stats.scrollsPerMinute.toFixed(1)}/min)
- Mean cursor velocity: ${stats.meanVelocity.toFixed(1)} %/s
- Max cursor velocity: ${stats.maxVelocity.toFixed(1)} %/s
- Hover/dwell ratio: ${(stats.hoverTimeRatio * 100).toFixed(1)}%
- Motion-intent events: ${stats.motionIntentCount}
- Horizontal region distribution: left ${(stats.regionThirds.left * 100).toFixed(0)}%, center ${(stats.regionThirds.center * 100).toFixed(0)}%, right ${(stats.regionThirds.right * 100).toFixed(0)}%
- Vertical region distribution: top ${(stats.regionThirds.top * 100).toFixed(0)}%, middle ${(stats.regionThirds.middle * 100).toFixed(0)}%, bottom ${(stats.regionThirds.bottom * 100).toFixed(0)}%
- Top cursor types: ${topCursorTypes || "none"}`;
}

function buildPrompt(stats: CursorDatasetStats): string {
  return `You are a video editor assistant tuning a screen recording's auto-zoom effect.
Based on the cursor telemetry below, recommend three zoom parameters.

${formatStats(stats)}

Recommend values for:
1. clickZoomStrength — how strongly the camera zooms in on each mouse click. Range 1.10–3.20. Use higher values when clicks are sparse and need emphasis; lower values when clicks are frequent to avoid motion sickness.
2. hoverZoomStrength — the base zoom level when the cursor pauses or dwells. Range 1.00–1.60. Use higher values for slow, detailed workflows; lower values for fast, frantic movement.
3. clickZoomHold — how many seconds the click zoom stays at full strength before returning. Range 0.8–4.0. Use shorter holds for rapid click sequences; longer holds when the user pauses after a click to show a result.

Also briefly describe your reasoning (1–2 sentences).

Respond with ONLY a JSON object in this exact shape:
{
  "reasoning": "...",
  "clickZoomStrength": 1.85,
  "hoverZoomStrength": 1.12,
  "clickZoomHold": 2.2
}

Do not include markdown code fences or any extra text.`;
}

// ---------------------------------------------------------------------------
// AI API call (OpenAI-compatible)
// ---------------------------------------------------------------------------

export class AiZoomTunerError extends Error {
  constructor(
    message: string,
    public readonly code: "no_api_key" | "api_error" | "parse_error" | "validation_error"
  ) {
    super(message);
    this.name = "AiZoomTunerError";
  }
}

function sanitizeNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function extractJsonFromResponse(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("```")) {
    const withoutFence = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    return withoutFence.trim();
  }
  return trimmed;
}

function getEffectiveBaseUrl(config: AiProviderConfig): string {
  if (config.baseUrl?.trim()) return config.baseUrl.trim();
  return AI_PROVIDER_PRESETS[config.provider].defaultBaseUrl;
}

function getEffectiveModel(config: AiProviderConfig): string {
  if (config.model?.trim()) return config.model.trim();
  return AI_PROVIDER_PRESETS[config.provider].defaultModel;
}

/**
 * Built-in heuristic recommender. Runs entirely locally with no API call.
 * It analyzes cursor telemetry statistics and produces sensible zoom parameters.
 */
export function computeLocalZoomRecommendation(stats: CursorDatasetStats): AiZoomRecommendation {
  const clickDensity = stats.clicksPerMinute; // 0 to potentially 100+
  const meanVelocity = stats.meanVelocity; // %/s
  const hoverRatio = stats.hoverTimeRatio; // 0..1
  const durationMinutes = stats.durationSeconds / 60;

  // Normalize input signals to roughly -1..+1
  const clickDensityNorm = Math.tanh((clickDensity - 15) / 20); // centered around 15 clicks/min
  const velocityNorm = Math.tanh((meanVelocity - 30) / 40); // centered around 30 %/s
  const hoverNorm = Math.tanh((hoverRatio - 0.25) / 0.25); // centered around 25% hover

  // Click zoom: start at 1.85, reduce for dense/fast content, increase for sparse/slow.
  const clickZoomStrength = sanitizeNumber(
    1.85 - 0.4 * clickDensityNorm + 0.25 * hoverNorm - 0.15 * velocityNorm,
    1.1,
    3.2,
    1.85
  );

  // Hover zoom: higher when cursor dwells, lower when moving fast.
  const hoverZoomStrength = sanitizeNumber(
    1.12 + 0.25 * hoverNorm - 0.2 * velocityNorm,
    1.0,
    1.6,
    1.12
  );

  // Click hold: shorter for rapid click sequences / fast movement, longer for slow demos.
  const clickZoomHold = sanitizeNumber(
    2.2 - 0.6 * clickDensityNorm - 0.3 * velocityNorm + 0.3 * hoverNorm - 0.15 * Math.tanh(durationMinutes / 5),
    0.8,
    4.0,
    2.2
  );

  const densityWord = clickDensity > 25 ? "dense" : clickDensity < 5 ? "sparse" : "moderate";
  const paceWord = meanVelocity > 50 ? "fast-paced" : meanVelocity < 15 ? "slow" : "steady";

  return {
    reasoning: `Local AI tuned for ${densityWord} clicks and ${paceWord} cursor movement. No API call was needed.`,
    clickZoomStrength,
    hoverZoomStrength,
    clickZoomHold,
    generatorOptions: {
      clickScale: clickZoomStrength,
      hoverScale: hoverZoomStrength,
      clickHoldSecs: clickZoomHold,
    },
  };
}

export async function fetchZoomRecommendation(
  stats: CursorDatasetStats,
  config: AiProviderConfig
): Promise<AiZoomRecommendation> {
  if (!config.apiKey.trim()) {
    throw new AiZoomTunerError("API key is required.", "no_api_key");
  }

  const baseUrl = getEffectiveBaseUrl(config).replace(/\/$/, "");
  const model = getEffectiveModel(config);

  if (!baseUrl) {
    throw new AiZoomTunerError("A base URL is required for the custom provider.", "validation_error");
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${config.apiKey}`,
  };

  // OpenRouter-specific headers (harmless for other providers, but kept for clarity).
  if (config.provider === "openrouter") {
    headers["HTTP-Referer"] = typeof window !== "undefined" ? window.location.origin : "";
    headers["X-Title"] = "ScreenRec AI Zoom Tuner";
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        {
          role: "user",
          content: buildPrompt(stats),
        },
      ],
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new AiZoomTunerError(
      `AI request failed (${response.status}): ${body || response.statusText}`,
      "api_error"
    );
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new AiZoomTunerError("AI returned an empty response.", "api_error");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonFromResponse(content));
  } catch {
    throw new AiZoomTunerError(
      `Could not parse AI response as JSON. Response was: ${content.slice(0, 200)}`,
      "parse_error"
    );
  }

  if (!parsed || typeof parsed !== "object") {
    throw new AiZoomTunerError("AI response was not a JSON object.", "parse_error");
  }

  const obj = parsed as Record<string, unknown>;
  const reasoning = typeof obj.reasoning === "string" ? obj.reasoning : "AI recommendation applied.";
  const clickZoomStrength = sanitizeNumber(obj.clickZoomStrength, 1.1, 3.2, 1.85);
  const hoverZoomStrength = sanitizeNumber(obj.hoverZoomStrength, 1.0, 1.6, 1.12);
  const clickZoomHold = sanitizeNumber(obj.clickZoomHold, 0.8, 4.0, 2.2);

  return {
    reasoning,
    clickZoomStrength,
    hoverZoomStrength,
    clickZoomHold,
    generatorOptions: {
      clickScale: clickZoomStrength,
      hoverScale: hoverZoomStrength,
      clickHoldSecs: clickZoomHold,
    },
  };
}

// ---------------------------------------------------------------------------
// Convenience helpers
// ---------------------------------------------------------------------------

export function buildRecommendationFromDataset(
  dataset: CursorDataset,
  config: AiProviderConfig
): Promise<AiZoomRecommendation> | AiZoomRecommendation {
  const stats = computeCursorDatasetStats(dataset);
  if (config.provider === "local") {
    return computeLocalZoomRecommendation(stats);
  }
  return fetchZoomRecommendation(stats, config);
}
