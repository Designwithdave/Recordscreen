/**
 * Streaming cursor-dataset writer — regression tests.
 *
 * The bug this guards: the dataset is one array of samples at the capture sample
 * rate, so a one-hour recording is ~216,000 of them. Serialized in one piece
 * that is a ~25MB string built while the sample objects are still live —
 * roughly double the dataset's memory at the busiest moment in the app's
 * lifecycle, growing without limit, and the reason `JSON.stringify` was replaced.
 *
 * Streaming trades that for correctness obligations that are easy to get subtly
 * wrong, so they are the tests:
 *
 *   1. The output must parse to a value deep-equal to `JSON.stringify`'s. A
 *      missing comma between two samples is still valid-looking JSON in a
 *      one-element array and silently corrupts a 216,000-element one.
 *   2. Chunk boundaries must be invisible. `writeSampleArray` flushes mid-array
 *      once the buffer passes its target, so the separator logic has to track
 *      "have I written an element yet" across the whole array rather than per
 *      chunk — a per-chunk re-derivation puts a comma in the wrong place at
 *      exactly one boundary.
 *   3. Absent optional fields must be omitted, not written as null, because a
 *      consumer can distinguish the two with `in`.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { writeCursorDataset } from "../cursorDatasetWriter";
import type { CursorDataset, CursorSample } from "../../../shared/types";

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cursor-dataset-"));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function makeSample(i: number): CursorSample {
  return {
    t: Number((i / 60).toFixed(6)),
    x: Number(((i * 7) % 100).toFixed(4)),
    y: Number(((i * 13) % 100).toFixed(4)),
    dpi: 1,
    cursorType: "default",
  };
}

function makeDataset(overrides: Partial<CursorDataset> = {}): CursorDataset {
  return {
    version: 2,
    sessionId: "session-abc",
    duration: 12.5,
    sampleRate: 60,
    dpi: 1,
    region: { x: 0, y: 0, width: 1920, height: 1080 },
    samples: [makeSample(0), makeSample(1), makeSample(2)],
    clicks: [],
    scrolls: [],
    source: { type: "screen", name: "Primary Display" },
    ...overrides,
  };
}

/** Write to a temp file, read it back, and parse. */
function roundTrip(dataset: CursorDataset): CursorDataset {
  const file = path.join(tmpDir, "cursor.json");
  writeCursorDataset(file, dataset);
  return JSON.parse(fs.readFileSync(file, "utf8")) as CursorDataset;
}

