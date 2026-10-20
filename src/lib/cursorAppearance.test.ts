import { describe, it, expect } from "vitest";
import {
  isCursorBurnedIn,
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
  /*
   * These assertions changed deliberately.
   *
   * The function used to answer "is there a cursor in the pixels?" and returned
   * `true` for any recording whose dataset said so. That suppressed the studio
   * cursor entirely, so a recording whose capture was not clean exported with
   * the Windows cursor and no editable one — the opposite of what "Studio
   * cursor" means, and the reason the only control the user had could only ever
   * reveal the footage's own cursor.
   *
   * It now answers a question about *intent*: "was the captured cursor the one
   * the user asked for?" Only theme mode answers yes.
   */
  it("keeps the overlay for a non-theme mode whatever the dataset says", () => {
    for (const sourceMode of ["system", "pack"] as const) {
      for (const cursorBurnedIn of [true, false]) {
        expect(
          resolveCursorCapturedInVideo({ dataset: { cursorBurnedIn } as never, sourceMode }),
          `${sourceMode} / burnedIn=${cursorBurnedIn}`
        ).toBe(false);
      }
    }
  });

  it("suppresses the overlay in theme mode, where the captured cursor IS the request", () => {
    for (const cursorBurnedIn of [true, false]) {
      expect(
        resolveCursorCapturedInVideo({ dataset: { cursorBurnedIn } as never, sourceMode: "theme" }),
        `theme / burnedIn=${cursorBurnedIn}`
      ).toBe(true);
    }
  });

  it("keeps the overlay when nothing at all is known", () => {
    // The dataset load is async and its error was swallowed, so "no dataset" was
    // the *normal* state for a moment — and suppressing the pointer for a
    // perfectly good export is what that must never do.
    expect(resolveCursorCapturedInVideo({})).toBe(false);
    expect(resolveCursorCapturedInVideo({ dataset: null })).toBe(false);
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

  it("is independent of a legacy dataset with no flag", () => {
    // Recordings written before `cursorBurnedIn` existed all baked the cursor in.
    // They must now behave exactly like any other non-theme recording: the
    // studio cursor is drawn, oversized, to cover it.
    expect(resolveCursorCapturedInVideo({ dataset: {} as never, sourceMode: "system" })).toBe(false);
    expect(resolveCursorCapturedInVideo({ dataset: {} as never, sourceMode: "theme" })).toBe(true);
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