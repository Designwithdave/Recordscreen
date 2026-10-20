/**
 * cursorCaptureMode.ts
 *
 * One question, asked in several places: **is there already a cursor in the
 * recorded pixels?**
 *
 * ── The situation ────────────────────────────────────────────────────────────
 * Two independent things can put a cursor into `screen.webm`:
 *
 *   1. The OS cursor, captured by Chromium. Controlled by the capture
 *      constraint `cursor: "never" | "always"` and driven by
 *      `suppressSystemCursor`, which is derived from the cursor source mode.
 *
 *   2. The app's own replacement cursor, painted by `paintCursorFrame` onto the
 *      same canvas that `canvas.captureStream()`s — i.e. straight into the
 *      recording.
 *
 * (2) used to always happen. It defeats the entire point of the `cursor.json`
 * sidecar: the telemetry exists precisely so the cursor can be re-rendered
 * later, and baking a copy at record time makes the recorded artwork
 * unchangeable. Worse, the export *also* draws a cursor from the dataset, so the
 * baked one and the chosen one were both in every frame — a double cursor that
 * happened to be invisible only because they landed on identical coordinates and
 * the newer art was opaque.
 *
 * So the rule is: **the recorded file must not carry a cursor at all.** Then the
 * cursor is a pure preview/export concern and its appearance is editable for the
 * life of the project.
 *
 * Theme mode is the one unavoidable exception — it asks Chromium for the real OS
 * cursor (`cursor: "always"`), which lands in the pixels and cannot be removed.
 * There is no inpainting anywhere in this codebase and adding one is not
 * tractable. So theme mode recordings are clean-except-for-the-cursor, and the
 * UI says so rather than pretending otherwise.
 */

import type { CursorSourceMode } from "@/lib/cursorPack";

/**
 * Whether Chromium was asked to keep the OS cursor out of the captured frames.
 *
 * Mirrors `useRecordingSession`: only `theme` deliberately *includes* the real
 * cursor, because `windowsCursorService` has just restyled the OS cursor and the
 * whole point is to capture that restyled cursor.
 *
 * `pack` is clean like `system` — the pack artwork is composited by us at export,
 * which is what keeps it restyleable. That is the whole compromise: people who
 * want a themed cursor no longer have to accept a permanently baked one.
 */
export function suppressesOsCursor(sourceMode: CursorSourceMode): boolean {
  return sourceMode !== "theme";
}

/**
 * Whether a cursor graphic is already permanently in the recorded pixels.
 *
 * True only for theme mode. Everything else records clean.
 */
export function cursorIsBakedIntoVideo(sourceMode: CursorSourceMode): boolean {
  return !suppressesOsCursor(sourceMode);
}

/**
 * Whether an export should draw a replacement cursor over the video.
 *
 * False when the pixels already contain one — drawing a second would produce the
 * double cursor. This is the gate the export paths were missing: they checked
 * only `cursorSettings.visible`, which says "does the user want a cursor", not
 * "is there already one in the frame".
 */
export function shouldDrawCursorOverlay(sourceMode: CursorSourceMode): boolean {
  return !cursorIsBakedIntoVideo(sourceMode);
}

/**
 * Whether the cursor's appearance can still be changed after recording.
 *
 * False for theme mode, because the artwork is pixels now. Everything the
 * telemetry sidecar makes editable — position, clicks, size, colour, scale,
 * shadow, spotlight, highlight ring, click animation, trail, motion blur,
 * smoothing — still works, but the glyph itself does not.
 */
export function cursorIsPostRecordEditable(sourceMode: CursorSourceMode): boolean {
  return !cursorIsBakedIntoVideo(sourceMode);
}

/** Shown in the inspector when the cursor can no longer be swapped. */
export const THEME_MODE_LOCK_REASON =
  "You recorded your real Windows cursor, so it is part of the footage and its appearance cannot change.";

/**
 * Shown in the inspector for the editable case, so the benefit is discoverable.
 *
 * Also states the one thing a user cannot discover for themselves: their Windows
 * pointer is hidden *while recording*, because that is the only way to keep it
 * out of the footage — Chromium ignores `cursor: "never"` and the cursor is
 * composited by the desktop, so an uncaptured pointer is the only clean capture.
 * They see the studio cursor instead, drawn live in the preview.
 */
export const SYSTEM_MODE_EDIT_NOTE =
  "Your cursor was recorded as a separate track, so you can swap its style, colour and size at any time — including after recording.";

