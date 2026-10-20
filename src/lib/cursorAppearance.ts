/**
 * cursorAppearance.ts
 *
 * Which cursor does the export draw, given a recording and a user preference?
 *
 * ── The capability ────────────────────────────────────────────────────────────
 * Camtasia calls these *Cursor Style* modes and Recorded.app mirrors them:
 *
 *   Fixed    one cursor for the whole recording, whatever the pointer was doing
 *   Dynamic  a base style, plus a different glyph when the recorded cursor type
 *            calls for it — so an I-beam over text stays an I-beam
 *   Custom   map each recorded cursor type to a specific style, by hand
 *
 * The value of Dynamic is that it stops a recording looking like everything was
 * done with one hand. It is only possible if the recording actually captured the
 * pointer's type — which is why `cursorBurnedIn` and the per-sample `cursorType`
 * have to travel together.
 */

import type { CursorDataset } from "@/lib/nativeBridge";
import type { CursorType } from "@/lib/cursorSettings";

/** How the recorded cursor types map onto the styles actually drawn. */
export type CursorAppearanceMode = "fixed" | "dynamic" | "custom";

/**
 * Was a cursor baked into the recorded pixels?
 *
 * **Absent resolves to `true`.** Every dataset written before this flag existed
 * did bake the cursor in, so `false` would be a lie — and it would paint a
 * second pointer over every existing recording. See `shared/types.ts`.
 */
export function isCursorBurnedIn(dataset: Pick<CursorDataset, "cursorBurnedIn"> | null | undefined): boolean {
  return dataset?.cursorBurnedIn !== false;
}

/*
 * `isCursorRestyleable` used to live here, answering the same question as
 * `isCursorBurnedIn` inverted, with a docstring claiming the cursor "cannot" be
 * restyled when it was in the pixels.
 *
 * It had no production caller, and the claim is now wrong: outside theme mode a
 * cursor in the footage is an artefact the studio cursor is drawn over, so the
 * glyph *is* restyleable. Deleting it rather than leaving a function whose
 * documented answer contradicts the renderers. The mode-aware question is
 * `cursorCaptureMode.pointerLockState`.
 */

/**
 * Should the export suppress the studio-cursor overlay?
 *
 * ── This is a question about *intent*, not about the pixels ────────────────────
 * It used to answer "is there a cursor in the footage?", via `cursorBurnedIn`,
 * and that conflated two unrelated situations:
 *
 *   1. **Theme mode.** The user deliberately recorded their real Windows cursor.
 *      It is the cursor they want. Adding an overlay gives them two.
 *   2. **Every other mode.** The user asked for the studio cursor and only it. A
 *      cursor already in the pixels is an *artefact* — a capture that was not
 *      clean — and the only remedy is to paint over it.
 *
 * Answering `true` for case 2 meant the overlay was skipped, so the export
 * showed the Windows cursor and no editable one. That is the exact opposite of
 * what "Studio cursor" mode means, and it left the user with no way to restyle
 * anything: the one control they had would only ever reveal the footage's own
 * cursor.
 *
 * ── Why painting over is the only option ─────────────────────────────────────
 * A cursor that has been rasterised into the video cannot be removed. There is
 * no inpainting in this codebase and adding one is not tractable. So for a
 * non-clean recording the choice is between showing the artefact alone or
 * covering it with the cursor the user actually asked for. Covering is the only
 * one that ends up as the thing they wanted, which is why `coverScale` exists in
 * `cursorSettings` to make the covering reliable.
 *
 * Theme mode stays `true`: there the artefact *is* the request.
 */
export function resolveCursorCapturedInVideo(options: {
  /**
   * Retained for call-site compatibility and for the diagnostics that report it.
   *
   * Deliberately not consulted for the decision — see above. A dataset that says
   * the footage is clean and one that says it is not now produce the same
   * overlay, because the overlay is correct either way; only the covering scale
   * changes.
   */
  dataset?: Pick<CursorDataset, "cursorBurnedIn"> | null;
  sourceMode?: import("@/lib/cursorPack").CursorSourceMode | null;
}): boolean {
  return options.sourceMode === "theme";
}

/**
 * Extra scale so the studio cursor fully covers a cursor baked into the footage.
 *
 * The Windows arrow is ~32 px at 100% DPI with its silhouette filling most of
 * that box, while a styled glyph's visible shape occupies proportionally less of
 * its own. Drawn at the same nominal size the baked arrow's edges peek out around
 * the styled one, which reads as "two cursors" even though it is one on top of
 * another. Overshooting by a fixed margin is what makes the cover reliable
 * without changing what the user chose in the size control.
 *
 * Only applied when the footage actually contains a cursor — for a clean
 * recording it would silently make the cursor bigger than the user asked for.
 */
