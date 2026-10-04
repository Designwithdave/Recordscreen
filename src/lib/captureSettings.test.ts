import { describe, expect, it } from "vitest";
import {
  AUDIO_BITRATES,
  DEFAULT_CAPTURE_SETTINGS,
  applyPreset,
  availableContainers,
  bitrateLadder,
  describeResolutionAvailability,
  estimateFileSizeBytes,
  formatBitrate,
  formatBytes,
  isContainerSupported,
  matchPreset,
  maxResolutionForSource,
  mimeTypeCandidates,
  normalizeCaptureSettings,
  pickMimeType,
  recommendedVideoBitrate,
  resolveCaptureProfile,
  resolveFrameRate,
  resolveRecordingMimeType,
  updateCaptureSettings,
  type CaptureSettings,
  type CodecProbe,
} from "./captureSettings";

const FULL_HD: CaptureSettings = {
  preset: null,
  resolution: "1080p",
  frameRate: 30,
  videoBitrate: "auto",
  container: "webm-vp9",
  audioSampleRate: 48000,
  audioBitrate: 128_000,
};

describe("recommendedVideoBitrate", () => {
  it("scales with pixel count and frame rate", () => {
    const hd30 = recommendedVideoBitrate("1080p", 30);
    const hd60 = recommendedVideoBitrate("1080p", 60);
    const uhd30 = recommendedVideoBitrate("4K", 30);

    expect(hd60).toBeGreaterThan(hd30);
    expect(uhd30).toBeGreaterThan(hd30 * 3);
  });

  it("stays on a 0.5 Mbps grid so the UI never shows a messy number", () => {
    for (const resolution of ["720p", "1080p", "1440p", "4K"] as const) {
      for (const fps of [24, 30, 60]) {
        const value = recommendedVideoBitrate(resolution, fps);
        expect(value % 500_000).toBe(0);
        expect(formatBitrate(value)).toMatch(/^\d+(\.\d)? Mbps$/);
      }
    }
  });

  it("orders tiers compact < balanced < high", () => {
    const compact = recommendedVideoBitrate("1080p", 30, "compact");
    const balanced = recommendedVideoBitrate("1080p", 30, "balanced");
    const high = recommendedVideoBitrate("1080p", 30, "high");

    expect(compact).toBeLessThan(balanced);
    expect(balanced).toBeLessThan(high);
  });

  it("clamps 4K120 into the encoder's practical ceiling", () => {
    expect(recommendedVideoBitrate("4K", 120)).toBeLessThanOrEqual(60_000_000);
  });
});

describe("bitrateLadder", () => {
  it("always contains the balanced recommendation", () => {
    for (const resolution of ["720p", "1080p", "1440p", "4K"] as const) {
      const recommended = recommendedVideoBitrate(resolution, 60);
      expect(bitrateLadder(resolution, 60)).toContain(recommended);
    }
  });

  it("marks the tier's own recommendation, not the balanced one", () => {
    // Regression: the ladder used to be built at the balanced tier while the
    // encoder used the preset's tier, so a Compact preset was shown a
    // "recommended" bitrate roughly twice the one actually encoded.
    for (const tier of ["compact", "balanced", "high"] as const) {
      expect(bitrateLadder("1080p", 30, tier)).toContain(
        recommendedVideoBitrate("1080p", 30, tier)
      );
    }
    expect(bitrateLadder("1080p", 30, "compact")).not.toEqual(
      bitrateLadder("1080p", 30, "high")
    );
  });

  it("is sorted, unique, and on the 0.5 Mbps grid", () => {
    const ladder = bitrateLadder("1080p", 60);
    expect([...ladder].sort((a, b) => a - b)).toEqual(ladder);
    expect(new Set(ladder).size).toBe(ladder.length);
    for (const value of ladder) expect(value % 500_000).toBe(0);
  });
});

