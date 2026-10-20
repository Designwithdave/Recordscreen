/**
 * cursorSuppressionProbe.ts
 *
 * Proves the OS cursor is actually kept out of the captured pixels.
 *
 * ── Why this needs a runtime probe ────────────────────────────────────────────
 * `cursor: "never"` was sent on every capture request for a long time and was
 * silently ignored, because the app used `getUserMedia` + `chromeMediaSource`
 * and that constraint belongs to the Screen Capture API. Nothing failed. The
 * recording simply contained a Windows cursor, and because `cursorBurnedIn` was
 * written from intent the export drew the studio cursor on top of it.
 *
 * No amount of reading the source catches that. It has to be measured in the
 * real runtime, against the real capture path — which is what this does.
 *
 * ── How the measurement avoids fooling itself ─────────────────────────────────
 * The obvious test — capture with `cursor: "never"` and with `cursor: "always"`,
 * and see whether the frames differ — needs the *other* half of the constraint to
 * work too, so a failure in either direction is ambiguous.
 *
 * This holds the constraint fixed at `"never"` and varies only **where the mouse
 * is**:
 *
 *   1. Park the pointer at a known spot.
 *   2. Capture a small box centred on it.
 *   3. Move the pointer far away.
 *   4. Capture the *same* box, with the same request.
 *
 * If suppression works, step 2 has no cursor in it and steps 2 and 4 are
 * identical. If suppression is broken, step 2 shows the Windows arrow and the
 * boxes differ. Ambient noise is handled by repeating the A/B/A/B cycle and
 * requiring a consistent, large difference rather than a single sample.
 *
 * The pointer is restored to where it started, so a diagnostic run does not
 * leave someone's cursor parked in a corner.
 */

import { acquireDisplayStream } from "@/lib/displayCapture";

/** Side of the sampled box, in screen pixels. Big enough for any cursor. */
const BOX = 72;

/**
 * Fraction of pixels that must differ for a difference to count as real.
 *
 * A cursor is a large, connected, high-contrast silhouette. Screen noise between
 * two frames a few hundred milliseconds apart — a blinking caret, a scrollbar
 * animating — is sparse and scattered, so it stays well under this.
 */
const DIFF_THRESHOLD = 0.02;

/** Repetitions of the A/B cycle. Each cycle re-parks the pointer. */
const CYCLES = 3;

export type CursorSuppressionVerdict =
  /** Capture worked and the OS cursor was absent. */
  | "pass"
  /** Capture worked and the OS cursor was in the pixels. A real regression. */
  | "fail"
  /**
   * The capture itself produced nothing usable — no painted frame, or the
   * pointer could not be moved.
   *
   * Deliberately not a failure. Some environments cannot capture the desktop at
   * all (a disconnected or non-interactive session yields a uniformly blank
   * frame from Desktop Duplication). Failing there would leave the check
   * permanently red on machines that cannot test it at all, and the fix — the
   * one thing anybody would actually do — would be to delete the check.
   */
  | "inconclusive";

export interface CursorSuppressionResult {
  ok: boolean;
  verdict: CursorSuppressionVerdict;
  /** Did the pointer leave a mark in the sampled box while suppression was on? */
  cursorPresent: boolean;
  /** Median differing-pixel fraction across cycles, suppression requested. */
  diffRatio: number;
  /**
   * Median differing-pixel fraction with suppression **not** requested.
   *
   * This is the control. Without it a broken probe — a dead capture, a box
   * mapped to the wrong pixels, a stalled compositor — reports `diffRatio: 0`
   * and is indistinguishable from suppression genuinely working. With it, the
   * probe must be able to *see* a cursor, so a `0` under suppression means
   * something.
   */
  controlDiffRatio: number;
  /** Did the control observe a cursor? If not, the probe cannot be trusted. */
  controlSawCursor: boolean;
  /**
   * Diagnostics for a failing probe.
   *
   * `distinctColors` is the one to read first: a desktop capture that renders
   * nothing, or a renderer that never painted the video, yields a uniformly
   * blank box that looks exactly like "no cursor here" no matter what the
   * constraint did. `mouseMoved` separates that from the pointer simply never
   * having moved.
   */
  distinctColors: number;
  /** Distinct colours across the whole frame — 1 means nothing was painted. */
  frameDistinctColors: number;
  mouseMoved: boolean;
  frameSize: { width: number; height: number } | null;
  cycles: Array<{ withCursor: number; withoutCursor: number }>;
  error?: string;
}

