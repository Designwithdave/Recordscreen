import { describe, it, expect, afterEach } from "vitest";
import {
  cursorTypeForOcrIndex,
  isCursorTypeTrackingSupported,
  getCurrentCursorType,
  __setCursorTypeForTests,
} from "../windowsCursorType";

/**
 * The OCR_* → app-cursor-type table.
 *
 * This is the part that can be silently wrong: an index mapped to the wrong
 * shape produces a plausible-looking but incorrect cursor in the export, and
 * nothing else in the pipeline can detect it. Driving a real pointer is not
 * something a unit test can do, so the table itself is asserted directly.
 *
 * Indices are the documented Win32 `OCR_*` constants.
 */
describe("cursorTypeForOcrIndex", () => {
  it("maps the shapes that matter most", () => {
    expect(cursorTypeForOcrIndex(32512)).toBe("default"); // OCR_NORMAL
    expect(cursorTypeForOcrIndex(32513)).toBe("text"); //    OCR_IBEAM
    expect(cursorTypeForOcrIndex(32514)).toBe("wait"); //     OCR_WAIT
    expect(cursorTypeForOcrIndex(32515)).toBe("crosshair"); // OCR_CROSS
    expect(cursorTypeForOcrIndex(32650)).toBe("pointer"); //  OCR_HAND
  });

  it("maps the resize cursors to their own types, not to the arrow", () => {
    expect(cursorTypeForOcrIndex(32640)).toBe("move");
    expect(cursorTypeForOcrIndex(32642)).toBe("resize-nesw");
    expect(cursorTypeForOcrIndex(32643)).toBe("resize-nwse");
    expect(cursorTypeForOcrIndex(32644)).toBe("resize-ew");
    expect(cursorTypeForOcrIndex(32645)).toBe("resize-ns");
  });

  it("returns null for OCR_UP rather than pretending it is the arrow", () => {
    // Mapping it to "default" would be indistinguishable from having lost
    // track of the cursor, which is the exact confusion being avoided.
    expect(cursorTypeForOcrIndex(32516)).toBeNull();
  });

  it("returns null for an index it has not verified", () => {
    // The whole point of the partial table: an unmapped index keeps the last
    // known shape, which is recoverable. A wrong mapping is not.
    expect(cursorTypeForOcrIndex(99999)).toBeNull();
    expect(cursorTypeForOcrIndex(0)).toBeNull();
    expect(cursorTypeForOcrIndex(-1)).toBeNull();
    expect(cursorTypeForOcrIndex(1.5)).toBeNull();
    expect(cursorTypeForOcrIndex(NaN)).toBeNull();
  });

  it("never returns a type the rest of the app cannot draw", () => {
    const drawable = new Set([
      "default", "pointer", "text", "crosshair", "wait", "move",
      "resize-ns", "resize-ew", "resize-nesw", "resize-nwse",
      "not-allowed", "help", "progress", "zoom-in", "zoom-out",
      "grab", "grabbing",
    ]);
    for (const i of [32512, 32513, 32514, 32515, 32640, 32642, 32643, 32644, 32645, 32650, 32651]) {
      expect(drawable.has(cursorTypeForOcrIndex(i)!), `OCR ${i}`).toBe(true);
    }
  });

  it("covers the whole low OCR block the tracker can actually observe", () => {
    // 32512-32515 are the four the pointer spends nearly all its time in.
    for (const i of [32512, 32513, 32514, 32515]) {
      expect(cursorTypeForOcrIndex(i), `OCR ${i}`).toBeTruthy();
    }
  });
});

describe("platform gating", () => {
  it("reports support only on Windows", () => {
    expect(isCursorTypeTrackingSupported()).toBe(process.platform === "win32");
  });
});

describe("current type retention", () => {
  afterEach(() => {
    __setCursorTypeForTests(null);
  });

  it("starts unknown", () => {
    // Unknown must be distinguishable from "arrow": recording an arrow for a
    // shape we failed to read is what this whole module exists to prevent.
    expect(getCurrentCursorType()).toBeNull();
  });

  it("retains the last observed value", () => {
    __setCursorTypeForTests("text");
    expect(getCurrentCursorType()).toBe("text");
    __setCursorTypeForTests("pointer");
    expect(getCurrentCursorType()).toBe("pointer");
  });
});