describe("presets", () => {
  it("applyPreset keeps audio settings untouched", () => {
    const customised: CaptureSettings = {
      ...DEFAULT_CAPTURE_SETTINGS,
      audioSampleRate: 44100,
      audioBitrate: 192_000,
    };

    const next = applyPreset(customised, "compact");

    expect(next.audioSampleRate).toBe(44100);
    expect(next.audioBitrate).toBe(192_000);
    expect(next.preset).toBe("compact");
    expect(next.container).toBe("webm-vp8");
  });

  it("matchPreset round-trips every preset", () => {
    for (const preset of ["auto", "high", "balanced", "compact"] as const) {
      const applied = applyPreset(DEFAULT_CAPTURE_SETTINGS, preset);
      expect(matchPreset(applied)).toBe(preset);
    }
  });

  it("matchPreset ignores audio settings so a shared field cannot break the match", () => {
    const applied = applyPreset(DEFAULT_CAPTURE_SETTINGS, "balanced");
    const tweaked: CaptureSettings = { ...applied, audioBitrate: 96_000 };
    expect(matchPreset(tweaked)).toBe("balanced");
  });

  it("matchPreset returns null for a hand-tuned combination", () => {
    const custom = updateCaptureSettings(FULL_HD, "frameRate", 24);
    expect(matchPreset(custom)).toBeNull();
    expect(custom.preset).toBeNull();
  });

  it("re-derives the preset when a preset-owned field is edited", () => {
    const applied = applyPreset(DEFAULT_CAPTURE_SETTINGS, "balanced");
    // 1080p / 30 / VP9 with a manual bitrate is no longer the balanced preset.
    const withBitrate = updateCaptureSettings(applied, "videoBitrate", 12_000_000);
    expect(withBitrate.preset).toBeNull();

    // 1080p / 60 / VP9 / auto matches nothing.
    expect(updateCaptureSettings(applied, "frameRate", 60).preset).toBeNull();
  });

  it("leaves the preset alone when a non-preset field is edited", () => {
    const applied = applyPreset(DEFAULT_CAPTURE_SETTINGS, "high");
    const next = updateCaptureSettings(applied, "audioBitrate", 96_000);
    expect(next.preset).toBe("high");
  });

  it("does not clobber the preset when update is used to select it", () => {
    const next = updateCaptureSettings(DEFAULT_CAPTURE_SETTINGS, "preset", "compact");
    expect(next.preset).toBe("compact");
  });
});

describe("resolution availability", () => {
  it("never offers an upscale", () => {
    const source = { width: 1920, height: 1080 };

    expect(describeResolutionAvailability("1080p", source).available).toBe(true);
    expect(describeResolutionAvailability("720p", source).available).toBe(true);

    const tooBig = describeResolutionAvailability("4K", source);
    expect(tooBig.available).toBe(false);
    expect(tooBig.reason).toContain("1920×1080");
  });

  it("marks genuine downsamples so the UI can label them", () => {
    expect(describeResolutionAvailability("720p", { width: 3840, height: 2160 }).downscales).toBe(true);
    expect(describeResolutionAvailability("4K", { width: 3840, height: 2160 }).downscales).toBe(false);
  });

  it("offers everything when the source is not known yet", () => {
    for (const id of ["720p", "1080p", "1440p", "4K"] as const) {
      expect(describeResolutionAvailability(id, null).available).toBe(true);
    }
  });

  it("picks the largest resolution that fits the source", () => {
    expect(maxResolutionForSource({ width: 1366, height: 768 })).toBe("720p");
    expect(maxResolutionForSource({ width: 1920, height: 1080 })).toBe("1080p");
    expect(maxResolutionForSource({ width: 2560, height: 1440 })).toBe("1440p");
    expect(maxResolutionForSource({ width: 3840, height: 2160 })).toBe("4K");
    // Odd heights must not select a taller rung.
    expect(maxResolutionForSource({ width: 1920, height: 1200 })).toBe("1080p");
    expect(maxResolutionForSource(null)).toBe("4K");
  });
});

describe("resolveFrameRate", () => {
  it("prefers 60 on a high-refresh display", () => {
    expect(resolveFrameRate("auto", { width: 1920, height: 1080, refreshRate: 120 })).toBe(60);
    expect(resolveFrameRate("auto", { width: 1920, height: 1080, refreshRate: 60 })).toBe(60);
  });

  it("settles on 30 for standard and unknown refresh rates", () => {
    expect(resolveFrameRate("auto", { width: 1920, height: 1080, refreshRate: 60 })).toBe(60);
    expect(resolveFrameRate("auto", { width: 1920, height: 1080, refreshRate: 30 })).toBe(30);
    expect(resolveFrameRate("auto", { width: 1920, height: 1080 })).toBe(30);
    expect(resolveFrameRate("auto", null)).toBe(30);
  });

  it("honours an explicit choice", () => {
    expect(resolveFrameRate(24, { width: 1920, height: 1080, refreshRate: 144 })).toBe(24);
  });
});