describe("writeCursorDataset", () => {
  it("produces output that parses identically to JSON.stringify", () => {
    const dataset = makeDataset();
    // `cursorBurnedIn` is the one field the writer derives rather than copies:
    // it normalises an absent value to `true` so every new recording states the
    // fact explicitly. Everything else must round-trip verbatim.
    const written = roundTrip(dataset);
    const expected = JSON.parse(JSON.stringify(dataset));
    expect(written).toEqual({ ...expected, cursorBurnedIn: dataset.cursorBurnedIn !== false });
  });

  it("always writes cursorBurnedIn, so new recordings are self-describing", () => {
    // Readers treat absence as `true`, so omitting it would be correct but
    // pointless. Writing it means a cursor-free recording says so rather than
    // relying on the reader's default.
    const written = roundTrip(makeDataset());
    expect(Object.prototype.hasOwnProperty.call(written, "cursorBurnedIn")).toBe(true);
  });

  it("normalises an absent flag to true — baked in is the safe default", () => {
    const { cursorBurnedIn: _ignored, ...withoutFlag } = makeDataset();
    const written = roundTrip(withoutFlag as CursorDataset);
    // Getting this wrong paints a second pointer over every existing recording.
    expect(written.cursorBurnedIn).toBe(true);
  });

  it("preserves an explicit false", () => {
    const written = roundTrip(makeDataset({ cursorBurnedIn: false }));
    expect(written.cursorBurnedIn).toBe(false);
  });

  it("round-trips a long sample array exactly, with no lost or merged elements", () => {
    // Comfortably past the 256KB chunk target, so the array is written across
    // many flushes and any comma-placement bug at a boundary shows up as either
    // a parse error or a wrong element count.
    const count = 20_000;
    const samples = Array.from({ length: count }, (_, i) => makeSample(i));
    const dataset = makeDataset({ samples, duration: count / 60 });

    const parsed = roundTrip(dataset);

    expect(parsed.samples).toHaveLength(count);
    expect(parsed.samples).toEqual(samples);
  });

  it("preserves click and scroll sub-arrays, which are also chunked", () => {
    const clicks = Array.from({ length: 500 }, (_, i) => ({ ...makeSample(i), click: true, button: 1 }));
    const scrolls = Array.from({ length: 500 }, (_, i) => ({ ...makeSample(i), scroll: true, scrollDelta: -100 }));
    const dataset = makeDataset({ clicks, scrolls });

    const parsed = roundTrip(dataset);

    expect(parsed.clicks).toEqual(clicks);
    expect(parsed.scrolls).toEqual(scrolls);
  });

  it("keeps the button field on clicks rather than dropping it", () => {
    const dataset = makeDataset({
      clicks: [{ ...makeSample(0), click: true, button: 2 }],
    });

    expect(roundTrip(dataset).clicks[0].button).toBe(2);
  });

  it("writes empty arrays as [] rather than omitting them", () => {
    const dataset = makeDataset({ samples: [], clicks: [], scrolls: [] });
    const parsed = roundTrip(dataset);

    // A consumer filtering on `dataset.clicks.length` must not have to guard
    // against undefined.
    expect(parsed.samples).toEqual([]);
    expect(parsed.clicks).toEqual([]);
    expect(parsed.scrolls).toEqual([]);
  });

  it("omits absent optional fields instead of writing null", () => {
    const dataset = makeDataset();
    const parsed = roundTrip(dataset);

    expect("cursorSettings" in parsed).toBe(false);
    expect("cursorImages" in parsed).toBe(false);
  });

  it("writes optional fields when present", () => {
    const dataset = makeDataset({
      cursorSettings: { visible: true, scale: 1.5 },
      cursorImages: { default: "<svg/>" },
    });

    const parsed = roundTrip(dataset);
    expect(parsed.cursorSettings).toEqual({ visible: true, scale: 1.5 });
    expect(parsed.cursorImages).toEqual({ default: "<svg/>" });
  });

  it("preserves a non-zero capture region origin", () => {
    // A secondary-display capture is normalized against a region that does not
    // start at (0,0); losing the origin would shift the whole cursor path.
    const region = { x: 1920, y: -120, width: 2560, height: 1440 };
    expect(roundTrip(makeDataset({ region })).region).toEqual(region);
  });

  it("emits compact JSON, since the file is parsed rather than read", () => {
    const dataset = makeDataset();
    const file = path.join(tmpDir, "cursor.json");
    writeCursorDataset(file, dataset);

    const raw = fs.readFileSync(file, "utf8");
    expect(raw).not.toContain("\n");
    // No indentation means the file is materially smaller than the pretty form.
    expect(raw.length).toBeLessThan(JSON.stringify(dataset, null, 2).length);
  });

  it("truncates a previous file rather than appending to it", () => {
    const file = path.join(tmpDir, "cursor.json");
    writeCursorDataset(file, makeDataset({ samples: Array.from({ length: 5_000 }, (_, i) => makeSample(i)) }));

    writeCursorDataset(file, makeDataset({ samples: [makeSample(0)] }));

    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as CursorDataset;
    expect(parsed.samples).toHaveLength(1);
  });

  it("raises rather than leaving a truncated file that looks valid", () => {
    // Swallowing the error would leave unparseable JSON behind, which fails
    // later and further away — inside the renderer, on load.
    expect(() => writeCursorDataset(path.join(tmpDir, "no", "such", "dir", "cursor.json"), makeDataset())).toThrow();
  });
});