/**
 * Shown while a recording is running in studio-cursor mode.
 *
 * Deliberately up front. Losing your pointer is startling if it happens without
 * warning, and the fix ("stop and record again") is not obvious to someone who
 * has only just noticed.
 *
 * Carried as a separate `hint` rather than a `note`, because `note` means
 * "irreversible" to every caller and is rendered as a warning. This is the
 * opposite: an editable mode doing what it always did. Putting it in `note` would
 * have made a promise the app keeps look like a caveat it has broken.
 */
export const CURSOR_HIDDEN_DURING_RECORDING_NOTE =
  "Your Windows cursor is hidden while recording so it does not appear in the video. The studio cursor takes its place on screen — nothing is lost.";

/**
 * Warnings for the recorder UI, shown *before* recording.
 *
 * The old copy only explained the lock in the editor, which is the worst moment
 * to discover it: the recording already exists and there is nothing to do about
 * it. Every trade-off here is knowable up front, so it is stated up front.
 */
export const CURSOR_MODE_OPTIONS: ReadonlyArray<{
  value: CursorSourceMode;
  label: string;
  description: string;
  /** Shown when this option is selected, including any irreversibility. */
  note?: string;
  /**
   * Informational, shown when selected. Distinct from `note` because every
   * caller renders `note` as a warning about something that cannot be undone —
   * an editable mode has no such caveat, and borrowing the field would turn a
   * promise the app keeps into a warning that reads like a bug.
   */
  hint?: string;
}> = [
  {
    value: "system",
    label: "Studio cursor",
    description:
      "Records the screen without the pointer and draws a clean arrow back in. Size, colour and effects stay editable after recording.",
    hint: CURSOR_HIDDEN_DURING_RECORDING_NOTE,
  },
  {
    value: "pack",
    label: "Cursor pack",
    description:
      "Records the screen without the pointer and draws the pack you pick back in. Swap to a different pack after recording, any time.",
  },
  {
    value: "theme",
    label: "Record my Windows cursor",
    description:
      "Captures your actual Windows cursor as part of the picture, including accessibility cursors and third-party themes.",
    note: "Cannot be restyled afterwards — the cursor is part of the footage. Everything else about it still is.",
  },
];

/**
 * Why a control is unavailable, and what to do about it.
 *
 * The inspector used to either hide a control or leave it live-but-ignored. Both
 * are worse than saying this out loud: a switch that flips and changes nothing
 * in the exported file is the single most confusing thing this app can do, and
 * it is exactly what theme mode produces for every appearance setting.
 */
export type PointerLockState = {
  /** Appearance settings have no effect on the exported video. */
  locked: boolean;
  /** One line: what is locked. */
  reason: string;
  /** What the user can do instead, when there is something. */
  remedy?: string;
};

/**
 * Whether this recording's appearance settings can still change the export.
 *
 * Distinct from `cursorIsPostRecordEditable` only in intent: that one answers
 * "was this cursor restylable", this answers "does this control do anything",
 * and for appearance settings the two are the same question.
 */
export function pointerLockState(sourceMode: CursorSourceMode): PointerLockState {
  if (cursorIsPostRecordEditable(sourceMode)) {
    return { locked: false, reason: "" };
  }
  return {
    locked: true,
    reason: THEME_MODE_LOCK_REASON,
    remedy:
      "Appearance settings below affect the preview only. To change the cursor in the export, switch to Cursor pack mode — which records cleanly and stays editable.",
  };
}

/**
 * A single truthful sentence about where this recording's cursor will appear.
 *
 * Replaces copy that claimed a pack was "applied to the preview and to the
 * exported video" — which stopped being true in theme mode the moment the
 * renderer learned to skip the cursor pass instead of double-drawing it.
 */
export function cursorScopeLabel(sourceMode: CursorSourceMode): string {
  return shouldDrawCursorOverlay(sourceMode)
    ? "Applies to the preview and the export"
    : "Preview only — the export uses your captured cursor";
}

/**
 * The mode to switch to when the user picks a cursor pack.
 *
 * Picking artwork is an expression of taste, and taste should not silently cost
 * the user their ability to change it later. So this lands on `pack` — clean
 * capture, themed artwork — rather than `theme`, which bakes the OS cursor in.
 */
export function modeForPickedPack(): CursorSourceMode {
  return "pack";
}