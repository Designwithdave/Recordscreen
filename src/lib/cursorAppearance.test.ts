import { describe, it, expect } from "vitest";
import {
  isCursorBurnedIn,
  isCursorRestyleable,
  resolveCursorCapturedInVideo,
  recordedCursorTypeAt,
  hasRecordedCursorTypes,
  resolveCursorAppearance,
  availableAppearanceModes,
} from "@/lib/cursorAppearance";
import type { NativeCursorSample } from "@/lib/nativeBridge";

const sample = (t: number, cursorType?: string): NativeCursorSample =>
  ({
    t,
    x: 50,
    y: 50,
    type: "move",
    ...(cursorType ? { cursorType } : {}),
  }) as NativeCursorSample;

const dataset = (samples: NativeCursorSample[]) => ({ samples }) as never;

describe("isCursorBurnedIn", () => {
  it("is true when the flag is absent", () => {
    // THE migration rule. Every dataset written before the flag existed baked
    // the cursor in, so absence must not be read as "clean" — that would paint a
    // second pointer over every existing recording.
    expect(isCursorBurnedIn({} as never)).toBe(true);
  });

  it("is true for a null or undefined dataset", () => {
    expect(isCursorBurnedIn(null)).toBe(true);
    expect(isCursorBurnedIn(undefined)).toBe(true);
  });

  it("is false only when explicitly recorded as clean", () => {
    expect(isCursorBurnedIn({ cursorBurnedIn: false } as never)).toBe(false);
  });

  it("is true when explicitly recorded as baked", () => {
    expect(isCursorBurnedIn({ cursorBurnedIn: true } as never)).toBe(true);
  });

  it("never invents a clean recording from a missing dataset", () => {
    // A missing dataset is not evidence of a clean capture; failing closed is
    // the only safe reading.
    expect(isCursorBurnedIn(null)).not.toBe(false);
  });
});

describe("isCursorRestyleable", () => {
  it("is the exact inverse of burned-in", () => {
    expect(isCursorRestyleable({ cursorBurnedIn: false } as never)).toBe(true);
    expect(isCursorRestyleable({ cursorBurnedIn: true } as never)).toBe(false);
    expect(isCursorRestyleable({} as never)).toBe(false);
  });
});

describe("hasRecordedCursorTypes", () => {
  it("is false for an empty track", () => {
    expect(hasRecordedCursorTypes(dataset([]))).toBe(false);
  });

  it("is false when every sample says default", () => {
    // Indistinguishable from having recorded nothing, so Dynamic must not be
    // offered on the strength of it.
    expect(hasRecordedCursorTypes(dataset([sample(0, "default"), sample(1, "default")]))).toBe(false);
  });

  it("is false when no sample carries a type at all", () => {
    expect(hasRecordedCursorTypes(dataset([sample(0), sample(1)]))).toBe(false);
  });

  it("is true when at least one sample reports a real shape", () => {
    expect(hasRecordedCursorTypes(dataset([sample(0, "default"), sample(1, "text")]))).toBe(true);
  });

  it("handles a null dataset", () => {
    expect(hasRecordedCursorTypes(null)).toBe(false);
    expect(hasRecordedCursorTypes(undefined)).toBe(false);
  });
});

describe("resolveCursorCapturedInVideo", () => {
  it("trusts a loaded dataset over session state", () => {
    // The dataset describes the actual file; the mode only records intent.
    expect(
      resolveCursorCapturedInVideo({
        dataset: { cursorBurnedIn: false } as never,
        sourceMode: "theme",
      })
    ).toBe(false);
  });

  it("honours a baked-in dataset even when the mode says otherwise", () => {
    expect(
      resolveCursorCapturedInVideo({
        dataset: { cursorBurnedIn: true } as never,
        sourceMode: "system",
      })
    ).toBe(true);
  });

  it("treats a dataset with no flag as baked, preserving old recordings", () => {
    expect(resolveCursorCapturedInVideo({ dataset: {} as never })).toBe(true);
  });

  it("falls back to the session mode when no dataset is loaded", () => {
    expect(resolveCursorCapturedInVideo({ dataset: null, sourceMode: "theme" })).toBe(true);
    expect(resolveCursorCapturedInVideo({ dataset: null, sourceMode: "system" })).toBe(false);
    expect(resolveCursorCapturedInVideo({ dataset: null, sourceMode: "pack" })).toBe(false);
  });

  it("ASSUMES CLEAN when nothing at all is known", () => {
    // The regression this function exists to prevent. The dataset load is async
    // and its error was swallowed, so "no dataset" was the *normal* state for a
    // moment — and defaulting to baked deleted the pointer from a perfectly good
    // export, with nothing on screen to say why.
    expect(resolveCursorCapturedInVideo({})).toBe(false);
    expect(resolveCursorCapturedInVideo({ dataset: null, sourceMode: null })).toBe(false);
  });

  it("never suppresses the cursor for a studio-cursor recording", () => {
    // Studio cursor is the default mode, so this combination is the common case
    // and the one that must never lose its pointer.
    for (const sourceMode of ["system", "pack"] as const) {
      expect(
        resolveCursorCapturedInVideo({ dataset: null, sourceMode }),
        sourceMode
      ).toBe(false);
    }
  });
});

