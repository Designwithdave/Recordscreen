import { describe, it, expect } from "vitest";
import {
  diagnoseCursor,
  primaryCursorProblem,
  type CursorDiagnosticsInput,
} from "@/lib/cursorDiagnostics";

const HEALTHY: CursorDiagnosticsInput = {
  datasetLoaded: true,
  sampleCount: 1800,
  showCursor: true,
  replaceCursor: true,
  reducedMotion: false,
  cursorBurnedIn: false,
  hasPack: false,
  artworkReady: true,
  artworkPending: false,
};

const has = (d: ReturnType<typeof diagnoseCursor>, id: string) =>
  d.problems.some((p) => p.id === id);

describe("diagnoseCursor", () => {
  it("reports nothing wrong for a healthy setup", () => {
    const d = diagnoseCursor(HEALTHY);
    expect(d.problems).toHaveLength(0);
    expect(d.blocked).toBe(false);
  });

  it("blocks when there is no cursor data at all", () => {
    const d = diagnoseCursor({ ...HEALTHY, datasetLoaded: false });
    expect(has(d, "dataset-missing")).toBe(true);
    expect(d.blocked).toBe(true);
    expect(primaryCursorProblem(d)?.remedy).toBeTruthy();
  });

  it("distinguishes a missing dataset from an empty one", () => {
    // Different problems, different remedies — "no file" and "file with nothing
    // in it" need different things from the user.
    expect(has(diagnoseCursor({ ...HEALTHY, datasetLoaded: false }), "dataset-missing")).toBe(true);
    expect(has(diagnoseCursor({ ...HEALTHY, sampleCount: 0 }), "dataset-empty")).toBe(true);
    expect(has(diagnoseCursor({ ...HEALTHY, sampleCount: 0 }), "dataset-missing")).toBe(false);
  });

  it("treats a zero-sample dataset as blocked", () => {
    expect(diagnoseCursor({ ...HEALTHY, sampleCount: 0 }).blocked).toBe(true);
  });

  it("flags Replace OS Cursor being off", () => {
    const d = diagnoseCursor({ ...HEALTHY, replaceCursor: false });
    expect(has(d, "overlay-disabled")).toBe(true);
    expect(d.blocked).toBe(true);
  });

  it("flags Show Cursor being off, but only when the overlay is on", () => {
    expect(has(diagnoseCursor({ ...HEALTHY, showCursor: false }), "show-cursor-off")).toBe(true);
    // With the overlay already off, saying "Show Cursor is off" too would be two
    // messages for one problem.
    const both = diagnoseCursor({ ...HEALTHY, showCursor: false, replaceCursor: false });
    expect(has(both, "show-cursor-off")).toBe(false);
    expect(has(both, "overlay-disabled")).toBe(true);
  });

  it("warns without blocking when reduced motion is on", () => {
    // Reduced motion legitimately suppresses animation; it is not a fault, and
    // blocking would push the user to disable an accessibility setting.
    const d = diagnoseCursor({ ...HEALTHY, reducedMotion: true });
    expect(has(d, "reduced-motion")).toBe(true);
    expect(d.blocked).toBe(false);
  });

    it("warns without blocking when the captured cursor is the one that was wanted", () => {
    // Theme mode: the user recorded their real Windows cursor, so the glyph is
    // fixed. Appearance controls beside this message are legitimately inert.
    const d = diagnoseCursor({
      ...HEALTHY,
      cursorBurnedIn: true,
      cursorIsTheRequestedOne: true,
    });
    expect(has(d, "cursor-baked-in")).toBe(true);
    expect(d.blocked).toBe(false);
  });

  it("reports a non-theme baked cursor as an artefact, not a dead end", () => {
    /*
     * Outside theme mode a cursor in the pixels is something the capture should
     * not have included. The studio cursor is drawn over it and remains fully
     * restyleable, so warning that its appearance "cannot be changed here" would
     * contradict the live controls right next to the message.
     */
    const d = diagnoseCursor({ ...HEALTHY, cursorBurnedIn: true });
    expect(has(d, "cursor-baked-in")).toBe(false);
    expect(has(d, "cursor-captured-artefact")).toBe(true);
    expect(d.problems.find((p) => p.id === "cursor-captured-artefact")?.severity).toBe(
      "info",
    );
    expect(d.blocked).toBe(false);
  });

  it("treats artwork still decoding as informational", () => {
    const d = diagnoseCursor({
      ...HEALTHY,
      hasPack: true,
      artworkReady: false,
      artworkPending: true,
    });
    expect(has(d, "artwork-loading")).toBe(true);
    expect(d.blocked).toBe(false);
  });

  it("treats artwork that will never decode as an error", () => {
    const d = diagnoseCursor({
      ...HEALTHY,
      hasPack: true,
      artworkReady: false,
      artworkPending: false,
    });
    expect(has(d, "artwork-missing")).toBe(true);
    expect(d.blocked).toBe(true);
  });

  it("says nothing about artwork when no pack is selected", () => {
    const d = diagnoseCursor({ ...HEALTHY, hasPack: false, artworkReady: false });
    expect(has(d, "artwork-loading")).toBe(false);
    expect(has(d, "artwork-missing")).toBe(false);
  });

  it("reports several problems at once", () => {
    // Real sessions hit combinations; picking one and hiding the rest sends the
    // user round the loop fixing things one at a time.
    const d = diagnoseCursor({
      ...HEALTHY,
      datasetLoaded: false,
      replaceCursor: false,
      reducedMotion: true,
    });
    expect(d.problems.length).toBeGreaterThanOrEqual(3);
  });
});

