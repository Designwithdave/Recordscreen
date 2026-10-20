import { describe, it, expect } from "vitest";
import {
  suppressesOsCursor,
  cursorIsBakedIntoVideo,
  shouldDrawCursorOverlay,
  cursorIsPostRecordEditable,
  cursorScopeLabel,
  pointerLockState,
  modeForPickedPack,
  CURSOR_MODE_OPTIONS,
  THEME_MODE_LOCK_REASON,
  SYSTEM_MODE_EDIT_NOTE,
} from "@/lib/cursorCaptureMode";
import type { CursorSourceMode } from "@/lib/cursorPack";

const MODES: CursorSourceMode[] = ["system", "pack", "theme"];

describe("suppressesOsCursor", () => {
  it("excludes the OS cursor from the pixels in system mode", () => {
    // The whole feature rests on this: only if Chromium leaves the cursor out
    // can the app draw a different one later.
    expect(suppressesOsCursor("system")).toBe(true);
  });

  it("captures the OS cursor in theme mode", () => {
    expect(suppressesOsCursor("theme")).toBe(false);
  });
});

describe("cursorIsBakedIntoVideo", () => {
  it("is false for system mode — the recording is clean", () => {
    expect(cursorIsBakedIntoVideo("system")).toBe(false);
  });

  it("is true for theme mode, and nothing can undo that", () => {
    expect(cursorIsBakedIntoVideo("theme")).toBe(true);
  });
});

describe("shouldDrawCursorOverlay", () => {
  it("draws the cursor on export for a clean system-mode recording", () => {
    expect(shouldDrawCursorOverlay("system")).toBe(true);
  });

  it("does not draw one for theme mode, which would double the cursor", () => {
    // This is the actual double-cursor fix: theme frames already contain the
    // real Windows cursor as pixels.
    expect(shouldDrawCursorOverlay("theme")).toBe(false);
  });

  it("is the exact inverse of the baked check, so the two cannot drift", () => {
    for (const mode of MODES) {
      expect(shouldDrawCursorOverlay(mode)).toBe(!cursorIsBakedIntoVideo(mode));
    }
  });
});

describe("cursorIsPostRecordEditable", () => {
  it("is true in system mode — the feature the user asked for", () => {
    expect(cursorIsPostRecordEditable("system")).toBe(true);
  });

  it("is false in theme mode, because the artwork is pixels now", () => {
    expect(cursorIsPostRecordEditable("theme")).toBe(false);
  });
});

describe("messages", () => {
  it("both carry user-facing text", () => {
    expect(THEME_MODE_LOCK_REASON.length).toBeGreaterThan(20);
    expect(SYSTEM_MODE_EDIT_NOTE.length).toBeGreaterThan(20);
  });

  it("the lock reason says what is locked, not what to do about it", () => {
    // The remedy now lives in `pointerLockState` and in the recorder's note.
    // Duplicating it here is how the two copies drifted before.
    expect(THEME_MODE_LOCK_REASON).toMatch(/cannot change|part of the footage/i);
  });
});

describe("CURSOR_MODE_OPTIONS", () => {
  it("offers every mode exactly once", () => {
    expect(CURSOR_MODE_OPTIONS.map((o) => o.value).sort()).toEqual(
      [...MODES].sort()
    );
  });

  it("warns about irreversibility on exactly one option", () => {
    const warned = CURSOR_MODE_OPTIONS.filter((o) => o.note);
    expect(warned.map((o) => o.value)).toEqual(["theme"]);
    expect(warned[0].note).toMatch(/cannot be restyled/i);
  });

  it("only warns about modes that are actually irreversible", () => {
    // A note on an editable mode is a lie that blocks people for no reason.
    for (const o of CURSOR_MODE_OPTIONS) {
      expect(!!o.note, o.value).toBe(cursorIsBakedIntoVideo(o.value));
    }
  });

  it("promises post-record editability only where it holds", () => {
    for (const o of CURSOR_MODE_OPTIONS) {
      const claimsEditable = /after recording|any time|at any time/i.test(o.description);
      expect(claimsEditable, o.value).toBe(cursorIsPostRecordEditable(o.value));
    }
  });

  it("does not describe a clean mode as recording the OS cursor", () => {
    // The old panels had this backwards: "Use System Cursor" was captioned
    // "records your actual Windows cursor".
    for (const o of CURSOR_MODE_OPTIONS.filter(
      (x) => !cursorIsBakedIntoVideo(x.value)
    )) {
      expect(o.description, o.value).not.toMatch(/your (actual|real) Windows cursor/i);
    }
  });
});

describe("modeForPickedPack", () => {
  it("selects a mode that can still be changed later", () => {
    // The whole compromise: choosing artwork must not silently cost editability.
    expect(cursorIsPostRecordEditable(modeForPickedPack())).toBe(true);
  });

  it("is not theme", () => {
    expect(modeForPickedPack()).not.toBe("theme");
  });

  it("records cleanly, so the pack is composited by us rather than captured", () => {
    expect(suppressesOsCursor(modeForPickedPack())).toBe(true);
    expect(shouldDrawCursorOverlay(modeForPickedPack())).toBe(true);
  });
});

describe("pack mode", () => {
  it("records clean, like system", () => {
    expect(suppressesOsCursor("pack")).toBe(true);
  });

  it("leaves no cursor in the footage", () => {
    expect(cursorIsBakedIntoVideo("pack")).toBe(false);
  });

  it("draws an overlay cursor at export", () => {
    expect(shouldDrawCursorOverlay("pack")).toBe(true);
  });

  it("stays fully editable after recording", () => {
    expect(cursorIsPostRecordEditable("pack")).toBe(true);
    expect(pointerLockState("pack").locked).toBe(false);
  });
});

describe("cursorScopeLabel", () => {
  it("claims the export in system mode", () => {
    expect(cursorScopeLabel("system")).toMatch(/export/i);
  });

  it("must NOT claim the export in theme mode", () => {
    // This is the copy that used to say "Applied to the preview and to the
    // exported video" unconditionally — false in theme mode, where the renderer
    // skips the cursor pass entirely. The two must stay distinct.
    expect(cursorScopeLabel("theme")).toMatch(/preview only/i);
    expect(cursorScopeLabel("theme")).not.toMatch(/applies to the preview and the export/i);
  });

  it("differs between the two modes", () => {
    expect(cursorScopeLabel("system")).not.toBe(cursorScopeLabel("theme"));
  });
});

describe("pointerLockState", () => {
  it("is unlocked in system mode, with nothing to say", () => {
    const state = pointerLockState("system");
    expect(state.locked).toBe(false);
    expect(state.reason).toBe("");
  });

  it("locks in theme mode and offers a concrete remedy", () => {
    const state = pointerLockState("theme");
    expect(state.locked).toBe(true);
    expect(state.reason).toBe(THEME_MODE_LOCK_REASON);
    // A reason with no next step is just a dead end; the remedy is the part
    // that makes the lock tolerable. It must point at a mode that actually works.
    expect(state.remedy).toBeTruthy();
    expect(state.remedy).toMatch(/cursor pack/i);
    for (const mode of MODES) {
      if (mode === "theme") continue;
      expect(cursorIsPostRecordEditable(mode), mode).toBe(true);
    }
  });

  it("agrees with shouldDrawCursorOverlay, so the panel and the renderer cannot disagree", () => {
    for (const mode of MODES) {
      expect(pointerLockState(mode).locked).toBe(!shouldDrawCursorOverlay(mode));
    }
  });
});