describe("recordedCursorTypeAt", () => {
  const track = dataset([
    sample(0.0, "default"),
    sample(1.0, "text"),
    sample(2.0, "pointer"),
  ]);

  it("finds the sample at or before the requested time", () => {
    expect(recordedCursorTypeAt(track, 1.0)).toBe("text");
    expect(recordedCursorTypeAt(track, 1.5)).toBe("text");
    expect(recordedCursorTypeAt(track, 2.0)).toBe("pointer");
  });

  it("clamps before the first and after the last sample", () => {
    expect(recordedCursorTypeAt(track, 0)).toBe("default");
    expect(recordedCursorTypeAt(track, -5)).toBe("default");
    expect(recordedCursorTypeAt(track, 99)).toBe("pointer");
  });

  it("returns null when the sample carries no type", () => {
    expect(recordedCursorTypeAt(dataset([sample(0)]), 0)).toBeNull();
  });

  it("returns null for an empty or missing track", () => {
    expect(recordedCursorTypeAt(dataset([]), 0)).toBeNull();
    expect(recordedCursorTypeAt(null, 0)).toBeNull();
  });

  it("does not assume the samples are sorted", () => {
    // Binary search on unsorted input is a classic silent corruption; sorting
    // defensively costs nothing at read time.
    const unsorted = dataset([sample(2, "pointer"), sample(0, "default"), sample(1, "text")]);
    expect(recordedCursorTypeAt(unsorted, 1.0)).toBe("text");
    expect(recordedCursorTypeAt(unsorted, 2.0)).toBe("pointer");
  });
});

describe("resolveCursorAppearance", () => {
  it("fixed uses the base cursor whatever was recorded", () => {
    expect(
      resolveCursorAppearance({ mode: "fixed", baseType: "pointer", recordedType: "text" })
    ).toBe("pointer");
  });

  it("dynamic uses the recorded shape", () => {
    expect(
      resolveCursorAppearance({ mode: "dynamic", baseType: "pointer", recordedType: "text" })
    ).toBe("text");
  });

  it("dynamic falls back to the base for an unrecognised type", () => {
    expect(
      resolveCursorAppearance({ mode: "dynamic", baseType: "pointer", recordedType: "wat" })
    ).toBe("pointer");
  });

  it("dynamic falls back to the base when nothing was recorded", () => {
    // Every pre-existing dataset lands here, and it must behave like `fixed`
    // rather than inventing a shape.
    expect(
      resolveCursorAppearance({ mode: "dynamic", baseType: "pointer", recordedType: null })
    ).toBe("pointer");
  });

  it("custom honours the user's mapping", () => {
    expect(
      resolveCursorAppearance({
        mode: "custom",
        baseType: "pointer",
        recordedType: "text",
        overrides: { text: "grab" },
      })
    ).toBe("grab");
  });

  it("custom falls back to the base for an unmapped type", () => {
    expect(
      resolveCursorAppearance({
        mode: "custom",
        baseType: "pointer",
        recordedType: "wait",
        overrides: { text: "grab" },
      })
    ).toBe("pointer");
  });

  it("custom survives a missing overrides map", () => {
    expect(
      resolveCursorAppearance({ mode: "custom", baseType: "grab", recordedType: "text" })
    ).toBe("grab");
  });

  it("never returns empty, for any combination", () => {
    for (const mode of ["fixed", "dynamic", "custom"] as const) {
      for (const baseType of ["", "pointer"]) {
        for (const recordedType of [null, "default", "text", "nonsense"]) {
          const out = resolveCursorAppearance({
            mode,
            baseType,
            recordedType,
          });
          expect(typeof out, `${mode}/${baseType}/${recordedType}`).toBe("string");
          expect(out.length, `${mode}/${baseType}/${recordedType}`).toBeGreaterThan(0);
        }
      }
    }
  });
});

describe("availableAppearanceModes", () => {
  it("offers only fixed when there is no cursor-type data", () => {
    const modes = availableAppearanceModes(dataset([sample(0, "default")]));
    expect(modes.filter((m) => m.available).map((m) => m.mode)).toEqual(["fixed"]);
  });

  it("offers all three when the recording has type data", () => {
    const modes = availableAppearanceModes(dataset([sample(0, "text")]));
    expect(modes.filter((m) => m.available).map((m) => m.mode)).toEqual([
      "fixed",
      "dynamic",
      "custom",
    ]);
  });

  it("always explains why an unavailable mode is unavailable", () => {
    for (const m of availableAppearanceModes(null)) {
      if (!m.available) expect(m.reason, m.mode).toBeTruthy();
    }
  });
});