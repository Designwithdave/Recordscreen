/**
 * Tests for the user-facing zoom settings layer.
 *
 * This module is what the Zoom settings panel edits. Before it existed the
 * panel wrote to a config object no rendering path read, so these tests exist to
 * make sure that class of bug cannot come back: every control must reach the
 * generator options that actually produce keyframes.
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  DEFAULT_ZOOM_SETTINGS,
  ZOOM_PRESETS,
  ZOOM_SETTING_BOUNDS,
  getZoomPreset,
  loadZoomSettings,
  normalizeZoomSettings,
  saveZoomSettings,
  settingsForPreset,
  toGeneratorOptions,
  type ZoomPresetId,
} from "./zoomSettings";
import { generateZoomKeyframes } from "./zoomKeyframes";
import { preprocessCursorDataset } from "./cursorPreprocessor";
import type { CursorDataset, NativeCursorSample } from "./nativeBridge";

const STORAGE_KEY = "screenrec-zoom-settings";

// ---------------------------------------------------------------------------

describe("toGeneratorOptions", () => {
  it("passes the slider values straight through", () => {
    const opts = toGeneratorOptions("balanced", {
      ...DEFAULT_ZOOM_SETTINGS,
      clickScale: 2.2,
      hoverScale: 1.5,
      clickHoldSecs: 3.5,
      zoomInDuration: 0.25,
      zoomOutDuration: 0.9,
    });
    expect(opts.clickScale).toBe(2.2);
    expect(opts.hoverScale).toBe(1.5);
    expect(opts.clickHoldSecs).toBe(3.5);
    expect(opts.zoomInDuration).toBe(0.25);
    expect(opts.zoomOutDuration).toBe(0.9);
  });

  it("ties dwellScale to hoverScale so one pause cannot emit two different zooms", () => {
    const opts = toGeneratorOptions("balanced", {
      ...DEFAULT_ZOOM_SETTINGS,
      hoverScale: 1.7,
    });
    expect(opts.dwellScale).toBe(opts.hoverScale);
  });

  it("disables every trigger for the off preset", () => {
    const opts = toGeneratorOptions("off", DEFAULT_ZOOM_SETTINGS);
    expect(opts.enableClick).toBe(false);
    expect(opts.enableHover).toBe(false);
    expect(opts.enableDwell).toBe(false);
    expect(opts.enableScroll).toBe(false);
    expect(opts.enableMotionIntent).toBe(false);
    expect(opts.enableFollow).toBe(false);
  });

  it("still honours the scale values when zoom is off", () => {
    // Scales are irrelevant while off, but preserving them means turning zoom
    // back on restores the user's tuning instead of resetting it.
    const opts = toGeneratorOptions("off", {
      ...DEFAULT_ZOOM_SETTINGS,
      clickScale: 2.4,
    });
    expect(opts.clickScale).toBe(2.4);
  });

  it("respects an individual trigger toggle within an enabled preset", () => {
    const opts = toGeneratorOptions("balanced", {
      ...DEFAULT_ZOOM_SETTINGS,
      enableHover: false,
      enableFollow: true,
    });
    expect(opts.enableClick).toBe(true);
    expect(opts.enableHover).toBe(false);
    expect(opts.enableFollow).toBe(true);
  });
});

// ---------------------------------------------------------------------------

describe("toGeneratorOptions actually changes generated output", () => {
  /**
   * Build a raw sample track. Clicks and scrolls are carried as per-sample
   * flags — the preprocessor re-derives the `clicks`/`scrolls` arrays from
   * them, so a dataset that only populates those arrays would silently produce
   * no click or scroll zooms.
   */
  const buildTrack = (opts: { clickAt?: number; scrollAt?: number[] } = {}) => {
    const out: NativeCursorSample[] = [];
    for (let i = 0; i < 60 * 12; i++) {
      const t = i / 60;
      // Move for 2s, then hold still for 2s, repeatedly — this produces both
      // hover pauses and dwells once the preprocessor has tagged the samples.
      const phase = t % 4;
      const x = phase < 2 ? 20 + phase * 20 : 60;
      const y = phase < 2 ? 20 + phase * 10 : 40;
      const sample: NativeCursorSample = { t, x, y };
      if (opts.clickAt !== undefined && Math.abs(t - opts.clickAt) < 1 / 120) {
        sample.click = true;
      }
      if (opts.scrollAt?.some((s) => Math.abs(t - s) < 1 / 120)) {
        sample.scroll = true;
        sample.scrollDelta = 120;
      }
      out.push(sample);
    }
    return out;
  };

  const raw = (samples: NativeCursorSample[]) =>
    ({
      samples,
      clicks: [],
      scrolls: [],
      duration: 12,
    }) as unknown as CursorDataset;

  // Run the real pipeline (preprocess → generate) rather than feeding the
  // generator raw samples: hover and dwell detection depend on the `hover` and
  // `motionIntent` tags the preprocessor adds.
  const dataset = preprocessCursorDataset(raw(buildTrack({ clickAt: 1.0 })));
  const scrolled = preprocessCursorDataset(
    raw(buildTrack({ scrollAt: [0.5, 0.6, 3.0, 3.1] })),
  );

  const peakScale = (preset: ZoomPresetId, settings = DEFAULT_ZOOM_SETTINGS) =>
    peakOf(generateZoomKeyframes(dataset, toGeneratorOptions(preset, settings)));

  it("generates nothing but full screen when zoom is off", () => {
    const keyframes = generateZoomKeyframes(
      dataset,
      toGeneratorOptions("off", DEFAULT_ZOOM_SETTINGS),
    );
    for (let t = 0; t <= 12; t += 0.1) {
      expect(evaluateScale(keyframes, t)).toBeCloseTo(1, 5);
    }
  });

  it("zooms further at a higher clickScale", () => {
    const subtle = peakScale("balanced", { ...DEFAULT_ZOOM_SETTINGS, clickScale: 1.4 });
    const punchy = peakScale("balanced", { ...DEFAULT_ZOOM_SETTINGS, clickScale: 2.4 });
    expect(punchy).toBeGreaterThan(subtle + 0.5);
  });

  it("holds a click zoom longer at a higher clickHoldSecs", () => {
    const shortHold = generateZoomKeyframes(
      dataset,
      toGeneratorOptions("balanced", { ...DEFAULT_ZOOM_SETTINGS, clickHoldSecs: 0.5 }),
    );
    const longHold = generateZoomKeyframes(
      dataset,
      toGeneratorOptions("balanced", { ...DEFAULT_ZOOM_SETTINGS, clickHoldSecs: 3.5 }),
    );
    // 1.6s after the click: the short hold is already releasing, the long one
    // is still at peak.
    expect(evaluateScale(longHold, 2.6)).toBeGreaterThan(evaluateScale(shortHold, 2.6));
  });

  it("reaches peak sooner at a lower zoomInDuration", () => {
    const snap = generateZoomKeyframes(
      dataset,
      toGeneratorOptions("balanced", { ...DEFAULT_ZOOM_SETTINGS, zoomInDuration: 0.15 }),
    );
    const lazy = generateZoomKeyframes(
      dataset,
      toGeneratorOptions("balanced", { ...DEFAULT_ZOOM_SETTINGS, zoomInDuration: 1.2 }),
    );
    // 0.3s into the push-in, the snappy setting is essentially there.
    expect(evaluateScale(snap, 1.3)).toBeGreaterThan(evaluateScale(lazy, 1.3));
  });

  it("drops hover zooms when hover detection is toggled off", () => {
    const withHover = generateZoomKeyframes(
      dataset,
      toGeneratorOptions("balanced", { ...DEFAULT_ZOOM_SETTINGS, enableHover: true }),
    );
    const withoutHover = generateZoomKeyframes(
      dataset,
      toGeneratorOptions("balanced", { ...DEFAULT_ZOOM_SETTINGS, enableHover: false }),
    );
    // The fixture really does produce hover pauses, so this is not vacuous.
    expect(withHover.filter((k) => k.source === "hover").length).toBeGreaterThan(0);
    expect(withoutHover.filter((k) => k.source === "hover")).toHaveLength(0);
  });

  it("drops scroll zooms when scroll detection is toggled off", () => {
    const withScroll = generateZoomKeyframes(
      scrolled,
      toGeneratorOptions("balanced", { ...DEFAULT_ZOOM_SETTINGS, enableScroll: true }),
    );
    const withoutScroll = generateZoomKeyframes(
      scrolled,
      toGeneratorOptions("balanced", { ...DEFAULT_ZOOM_SETTINGS, enableScroll: false }),
    );
    expect(withScroll.filter((k) => k.source === "scroll").length).toBeGreaterThan(0);
    expect(withoutScroll.filter((k) => k.source === "scroll")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------

describe("presets", () => {
  it("exposes off / subtle / balanced / punchy", () => {
    expect(ZOOM_PRESETS.map((p) => p.id)).toEqual(["off", "subtle", "balanced", "punchy"]);
  });

  it("has a description for every preset", () => {
    for (const preset of ZOOM_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
    }
  });

  it("falls back to balanced for an unknown id", () => {
    expect(getZoomPreset("nonsense" as ZoomPresetId).id).toBe("balanced");
  });

  it("returns null settings only for off", () => {
    expect(settingsForPreset("off")).toBeNull();
    for (const id of ["subtle", "balanced", "punchy"] as ZoomPresetId[]) {
      expect(settingsForPreset(id)).not.toBeNull();
    }
  });

  it("increases in intensity from subtle to punchy", () => {
    const subtle = getZoomPreset("subtle").settings!;
    const balanced = getZoomPreset("balanced").settings!;
    const punchy = getZoomPreset("punchy").settings!;
    expect(subtle.clickScale).toBeLessThan(balanced.clickScale);
    expect(balanced.clickScale).toBeLessThan(punchy.clickScale);
  });

  it("keeps every preset within the slider bounds", () => {
    for (const preset of ZOOM_PRESETS) {
      if (!preset.settings) continue;
      const normalized = normalizeZoomSettings(preset.settings);
      for (const [key, bounds] of Object.entries(ZOOM_SETTING_BOUNDS)) {
        const value = normalized[key as keyof typeof normalized] as number;
        expect(value).toBeGreaterThanOrEqual(bounds.min);
        expect(value).toBeLessThanOrEqual(bounds.max);
      }
    }
  });
});

// ---------------------------------------------------------------------------

describe("normalizeZoomSettings", () => {
  it("fills in defaults for an empty object", () => {
    expect(normalizeZoomSettings({})).toEqual(DEFAULT_ZOOM_SETTINGS);
  });

  it("clamps out-of-range numbers to the slider bounds", () => {
    const result = normalizeZoomSettings({ clickScale: 99, clickHoldSecs: -5 });
    expect(result.clickScale).toBe(ZOOM_SETTING_BOUNDS.clickScale.max);
    expect(result.clickHoldSecs).toBe(ZOOM_SETTING_BOUNDS.clickHoldSecs.min);
  });

  it("discards non-finite numbers", () => {
    const result = normalizeZoomSettings({
      clickScale: Number.NaN,
      hoverScale: Number.POSITIVE_INFINITY,
    });
    expect(result.clickScale).toBe(DEFAULT_ZOOM_SETTINGS.clickScale);
    expect(result.hoverScale).toBe(DEFAULT_ZOOM_SETTINGS.hoverScale);
  });

  it("discards non-boolean toggles", () => {
    expect(normalizeZoomSettings({ enableHover: "yes" }).enableHover).toBe(
      DEFAULT_ZOOM_SETTINGS.enableHover,
    );
    expect(normalizeZoomSettings({ enableFollow: 1 }).enableFollow).toBe(false);
  });

  it("keeps unknown keys out of the result", () => {
    const result = normalizeZoomSettings({ clickScale: 1.5, gpuAcceleration: true });
    expect(result).not.toHaveProperty("gpuAcceleration");
  });

  it("survives null and non-object input", () => {
    expect(normalizeZoomSettings(null)).toEqual(DEFAULT_ZOOM_SETTINGS);
    expect(normalizeZoomSettings("nope")).toEqual(DEFAULT_ZOOM_SETTINGS);
  });
});

// ---------------------------------------------------------------------------

describe("persistence", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("returns defaults when nothing is stored", () => {
    expect(loadZoomSettings()).toEqual(DEFAULT_ZOOM_SETTINGS);
  });

  it("round-trips saved settings", () => {
    const settings = { ...DEFAULT_ZOOM_SETTINGS, clickScale: 2.1, enableFollow: true };
    saveZoomSettings(settings);
    expect(loadZoomSettings()).toEqual(settings);
  });

  it("repairs a corrupted store instead of throwing", () => {
    localStorage.setItem(STORAGE_KEY, "{not json");
    expect(loadZoomSettings()).toEqual(DEFAULT_ZOOM_SETTINGS);
  });

  it("clamps values loaded from storage", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ clickScale: 1000 }));
    expect(loadZoomSettings().clickScale).toBe(ZOOM_SETTING_BOUNDS.clickScale.max);
  });
});

// ---------------------------------------------------------------------------

// Local helpers kept at the bottom so the tests above read cleanly.
import { evaluateZoomAtTime } from "../../shared/utils/interpolation";
import type { ZoomKeyframe } from "../../shared/types";

function evaluateScale(keyframes: ZoomKeyframe[], t: number): number {
  return evaluateZoomAtTime(keyframes, t).scale;
}

function peakOf(keyframes: ZoomKeyframe[], duration = 12): number {
  let peak = 1;
  for (let t = 0; t <= duration; t += 1 / 120) {
    peak = Math.max(peak, evaluateScale(keyframes, t));
  }
  return peak;
}