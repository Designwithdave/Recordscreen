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

/**
 * Can the cursor's appearance still be changed for this recording?
 *
 * False only when a cursor is physically in the pixels. Everything derived from
 * the telemetry — position, clicks, size, colour, effects — stays editable even
 * then, because none of that was ever baked.
 */
export function isCursorRestyleable(
  dataset: Pick<CursorDataset, "cursorBurnedIn"> | null | undefined
): boolean {
  return !isCursorBurnedIn(dataset);
}

/**
 * Should the export suppress its cursor overlay?
 *
 * Three sources of truth, in descending order of authority:
 *
 *   1. The dataset. It describes the actual file.
 *   2. The session's source mode. Weaker — it records intent, not outcome, and
 *      is gone entirely once a project is reopened elsewhere.
 *   3. Nothing. Assume the recording is clean.
 *
 * ── Why (3) is "clean" and not "baked" ────────────────────────────────────────
 * The failure modes are not symmetric:
 *
 *   draw when it was baked  → two pointers on screen. Obviously wrong.
 *   skip when it was clean  → no pointer at all. Also obviously wrong, and
 *                             *far* more likely, because two of the three
 *                             source modes record clean.
 *
 * So when the answer is genuinely unknown, showing a cursor is the better
 * failure. Defaulting to "baked" here was silently deleting the pointer from
 * every export whose dataset had not finished loading — the dataset load is
 * async and its error was swallowed, so this path was easy to hit and invisible.
 *
 * `isCursorBurnedIn(null)` still answers `true`, because for a *known* dataset
 * absence of the field genuinely does mean "baked". This function is the one
 * that has to reason about not knowing at all.
 */
export function resolveCursorCapturedInVideo(options: {
  dataset?: Pick<CursorDataset, "cursorBurnedIn"> | null;
  sourceMode?: import("@/lib/cursorPack").CursorSourceMode | null;
}): boolean {
  const { dataset, sourceMode } = options;

  if (dataset) return isCursorBurnedIn(dataset);
  if (sourceMode) return !shouldDrawCursorOverlayForMode(sourceMode);

  return false;
}

/**
 * Local copy of the source-mode rule, kept here so this module has no import
 * cycle with `cursorCaptureMode` (which does not know about datasets).
 *
 * Only `theme` bakes the OS cursor into the pixels.
 */
function shouldDrawCursorOverlayForMode(mode: "system" | "pack" | "theme"): boolean {
  return mode !== "theme";
}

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