describe("resolveCaptureProfile", () => {
  it("sends no constraint when recording at source resolution", () => {
    const profile = resolveCaptureProfile(
      { ...DEFAULT_CAPTURE_SETTINGS, resolution: "source" },
      { width: 2560, height: 1440, refreshRate: 60 }
    );

    expect(profile.targetWidth).toBeNull();
    expect(profile.targetHeight).toBeNull();
    // Still reports what will actually come out.
    expect(profile.outputWidth).toBe(2560);
    expect(profile.outputHeight).toBe(1440);
  });

  it("never resolves to \"auto\"", () => {
    const profile = resolveCaptureProfile(DEFAULT_CAPTURE_SETTINGS, null);
    expect(typeof profile.frameRate).toBe("number");
    expect(typeof profile.videoBitrate).toBe("number");
    expect(Number.isFinite(profile.videoBitrate)).toBe(true);
  });

  it("derives the bitrate from the pixels actually encoded", () => {
    const source = { width: 3840, height: 2160, refreshRate: 60 };

    const atSource = resolveCaptureProfile(
      { ...DEFAULT_CAPTURE_SETTINGS, preset: "high", resolution: "source", frameRate: 60 },
      source
    );
    const at720 = resolveCaptureProfile(
      { ...DEFAULT_CAPTURE_SETTINGS, preset: "high", resolution: "720p", frameRate: 60 },
      source
    );

    // Same preset and frame rate, so the ratio is purely the pixel-count ratio.
    const expected = recommendedVideoBitrate("4K", 60, "high");
    expect(atSource.videoBitrate).toBe(expected);
    expect(at720.videoBitrate).toBe(recommendedVideoBitrate("720p", 60, "high"));
    expect(at720.videoBitrate).toBeLessThan(atSource.videoBitrate);
  });

  it("uses the preset tier when the bitrate is automatic", () => {
    const compact = resolveCaptureProfile(applyPreset(FULL_HD, "compact"), null);
    const high = resolveCaptureProfile(applyPreset(FULL_HD, "high"), null);

    expect(compact.videoBitrate).toBeLessThan(high.videoBitrate);
  });

  it("passes a manual bitrate through untouched", () => {
    const profile = resolveCaptureProfile(
      { ...FULL_HD, videoBitrate: 7_500_000 },
      { width: 1920, height: 1080 }
    );
    expect(profile.videoBitrate).toBe(7_500_000);
  });

  it("carries audio and container through", () => {
    const profile = resolveCaptureProfile(
      { ...FULL_HD, audioSampleRate: 44100, audioBitrate: 192_000, container: "webm-vp8" },
      null
    );
    expect(profile.audioSampleRate).toBe(44100);
    expect(profile.audioBitrate).toBe(192_000);
    expect(profile.container).toBe("webm-vp8");
  });
});

describe("estimateFileSizeBytes", () => {
  it("scales linearly with duration", () => {
    const profile = resolveCaptureProfile(FULL_HD, null);
    const oneMinute = estimateFileSizeBytes(profile, 1)!;
    const tenMinutes = estimateFileSizeBytes(profile, 10)!;

    expect(tenMinutes).toBe(oneMinute * 10);
    // video + audio over 8 bits × 60 seconds.
    expect(oneMinute).toBe(Math.round(((profile.videoBitrate + profile.audioBitrate) / 8) * 60));
  });

  it("refuses to invent a number", () => {
    const profile = resolveCaptureProfile(FULL_HD, null);
    expect(estimateFileSizeBytes(profile, 0)).toBeNull();
    expect(estimateFileSizeBytes(profile, -5)).toBeNull();
    expect(estimateFileSizeBytes(profile, Number.NaN)).toBeNull();
  });
});

