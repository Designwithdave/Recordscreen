/**
 * Worker init payload — the plumbing between the export engine and the worker.
 *
 * ── Why this file exists ──────────────────────────────────────────────────────
 * `cursorCapturedInVideo` was missing from the worker init payload, so
 * `frameRenderer`'s gate `!state.cursorCapturedInVideo` was permanently true and
 * the export worker drew a studio cursor over footage that already contained one.
 * That is the double cursor, in the primary export path.
 *
 * The parity tests could not see it. `cursorSwapParity.test.ts` calls
 * `renderFrame` directly and asserts the renderer honours the flag — which it
 * always did. Nothing covered the layer that supplies it, so a field absent from
 * a 40-key object literal was invisible to a green suite.
 *
 * These assertions are about the payload, not the renderer. They are deliberately
 * exhaustive over the cursor fields: that is the set that was quietly lost, and
 * the one where a future omission produces a wrong *video* rather than a crash.
 */

import { describe, it, expect } from "vitest";
import { buildWorkerInitPayload } from "./exportEngine";
import type { FFmpegExportOptions } from "../lib/ffmpegExport";

const OPTIONS = {
  width: 1920,
  height: 1080,
  cursorSizeFraction: 0.025,
  showClickRipple: true,
  scenePaddingPx: 24,
  backgroundFill: { kind: "solid", color: "#101010" },
  backgroundMode: "color",
  shadowStrength: 60,
  borderRadius: 12,
  cameraShape: "circle",
  includeCamera: false,
  cameraFreeFloat: false,
  cardPanZoom: null,
  cameraKeyframes: [],
  cameraStartTime: 0,
  cameraEndTime: 10,
} as unknown as FFmpegExportOptions;

const ARGS = {
  cursorEvents: [] as never,
  zoomKeyframes: [] as never,
  exportQuality: "medium" as const,
  outputMode: "rgba" as const,
};

function build(overrides: Partial<FFmpegExportOptions> = {}) {
  return buildWorkerInitPayload({ ...OPTIONS, ...overrides } as FFmpegExportOptions, ARGS);
}

describe("buildWorkerInitPayload — cursor suppression", () => {
  it("forwards cursorCapturedInVideo, which gates the worker's entire cursor pass", () => {
    /*
     * The exact field that was missing. Omitting it left
     * `!state.cursorCapturedInVideo` true forever, so theme mode double-cursored
     * in the export.
     */
    expect(build({ cursorCapturedInVideo: true }).cursorCapturedInVideo).toBe(true);
    expect(build({ cursorCapturedInVideo: false }).cursorCapturedInVideo).toBe(false);
  });

  it("defaults cursorCapturedInVideo to false rather than leaving it undefined", () => {
    // `undefined` is what made the bug invisible: `!undefined === true`.
    const payload = build();
    expect(payload.cursorCapturedInVideo).toBe(false);
    expect(payload).toHaveProperty("cursorCapturedInVideo");
  });

  it("forwards an explicit cover override", () => {
    expect(
      build({ cursorCapturedInVideo: false, cursorCoverRecorded: true }).cursorCoverRecorded,
    ).toBe(true);
  });

  it("falls back to cursorCapturedInVideo when no explicit cover is given", () => {
    // Theme mode sets only the former and relies on the cover.
    expect(build({ cursorCapturedInVideo: true }).cursorCoverRecorded).toBe(true);
    expect(build({ cursorCapturedInVideo: false }).cursorCoverRecorded).toBe(false);
  });

  it("lets an explicit false override a true captured flag", () => {
    // The user's switch must be able to say "no cover" as well as "cover";
    // `??` rather than `||` is what makes that work.
    expect(
      build({ cursorCapturedInVideo: true, cursorCoverRecorded: false }).cursorCoverRecorded,
    ).toBe(false);
  });
});

describe("buildWorkerInitPayload — the rest of the payload", () => {
  it("carries the fields the worker needs to draw a frame at all", () => {
    const payload = build();
    for (const key of [
      "width",
      "height",
      "cursorEvents",
      "zoomKeyframes",
      "cursorSizeFraction",
      "showClickRipple",
      "scenePaddingPx",
      "backgroundFill",
      "shadowStrength",
      "borderRadius",
      "cameraShape",
      "includeCamera",
      "cameraKeyframes",
      "cameraStartTime",
      "cameraEndTime",
      "exportQuality",
      "outputMode",
    ] as const) {
      expect(payload, `missing ${key}`).toHaveProperty(key);
    }
  });

  it("passes the requested output mode through unchanged", () => {
    // The two engines differ only here, which is why they share one builder.
    expect(buildWorkerInitPayload(OPTIONS, { ...ARGS, outputMode: "rgba" }).outputMode).toBe(
      "rgba",
    );
    expect(
      buildWorkerInitPayload(OPTIONS, { ...ARGS, outputMode: "video-frame" }).outputMode,
    ).toBe("video-frame");
  });

  it("forwards the cursor pack and settings the worker draws with", () => {
    const payload = build({
      cursorPackId: "pack-a",
      cursorSettings: { visible: false } as never,
    });
    expect(payload.cursorPackId).toBe("pack-a");
    expect(payload.cursorSettings).toEqual({ visible: false });
  });
});