export const CURSOR_COVER_SCALE = 1.4;

/** Every cursor type a Windows pointer can report. */
const KNOWN_CURSOR_TYPES: readonly string[] = [
  "default",
  "pointer",
  "text",
  "crosshair",
  "wait",
  "move",
  "resize-ns",
  "resize-ew",
  "resize-nesw",
  "resize-nwse",
  "not-allowed",
  "help",
  "progress",
  "zoom-in",
  "zoom-out",
  "grab",
  "grabbing",
];

/**
 * The pointer type at a moment, from the dataset.
 *
 * Returns `null` when the recording carries no type information at all, which is
 * the case for every dataset written before this was captured. Callers use that
 * to fall back to `fixed` rather than pretending Dynamic is possible.
 *
 * Sorts before searching. Datasets are written sorted by our own tracker, but
 * they also arrive from imported or hand-edited files, and a binary search over
 * unsorted input does not fail loudly — it silently returns the wrong sample,
 * which would show the wrong cursor glyph at the wrong moment.
 */
export function recordedCursorTypeAt(
  dataset: Pick<CursorDataset, "samples"> | null | undefined,
  timeSeconds: number
): string | null {
  const samples = dataset?.samples;
  if (!samples || samples.length === 0) return null;

  const sorted = [...samples].sort((a, b) => a.t - b.t);

  // Walk back from the nearest sample at or before `t`.
  let low = 0;
  let high = sorted.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (sorted[mid].t <= timeSeconds) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (found < 0) found = 0;

  const type = sorted[found].cursorType;
  return typeof type === "string" && type.length > 0 ? type : null;
}

/** Does this dataset carry real per-sample cursor types? */
export function hasRecordedCursorTypes(
  dataset: Pick<CursorDataset, "samples"> | null | undefined
): boolean {
  const samples = dataset?.samples;
  if (!samples || samples.length === 0) return false;
  // Any real type is enough. A dataset where every sample says "default" is
  // indistinguishable from one that recorded nothing, so require at least one
  // non-default value before promising Dynamic.
  return samples.some((s) => typeof s.cursorType === "string" && s.cursorType !== "default");
}

/** Resolve which style to draw for a recorded cursor type. */
export function resolveCursorAppearance(options: {
  mode: CursorAppearanceMode;
  /** The style the user picked, used by `fixed` and as Dynamic's base. */
  baseType: string;
  /** The type actually recorded at this moment, or null if unknown. */
  recordedType: string | null;
  /** User overrides for `custom`, keyed by recorded type. */
  overrides?: Record<string, string> | null;
}): CursorType {
  const { mode, baseType, recordedType, overrides } = options;

  if (mode === "fixed" || recordedType == null) {
    // Unknown type means there is nothing to switch on — and `fixed` is what
    // every pre-existing dataset gets, which is the honest reading.
    return (baseType || "default") as CursorType;
  }

  if (mode === "custom") {
    const mapped = overrides?.[recordedType];
    return (mapped || baseType || recordedType || "default") as CursorType;
  }

  // dynamic: the recorded type wins when we recognise it, else the base.
  return (KNOWN_CURSOR_TYPES.includes(recordedType)
    ? recordedType
    : baseType || "default") as CursorType;
}

/** What the editor should offer, given what the recording can actually support. */
export function availableAppearanceModes(
  dataset: Pick<CursorDataset, "samples"> | null | undefined
): { mode: CursorAppearanceMode; available: boolean; reason?: string }[] {
  const dynamic = hasRecordedCursorTypes(dataset);
  return [
    { mode: "fixed", available: true },
    {
      mode: "dynamic",
      available: dynamic,
      reason: dynamic
        ? undefined
        : "This recording has no cursor-type data, so every frame uses the base cursor.",
    },
    {
      mode: "custom",
      available: dynamic,
      reason: dynamic ? undefined : "This recording has no cursor-type data to map.",
    },
  ];
}

/** Labels for the editor control. */
export const CURSOR_APPEARANCE_LABELS: Record<CursorAppearanceMode, string> = {
  fixed: "One cursor",
  dynamic: "Match each cursor",
  custom: "Map each cursor",
};

export const CURSOR_APPEARANCE_HINTS: Record<CursorAppearanceMode, string> = {
  fixed: "Use the same cursor for the whole recording.",
  dynamic: "Use the recorded pointer shape — a text beam over text, a hand over a link.",
  custom: "Choose which cursor to use for each recorded pointer shape.",
};