describe("normalizeCaptureSettings", () => {
  it("round-trips valid settings", () => {
    const settings = applyPreset(DEFAULT_CAPTURE_SETTINGS, "compact");
    expect(normalizeCaptureSettings(JSON.parse(JSON.stringify(settings)))).toEqual(settings);
  });

  it("falls back to defaults for junk instead of throwing", () => {
    expect(normalizeCaptureSettings(null)).toEqual(DEFAULT_CAPTURE_SETTINGS);
    expect(normalizeCaptureSettings("nope")).toEqual(DEFAULT_CAPTURE_SETTINGS);
    expect(normalizeCaptureSettings(42)).toEqual(DEFAULT_CAPTURE_SETTINGS);
  });

  it("rejects individual bad fields without discarding the good ones", () => {
    const result = normalizeCaptureSettings({
      resolution: "8K",
      frameRate: 999,
      container: "avi",
      audioSampleRate: 96000,
      audioBitrate: 192_000,
    });

    expect(result.resolution).toBe(DEFAULT_CAPTURE_SETTINGS.resolution);
    expect(result.frameRate).toBe(DEFAULT_CAPTURE_SETTINGS.frameRate);
    expect(result.container).toBe(DEFAULT_CAPTURE_SETTINGS.container);
    // 96 kHz is not a supported sample rate, so it falls back...
    expect(result.audioSampleRate).toBe(DEFAULT_CAPTURE_SETTINGS.audioSampleRate);
    // ...while the valid audio bitrate survives.
    expect(result.audioBitrate).toBe(192_000);
  });

  it("accepts every known resolution and frame rate", () => {
    for (const resolution of ["720p", "1080p", "1440p", "4K", "source"] as const) {
      expect(normalizeCaptureSettings({ resolution }).resolution).toBe(resolution);
    }
    for (const frameRate of [24, 30, 60, "auto"] as const) {
      expect(normalizeCaptureSettings({ frameRate }).frameRate).toBe(frameRate);
    }
  });

  it("rejects an out-of-range manual bitrate", () => {
    expect(normalizeCaptureSettings({ videoBitrate: 10 }).videoBitrate).toBe("auto");
    expect(normalizeCaptureSettings({ videoBitrate: 999_000_000 }).videoBitrate).toBe("auto");
    expect(normalizeCaptureSettings({ videoBitrate: 12_000_000 }).videoBitrate).toBe(12_000_000);
  });

  it("recomputes the stored preset instead of trusting it", () => {
    // Claims "compact" but the combination is actually balanced.
    const lying = normalizeCaptureSettings({ ...applyPreset(DEFAULT_CAPTURE_SETTINGS, "balanced"), preset: "compact" });
    expect(lying.preset).toBe("balanced");
  });
});

describe("codec support", () => {
  const vp9Only: CodecProbe = {
    isTypeSupported: (mime) => mime.includes("vp9"),
  };
  const everything: CodecProbe = { isTypeSupported: () => true };
  const nothing: CodecProbe = { isTypeSupported: () => false };

  it("picks the richest supported codec type for a container", () => {
    expect(pickMimeType("webm-vp9", vp9Only)).toBe("video/webm;codecs=vp9,opus");
    expect(pickMimeType("webm-vp8", vp9Only)).toBeNull();
  });

  it("falls back to a video-only codec type when Opus is unsupported", () => {
    const noOpus: CodecProbe = { isTypeSupported: (mime) => !mime.includes("opus") };
    expect(pickMimeType("webm-vp9", noOpus)).toBe("video/webm;codecs=vp9");
  });

  it("does not let the generic video/webm fallback fake codec support", () => {
    // `video/webm` alone is supported everywhere, so probing it must never be
    // what makes a container look available.
    const genericOnly: CodecProbe = {
      isTypeSupported: (mime) => mime === "video/webm",
    };
    expect(isContainerSupported("webm-vp9", genericOnly)).toBe(false);
    expect(isContainerSupported("webm-vp8", genericOnly)).toBe(false);
  });

  it("still records via generic WebM when the codec is unsupported", () => {
    expect(resolveRecordingMimeType("webm-vp9", nothing)).toBe("video/webm");
    expect(mimeTypeCandidates("webm-vp9", nothing)).toEqual(["video/webm"]);
  });

  it("puts the codec type ahead of the fallback when recording", () => {
    expect(resolveRecordingMimeType("webm-vp8", everything)).toBe("video/webm;codecs=vp8,opus");
    expect(mimeTypeCandidates("webm-vp9", vp9Only)).toEqual([
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp9",
      "video/webm",
    ]);
  });

  it("treats a missing probe as unknown, not as supported", () => {
    expect(pickMimeType("webm-vp9", null)).toBeNull();
    expect(availableContainers(null)).toEqual([]);
    // ...but still yields something recordable.
    expect(resolveRecordingMimeType("webm-vp9", null)).toBe("video/webm");
  });

  it("lists only what the browser can encode, in preference order", () => {
    expect(availableContainers(vp9Only)).toEqual(["webm-vp9"]);
    expect(availableContainers(everything)).toEqual(["webm-vp9", "webm-vp8"]);
    expect(availableContainers(nothing)).toEqual([]);
  });
});

describe("formatting", () => {
  it("formats bitrates without trailing noise", () => {
    expect(formatBitrate(8_000_000)).toBe("8 Mbps");
    expect(formatBitrate(7_500_000)).toBe("7.5 Mbps");
    expect(formatBitrate(128_000)).toBe("128 kbps");
  });

  it("formats byte sizes across units", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(45 * 1024 * 1024)).toBe("45 MB");
  });

  it("keeps every audio bitrate option renderable", () => {
    for (const option of AUDIO_BITRATES) {
      expect(formatBitrate(option.id)).toMatch(/kbps$/);
    }
  });
});