describe("summary", () => {
  it("names the built-in arrow when no pack is selected", () => {
    expect(diagnoseCursor(HEALTHY).summary).toBe("Built-in arrow");
  });

  it("names the pack when one is selected", () => {
    expect(diagnoseCursor({ ...HEALTHY, hasPack: true }).summary).toBe("Cursor pack");
  });

  it("says hidden when a switch is off", () => {
    expect(diagnoseCursor({ ...HEALTHY, showCursor: false }).summary).toContain("hidden");
  });

  it("says no data when there is none", () => {
    expect(diagnoseCursor({ ...HEALTHY, sampleCount: 0 }).summary).toContain("no data");
  });

  it("says falling back when artwork failed", () => {
    const d = diagnoseCursor({ ...HEALTHY, hasPack: true, artworkReady: false });
    expect(d.summary).toContain("falling back");
  });

  it("is never empty", () => {
    const variants: CursorDiagnosticsInput[] = [
      HEALTHY,
      { ...HEALTHY, datasetLoaded: false },
      { ...HEALTHY, replaceCursor: false },
      { ...HEALTHY, hasPack: true, artworkReady: false },
    ];
    for (const v of variants) {
      expect(diagnoseCursor(v).summary.length).toBeGreaterThan(0);
    }
  });
});

describe("primaryCursorProblem", () => {
  it("is null when nothing is wrong", () => {
    expect(primaryCursorProblem(diagnoseCursor(HEALTHY))).toBeNull();
  });

  it("prefers an error over a warning", () => {
    // Showing a warning above a broken control is how the same bug gets filed
    // three times under different descriptions.
    const d = diagnoseCursor({ ...HEALTHY, reducedMotion: true, replaceCursor: false });
    expect(primaryCursorProblem(d)?.id).toBe("overlay-disabled");
    expect(primaryCursorProblem(d)?.severity).toBe("error");
  });

  it("prefers a warning over an informational note", () => {
    const d = diagnoseCursor({
      ...HEALTHY,
      cursorBurnedIn: true,
      cursorIsTheRequestedOne: true,
      hasPack: true,
      artworkReady: false,
      artworkPending: true,
    });
    expect(primaryCursorProblem(d)?.id).toBe("cursor-baked-in");
  });

  it("prefers an error over the artefact note", () => {
    // `Show Cursor` off is the one thing that makes the panel's advice moot, so it
    // must still win when the footage also carries a stray cursor.
    const d = diagnoseCursor({
      ...HEALTHY,
      cursorBurnedIn: true,
      showCursor: false,
    });
    expect(primaryCursorProblem(d)?.id).toBe("show-cursor-off");
  });

  it("gives every problem a title and a remedy", () => {
    const inputs = [
      { ...HEALTHY, datasetLoaded: false },
      { ...HEALTHY, showCursor: false },
      { ...HEALTHY, hasPack: true, artworkReady: false, artworkPending: false },
      { ...HEALTHY, cursorBurnedIn: true },
    ];
    for (const input of inputs) {
      for (const p of diagnoseCursor(input).problems) {
        expect(p.title.length, p.id).toBeGreaterThan(5);
        expect(p.remedy?.length ?? 0, p.id).toBeGreaterThan(5);
      }
    }
  });
});