interface Bridge {
  getCursorPosition?: () => Promise<{
    screenX: number;
    screenY: number;
    displayId: string;
  }>;
  setScreenCursorPosition?: (x: number, y: number) => Promise<{ ok: boolean; error?: string }>;
  getScreenSourceId?: () => Promise<string | null>;
  setPendingDisplaySource?: (id: string) => Promise<void>;
}

function bridge(): Bridge | null {
  if (typeof window === "undefined") return null;
  return ((window as unknown as { electronBridge?: Bridge }).electronBridge ?? null);
}

/** Let the compositor deliver at least one frame with the current pointer position. */
async function settle(): Promise<void> {
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  await new Promise((resolve) => setTimeout(resolve, 120));
}

function differs(a: ImageData, b: ImageData): number {
  const n = Math.min(a.data.length, b.data.length);
  if (n === 0) return 0;
  let changed = 0;
  for (let i = 0; i + 3 < n; i += 4) {
    if (
      a.data[i] !== b.data[i] ||
      a.data[i + 1] !== b.data[i + 1] ||
      a.data[i + 2] !== b.data[i + 2] ||
      a.data[i + 3] !== b.data[i + 3]
    ) {
      changed += 1;
    }
  }
  return changed / (n / 4);
}

/**
 * How many distinct colours a sample contains.
 *
 * Distinguishes "a real desktop frame" from "a blank canvas". A capture that
 * never painted gives 1, which is indistinguishable from a genuinely uniform
 * region unless it is checked for.
 */
function distinctColors(a: ImageData): number {
  const seen = new Set<number>();
  for (let i = 0; i + 3 < a.data.length; i += 4) {
    seen.add(
      ((a.data[i] << 16) | (a.data[i + 1] << 8) | a.data[i + 2]) >>> 0,
    );
  }
  return seen.size;
}

/**
 * Run the probe.
 *
 * Never throws: a fault in the probe must be reported as a failed probe, not as
 * an uncaught renderer error that hides the verdict the harness is waiting for.
 */
export async function runCursorSuppressionProbe(): Promise<CursorSuppressionResult> {
  const result: CursorSuppressionResult = {
    ok: false,
    verdict: "inconclusive",
    cursorPresent: false,
    diffRatio: 0,
    controlDiffRatio: 0,
    controlSawCursor: false,
    distinctColors: 0,
    frameDistinctColors: 0,
    mouseMoved: false,
    frameSize: null,
    cycles: [],
  };

  try {
    return await probe(result);
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    console.warn("[CursorSuppressionProbe] probe threw", result.error);
    return result;
  }
}

