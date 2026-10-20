/**
 * cursorDiagnostics.ts
 *
 * Why is the cursor not doing what I asked for?
 *
 * The editor has a dozen inputs that decide what the cursor overlay draws, and
 * until now it reported on none of them. Every failure looked identical: you
 * move a control, nothing visibly happens, and there is nothing to go on. Two
 * of the bugs fixed so far were found by reading code rather than by the app
 * telling anyone — neither was discoverable from the UI.
 *
 * So this is deliberately not a debug flag. "Why is my cursor not changing?" is
 * a question a real user asks, and the honest answer is usually one of these.
 * Each check below is a state the user can *do something about*, which is why
 * they are worth surfacing rather than only logging.
 */

/** Severity, ordered: the first `error` is what the user needs to hear first. */
export type CursorProblemSeverity = "error" | "warning" | "info";

export interface CursorProblem {
  id: string;
  severity: CursorProblemSeverity;
  /** One line, no jargon. Says what is wrong. */
  title: string;
  /** What to do about it, if there is anything. */
  remedy?: string;
}

export interface CursorDiagnosticsInput {
  /** A cursor.json was found and parsed. */
  datasetLoaded: boolean;
  /** How many telemetry samples it holds. Zero means no positions. */
  sampleCount: number;
  /** "Show Cursor" switch. */
  showCursor: boolean;
  /** "Replace OS Cursor" switch — gates the whole overlay. */
  replaceCursor: boolean;
  /** The operating system asked for reduced motion. */
  reducedMotion: boolean;
  /** The recording's frames already contain a cursor. */
  cursorBurnedIn: boolean;
  /**
   * Is the cursor in the pixels the one the user asked for?
   *
   * Only theme mode says yes. Elsewhere a cursor in the footage is a capture
   * artefact, and the studio cursor is drawn on top of it — so the glyph really
   * can be restyled, and warning otherwise contradicts the live controls beside
   * it. `cursorBurnedIn` on its own cannot distinguish the two cases.
   */
  cursorIsTheRequestedOne?: boolean;
  /** A cursor pack is selected. */
  hasPack: boolean;
  /** The pack's artwork finished decoding. */
  artworkReady: boolean;
  /** The artwork is still decoding on its first frames. */
  artworkPending: boolean;
}

export interface CursorDiagnostics {
  problems: CursorProblem[];
  /** True when something is actively preventing the cursor from being drawn. */
  blocked: boolean;
  /**
   * The single most useful sentence about the current cursor, for the panel
   * header. Always populated — a user should never have to infer which cursor
   * is selected.
   */
  summary: string;
}

/**
 * Everything that can stop the cursor appearing, or stop a change to it
 * showing up. Ordered by how much they matter, not by how they are checked.
 */
export function diagnoseCursor(input: CursorDiagnosticsInput): CursorDiagnostics {
  const problems: CursorProblem[] = [];

  if (!input.datasetLoaded) {
    problems.push({
      id: "dataset-missing",
      severity: "error",
      title: "No cursor data for this recording",
      remedy:
        "The cursor cannot be drawn because there are no recorded positions. This recording may predate cursor tracking, or cursor.json failed to load — the console has the reason.",
    });
  } else if (input.sampleCount === 0) {
    problems.push({
      id: "dataset-empty",
      severity: "error",
      title: "This recording has no cursor movement",
      remedy:
        "The cursor data file is empty, so there is nothing to draw. If the pointer moved while recording, the file is damaged.",
    });
  }

  if (!input.replaceCursor) {
    problems.push({
      id: "overlay-disabled",
      severity: "error",
      title: '"Replace OS Cursor" is off',
      remedy: "Turn it on to draw the cursor in the preview and the export.",
    });
  } else if (!input.showCursor) {
    problems.push({
      id: "show-cursor-off",
      severity: "error",
      title: '"Show Cursor" is off',
      remedy: "Turn it on to include the cursor in the preview and the export.",
    });
  }

  if (input.reducedMotion) {
    problems.push({
      id: "reduced-motion",
      severity: "warning",
      title: "Reduced motion is on",
      remedy:
        "Your system asks for reduced motion, so the cursor is not animated in the preview. Settings below still apply to the exported video.",
    });
  }

  /*
   * Only a problem when the captured cursor is the one the user wanted.
   *
   * Outside theme mode a cursor already in the footage is an artefact the studio
   * cursor is drawn over, so it is reported as such and the glyph stays
   * restyleable. Saying "cannot be changed here" while the controls sit right
   * next to it — and now genuinely work — is the kind of copy that teaches
   * people to distrust the panel.
   */
  if (input.cursorBurnedIn && input.cursorIsTheRequestedOne) {
    problems.push({
      id: "cursor-baked-in",
      severity: "warning",
      title: "The cursor is part of the footage",
      remedy:
        "You recorded your real Windows cursor, so its shape is fixed. Cursor size, colour and effects still apply to the overlay.",
    });
  } else if (input.cursorBurnedIn) {
    problems.push({
      id: "cursor-captured-artefact",
      severity: "info",
      title: "A Windows cursor is baked into this recording",
      remedy:
        "It cannot be erased, so the cursor below is drawn on top of it. Turn on 'Hide the recorded cursor' if you can still see it.",
    });
  }

  if (input.hasPack && !input.artworkReady && input.artworkPending) {
    problems.push({
      id: "artwork-loading",
      severity: "info",
      title: "Loading the selected cursor pack",
      remedy: "This resolves on its own within a second or two.",
    });
  } else if (input.hasPack && !input.artworkReady) {
    problems.push({
      id: "artwork-missing",
      severity: "error",
      title: "This cursor pack could not be loaded",
      remedy:
        "Its artwork failed to decode, so the built-in arrow is being used instead. Re-import the pack, or pick another one.",
    });
  }

  const summary = buildSummary(input);

  return {
    problems,
    blocked: problems.some((p) => p.severity === "error"),
    summary,
  };
}

function buildSummary(input: CursorDiagnosticsInput): string {
  const shape = input.hasPack ? "Cursor pack" : "Built-in arrow";
  if (!input.replaceCursor || !input.showCursor) return `${shape} · hidden`;
  if (!input.datasetLoaded || input.sampleCount === 0) return `${shape} · no data`;
  if (input.hasPack && !input.artworkReady) return `${shape} · falling back`;
  return shape;
}

/**
 * The single message to show above the controls, if any.
 *
 * Errors win over warnings, because an error means something is broken while a
 * warning only means something is fixed. Showing a warning while a broken
 * control sits right underneath it is how users end up filing duplicate bugs.
 */
export function primaryCursorProblem(diagnostics: CursorDiagnostics): CursorProblem | null {
  const rank: Record<CursorProblemSeverity, number> = { error: 0, warning: 1, info: 2 };
  const sorted = [...diagnostics.problems].sort(
    (a, b) => rank[a.severity] - rank[b.severity]
  );
  return sorted[0] ?? null;
}