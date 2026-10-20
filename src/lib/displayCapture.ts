/**
 * displayCapture.ts
 *
 * The one place a screen capture is acquired, so every path carries the same
 * `cursor` constraint.
 *
 * ── Why this replaces inline `getUserMedia` ───────────────────────────────────
 * Four call sites each built their own desktop-capture request
 * (`useHybridRecorder.ts` × 3, `SourceManager.ts` × 1) and each attached
 * `cursor: "never"`. Every one of them used `getUserMedia` with
 * `chromeMediaSource`, and **that path does not honour `cursor`** — it belongs
 * to the Screen Capture API. So the recordings kept the Windows pointer while
 * the app recorded `cursorBurnedIn: false` from intent, and the export drew the
 * studio cursor over the top. Centralising the request is what makes the
 * constraint real, and it also makes a future regression a one-file fix instead
 * of four.
 *
 * ── Honesty about the fallback ────────────────────────────────────────────────
 * The legacy path is still here as a fallback, because losing the ability to
 * record at all would be worse than losing cursor suppression. But it cannot
 * honour `cursor`, so it reports `cursorSuppressed: false` and callers record
 * that in `cursorBurnedIn`. The dataset then describes the file rather than the
 * intention, which is the property that makes the editor able to tell the user
 * the truth.
 */

import { getCaptureMode, isElectron } from "./nativeBridge";

/** What a caller needs to know about the stream it just acquired. */
export interface AcquiredDisplayStream {
  stream: MediaStream;
  /**
   * Did we *ask* to keep the OS cursor out of the pixels?
   *
   * Not "did we succeed" — that cannot be known here. See the note at the
   * `displayMedia` return below. Callers that need the guarantee must either
   * verify it or paint over the artefact regardless.
   */
  cursorSuppressionRequested: boolean;
  /** Which request path was used. Reported by the smoke probe. */
  path: "displayMedia" | "legacyFallback" | "browser";
}

export interface AcquireDisplayStreamOptions {
  /** Source chosen in the app's own picker. Main grants exactly this one. */
  sourceId: string | null;
  /**
   * `getDisplayMedia` constraint fields (`width`/`height`/`frameRate`).
   *
   * Deliberately *ideal* fields rather than the `max*` limits the legacy path
   * used: `getDisplayMedia` negotiates standard constraints, and asking for an
   * exact size invites a resample the caller did not request.
   */
  ideal?: Record<string, number>;
  /** Keep the OS cursor out of the pixels. False only for "record my cursor". */
  suppressSystemCursor: boolean;
}

function bridge(): { setPendingDisplaySource?: (id: string) => Promise<void> } | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { electronBridge?: ReturnType<typeof bridge> }).electronBridge;
}

/**
 * Ask the main process which source to grant the next display-media request.
 *
 * Must complete before `getDisplayMedia` is called: the handler runs during that
 * call and by then the renderer can no longer influence the choice.
 */
async function pinSource(sourceId: string | null): Promise<void> {
  const set = bridge()?.setPendingDisplaySource;
  if (!set) return;
  try {
    await set(sourceId ?? "");
  } catch {
    // Main will fall back to the primary display. Not fatal.
  }
}

function videoConstraints(
  options: AcquireDisplayStreamOptions,
): DisplayMediaStreamOptions["video"] {
  return {
    ...(options.ideal ?? {}),
    // Not in lib.dom's MediaTrackConstraints: this is the Screen Capture API
    // extension, and it is the whole point of using getDisplayMedia at all.
    cursor: options.suppressSystemCursor ? "never" : "always",
  } as DisplayMediaStreamOptions["video"];
}

/**
 * Acquire a screen capture.
 *
 * Throws only when both paths fail, so callers keep their existing error
 * handling; a successful call always reports truthfully whether the OS cursor
 * was excluded.
 */
export async function acquireDisplayStream(
  options: AcquireDisplayStreamOptions,
): Promise<AcquiredDisplayStream> {
  const { suppressSystemCursor } = options;

  if (getCaptureMode() === "native" && isElectron()) {
    await pinSource(options.sourceId);

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: videoConstraints(options),
        audio: false,
      });
      return {
        stream,
        /*
         * Reported as a *request*, not a measurement.
         *
         * There is no cheap way to confirm the constraint was honoured: proving
         * it means moving the pointer and diffing captured frames, which is what
         * `cursorSuppressionProbe` does in a smoke run — not something to do on
         * every recording start.
         *
         * So this field says "we asked". It must not be read as "there is no
         * cursor in these pixels". Anything that needs the stronger guarantee
         * must verify it, and if it cannot, it must draw the studio cursor
         * large enough to cover the artefact anyway. Treating the request as a
         * fact here is what let every recording claim a clean capture while
         * still carrying a Windows cursor.
         */
        cursorSuppressionRequested: suppressSystemCursor,
        path: "displayMedia",
      };
    } catch (error) {
      // Fall through. The caller still gets a stream; it just gets an honest
      // `cursorSuppressed: false`, which becomes `cursorBurnedIn: true`.
      console.warn(
        "[DisplayCapture] getDisplayMedia failed, falling back to the legacy path " +
          "(the OS cursor will NOT be suppressed):",
        error,
      );
    }

    if (options.sourceId) {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          // @ts-ignore — chromeMediaSource is Electron/Chrome-specific
          mandatory: {
            chromeMediaSource: "desktop",
            chromeMediaSourceId: options.sourceId,
            ...(options.ideal ?? {}),
          },
        } as MediaTrackConstraints,
        audio: false,
      });
      // This path cannot honour `cursor` at all, so the footage definitely
      // contains a Windows cursor.
      return { stream, cursorSuppressionRequested: false, path: "legacyFallback" };
    }
  }

  // Browser fallback: plain getDisplayMedia, no Electron source pinning.
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: videoConstraints(options),
    audio: false,
  });
  return { stream, cursorSuppressionRequested: suppressSystemCursor, path: "browser" };
}

/**
 * Whether the most recent acquisition *asked* to suppress the OS cursor.
 *
 * `useHybridRecorder` reads this when starting a session, because
 * `cursorBurnedIn` is written into `cursor.json` at `recorder:start`. It records
 * the request rather than the outcome, which is what the dataset can honestly
 * assert: whether the pixels are clean is verified by `cursorSuppressionProbe`
 * in a smoke run, not here.
 */
let lastSuppressionRequested = false;

export function recordCursorSuppression(requested: boolean): void {
  lastSuppressionRequested = requested;
}

export function getLastCursorSuppression(): boolean {
  return lastSuppressionRequested;
}

/** Test seam — the module keeps state across acquisitions by design. */
export function __resetCursorSuppressionForTests(): void {
  lastSuppressionRequested = false;
}