async function probe(result: CursorSuppressionResult): Promise<CursorSuppressionResult> {
  const api = bridge();
  if (!api?.getCursorPosition || !api?.setScreenCursorPosition) {
    result.error = "cursor position IPC unavailable";
    return result;
  }

  const start = await api.getCursorPosition();
  const sourceId = (await api.getScreenSourceId?.()) ?? null;

  const display = await getDisplayBounds(sourceId);

  // Park the pointer near the middle of the sampled area so the whole glyph —
  // not just its tip — lands inside the box.
  const probeX = display.x + Math.round(display.width / 2);
  const probeY = display.y + Math.round(display.height / 2);
  // Somewhere guaranteed to be outside the sampled box.
  const awayX = display.x + Math.round(display.width / 2);
  const awayY = display.y + display.height - 8;

  /**
   * One A/B cycle set at a fixed `cursor` constraint.
   *
   * Both arms do exactly the same work, so the only difference between them is
   * the constraint — which is what makes the control meaningful.
   */
  const measure = async (suppressSystemCursor: boolean): Promise<number[]> => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    let stream: MediaStream | null = null;

    try {
      const acquired = await acquireDisplayStream({
        sourceId,
        ideal: {},
        suppressSystemCursor,
      });
      stream = acquired.stream;
      video.srcObject = stream;
      await video.play();
      await settle();

      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings?.() ?? {};
      const vw = settings.width ?? video.videoWidth;
      const vh = settings.height ?? video.videoHeight;
      if (!vw || !vh) throw new Error("capture produced no video dimensions");
      result.frameSize = { width: vw, height: vh };

      const canvas = document.createElement("canvas");
      canvas.width = vw;
      canvas.height = vh;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("no 2d context available");

      // Map the probe point from screen pixels into video pixels.
      const sx = (probeX - display.x) / display.width;
      const sy = (probeY - display.y) / display.height;
      const boxX = Math.max(0, Math.min(vw - BOX, Math.round(sx * vw - BOX / 2)));
      const boxY = Math.max(0, Math.min(vh - BOX, Math.round(sy * vh - BOX / 2)));
      const sample = (): ImageData => ctx.getImageData(boxX, boxY, BOX, BOX);

      const ratios: number[] = [];
      for (let cycle = 0; cycle < CYCLES; cycle += 1) {
        await api.setScreenCursorPosition(probeX, probeY);
        await settle();
        const moved = await api.getCursorPosition();
        result.mouseMoved =
          result.mouseMoved ||
          (Math.abs(moved.screenX - probeX) <= 2 && Math.abs(moved.screenY - probeY) <= 2);
        const withCursor = sample();

        await api.setScreenCursorPosition(awayX, awayY);
        await settle();
        const withoutCursor = sample();

        if (cycle === 0) {
          // Liveness: a capture that never painted yields a uniformly blank
          // frame, which is indistinguishable from "no cursor here" when the
          // only thing sampled is a box. Sampling the whole frame once turns
          // that ambiguity into an explicit answer.
          const whole = ctx.getImageData(0, 0, vw, vh);
          result.frameDistinctColors = distinctColors(whole);
          result.distinctColors = Math.max(
            distinctColors(withCursor),
            distinctColors(withoutCursor),
          );
        }

        const ratio = differs(withCursor, withoutCursor);
        ratios.push(ratio);
        result.cycles.push({ withCursor: ratio, withoutCursor: 0 });
      }
      return ratios;
    } finally {
      stream?.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    }
  };

  const median = (values: number[]): number => {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  try {
    // Control first: with suppression *not* requested, the pointer must be
    // visible. If it is not, the capture, the box mapping or the compositor is
    // at fault, and the suppressed arm below cannot prove anything.
    result.controlDiffRatio = median(await measure(false));
    result.controlSawCursor = result.controlDiffRatio > DIFF_THRESHOLD;

    result.diffRatio = median(await measure(true));
  } finally {
    // Always put the pointer back, even if the probe failed partway: this moves
    // the user's real mouse.
    await api.setScreenCursorPosition(start.screenX, start.screenY).catch(() => {});
  }

  result.cursorPresent = result.diffRatio > DIFF_THRESHOLD;

  /*
   * Check the things that make the measurement meaningless *before* judging it.
   * Each of these produced a confident, wrong verdict at some point:
   *   blank frame   — nothing was painted, so "no cursor" is vacuous
   *   mouse never moved — both samples are the same instant
   *   control blind  — the probe cannot see a cursor even when one is certain
   *
   * None of these is evidence about the feature under test, so they are
   * inconclusive rather than failing.
   */
  if (result.frameDistinctColors <= 1) {
    result.ok = false;
    result.verdict = "inconclusive";
    result.error =
      "the capture produced a uniformly blank frame, so nothing can be measured " +
      `(${result.frameSize?.width}x${result.frameSize?.height}) — this environment ` +
      "cannot capture the desktop";
    return result;
  }

  if (!result.mouseMoved) {
    result.ok = false;
    result.verdict = "inconclusive";
    result.error =
      "could not move the OS pointer, so both samples are the same instant and " +
      "the result would be meaningless";
    return result;
  }

  if (!result.controlSawCursor) {
    result.ok = false;
    result.verdict = "inconclusive";
    result.error =
      "the control arm did not see the OS cursor even with cursor:\"always\" " +
      `(${((result.controlDiffRatio ?? 0) * 100).toFixed(2)}% of the box differs), so this ` +
      `probe cannot tell whether suppression works — ` +
      `[frame ${result.frameSize?.width}x${result.frameSize?.height}, ` +
      `boxColors=${result.distinctColors}, frameColors=${result.frameDistinctColors}]`;
    return result;
  }

  // Only now is the measurement about the feature at all.
  result.ok = !result.cursorPresent;
  result.verdict = result.ok ? "pass" : "fail";
  if (!result.ok) {
    result.error =
      `the pointer left a visible mark in ${(result.diffRatio * 100).toFixed(2)}% of ` +
      `the sampled box while the capture requested cursor:"never" — the OS cursor ` +
      `is in the recorded pixels`;
  }

  return result;
}

/** Bounds of the captured display, for mapping screen coordinates. */
async function getDisplayBounds(
  _sourceId: string | null,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const api = bridge();
  const pos = await api?.getCursorPosition?.();
  if (pos?.displayId) {
    const displays = (window as unknown as {
      electronBridge?: {
        getMonitors?: () => Promise<
          Array<{ id: string; bounds: { x: number; y: number; width: number; height: number } }>
        >;
      };
    }).electronBridge?.getMonitors;
    const monitors = (await displays?.()) ?? [];
    const match = monitors.find((m) => String(m.id) === String(pos.displayId));
    if (match) return match.bounds;
  }
  return { x: 0, y: 0, width: window.screen.availWidth, height: window.screen.availHeight };
}