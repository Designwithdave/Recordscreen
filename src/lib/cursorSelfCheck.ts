/**
 * cursorSelfCheck.ts
 *
 * Runs the cursor pipeline for real, in the real renderer.
 *
 * ── Why this runs in the app and not in vitest ─────────────────────────────────
 * The one link in the cursor chain that unit tests cannot reach is
 * `rasterizeSvg`: it calls `createImageBitmap`, which does not exist under
 * jsdom. So the pack assertions in `cursorPackData.test.ts` prove the *data* is
 * sound, and nothing proves the artwork actually rasterises.
 *
 * That gap is not academic. A pack whose SVG Chromium refuses to size — an
 * `<svg>` with only a `viewBox` and no intrinsic width/height is the classic
 * case — rasterises to a 0x0 bitmap. The preview then silently falls back to
 * the built-in arrow and the user concludes the feature is broken, with nothing
 * anywhere reporting a failure.
 *
 * This check runs during a smoke run and reports the outcome through the
 * existing `smoke:ready` handshake, which turns "the cursor pack silently does
 * nothing" into a red build.
 */

import { getCursorPackRegistry, type CursorPack } from "@/lib/cursorPack";
import { resolveCursorArtwork } from "@/lib/cursorArtwork";
import type { CursorType } from "@/lib/cursorSettings";
import type { ExportWorkerInitMessage } from "@/export-engine/exportEngine";
import { runCursorSuppressionProbe } from "@/lib/cursorSuppressionProbe";

/**
 * The exact payload shape the worker accepts.
 *
 * The probe below is only worth running if it exercises the *real* contract, so
 * its init message is typed against `ExportWorkerInitMessage` rather than
 * `Record<string, unknown>`. Untyped, the probe silently drifts from the worker —
 * a renamed field or a newly required one leaves it passing while testing
 * nothing, which is the exact failure this whole module exists to catch.
 */
type WorkerInitPayload = ExportWorkerInitMessage["payload"];

export interface CursorSelfCheckFailure {
  packId: string;
  cursorType: string;
  reason: string;
}

export interface CursorSelfCheckResult {
  ok: boolean;
  /** How many (pack, type) pairs were exercised. */
  attempted: number;
  failures: CursorSelfCheckFailure[];
  /**
   * Sizes of the first few bitmaps. Present because the interesting failure is
   * not an exception but a *0x0* bitmap, which looks like success from the
   * outside and draws nothing.
   */
  sampleSizes: Array<{ packId: string; cursorType: string; width: number; height: number }>;
}

/** Cursor types exercised per pack. */
const PROBE_TYPES: CursorType[] = ["default", "pointer", "text"];

/**
 * Verify every registered pack rasterises to a bitmap with real dimensions.
 *
 * Returns rather than throws: the caller reports the result, and a failure here
 * is information about the packs, not a reason to abort startup.
 */
export async function runCursorSelfCheck(): Promise<CursorSelfCheckResult> {
  const packs = getCursorPackRegistry();
  const failures: CursorSelfCheckFailure[] = [];
  const sampleSizes: CursorSelfCheckResult["sampleSizes"] = [];
  let attempted = 0;

  // `resolveCursorArtwork` memoises, so probing the same pair twice would read
  // a cache entry and prove nothing about rasterisation.
  for (const pack of packs) {
    for (const type of PROBE_TYPES) {
      attempted += 1;
      let resolved: Awaited<ReturnType<typeof resolveCursorArtwork>> = null;
      try {
        resolved = await resolveCursorArtwork(pack.id, type);
      } catch (err) {
        failures.push({
          packId: pack.id,
          cursorType: type,
          reason: `threw: ${err instanceof Error ? err.message : String(err)}`,
        });
        continue;
      }

      if (!resolved || !resolved.bitmap) {
        failures.push({
          packId: pack.id,
          cursorType: type,
          reason: "resolveCursorArtwork returned no bitmap",
        });
        continue;
      }

      const { width, height } = resolved.bitmap;
      if (sampleSizes.length < 5) {
        sampleSizes.push({ packId: pack.id, cursorType: type, width, height });
      }

      // The failure this whole check exists for: a bitmap that decoded but has
      // no area. `drawImage` on it is a silent no-op, so the cursor would vanish
      // with no error anywhere.
      if (!(width > 0 && height > 0)) {
        failures.push({
          packId: pack.id,
          cursorType: type,
          reason: `rasterised to ${width}x${height} — draws nothing`,
        });
      }
    }
  }

  return { ok: failures.length === 0, attempted, failures, sampleSizes };
}

/**
 * Verify the export worker's cursor path end-to-end.
 *
 * This is the path unit tests cannot reach. The worker has no DOM `Image`, and
 * `createImageBitmap` rejects SVG blobs in a worker in this build, so cursor
 * artwork has to be decoded on the main thread and transferred in. That transfer
 * is easy to break — a missing entry in the transfer list, a `Map` that is
 * structured-cloned but whose bitmaps are detached — and the symptom is an
 * exported video with no cursor at all, which looks like a settings problem
 * rather than a decode failure. So render a frame through the real worker and
 * look for non-background pixels.
 */
/**
 * Drive the real export worker and look for cursor pixels in a rendered frame.
 *
 * Never throws: a fault in the check itself must be reported as a failed check,
 * not as an uncaught renderer error that hides the cursor verdict.
 */
async function checkWorkerCursorPipeline(packId: string): Promise<{
  workerCursorDrawn: boolean;
  workerCursorError?: string;
}> {
  try {
    return await runWorkerCursorPipeline(packId);
  } catch (err) {
    return {
      workerCursorDrawn: false,
      workerCursorError: `worker check threw: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }
}

async function runWorkerCursorPipeline(packId: string): Promise<{
  workerCursorDrawn: boolean;
  workerCursorError?: string;
}> {
  const width = 160;
  const height = 120;
  let worker: Worker;
  try {
    worker = new Worker(new URL("../export-engine/worker.ts", import.meta.url), {
      type: "module",
    });
  } catch (err) {
    return {
      workerCursorDrawn: false,
      workerCursorError: `worker could not be constructed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }

  try {
    // Positions are percentages of the frame, and replay events use `time`/`type`,
    // matching the real call sites so the cursor lands inside the frame rather
    // than being scaled from a pixel value.
    const cursorEvents = [
      { time: 0, x: 50, y: 50, type: "move" as const, cursorType: "default" as const },
    ];

    return await new Promise((resolve) => {
      let lastMessage = "none";
      let builtinCacheSize = -1;
      let packCacheSize = -1;
      const timer = setTimeout(() => {
        worker.terminate();
        resolve({
          workerCursorDrawn: false,
          workerCursorError: `worker render timed out (last message: ${lastMessage})`,
        });
      }, 20000);

      worker.onerror = (event) => {
        clearTimeout(timer);
        worker.terminate();
        resolve({
          workerCursorDrawn: false,
          workerCursorError: `worker error: ${event.message ?? "unknown"}`,
        });
      };

      worker.onmessage = (event: MessageEvent) => {
        const data = event.data as {
          type: string;
          payload?: { message?: string };
        };
        lastMessage = data.type;
        if (data.type === "error") {
          clearTimeout(timer);
          worker.terminate();
          resolve({
            workerCursorDrawn: false,
            workerCursorError: `worker error: ${data.payload?.message ?? "unknown"}`,
          });
          return;
        }
        if (data.type === "ready") {
          // `render-batch` requires a real screen frame; supply a blank one so the
          // only non-uniform pixels can come from the cursor glyph.
          const blank = new OffscreenCanvas(width, height);
          blank.getContext("2d")?.fillRect(0, 0, width, height);
          const screenFrame = blank.transferToImageBitmap();
          worker.postMessage(
            {
              type: "render-batch",
              payload: {
                frames: [
                  {
                    frameIndex: 0,
                    time: 0,
                    prevTime: 0,
                    screenFrame,
                    screenWidth: width,
                    screenHeight: height,
                    cameraFrame: null,
                    cameraWidth: 0,
                    cameraHeight: 0,
                  },
                ],
              },
            },
            [screenFrame],
          );
          return;
        }
        if (data.type === "batch-frames-rendered") {
          clearTimeout(timer);
          worker.terminate();
          const frames = (
            data as unknown as { payload: { frames: Array<{ buffer: ArrayBuffer }> } }
          ).payload.frames;
          // `render-batch` returns stripped RGB24, so three bytes per pixel.
          const pixels = new Uint8Array(frames[0]?.buffer ?? new ArrayBuffer(0));
          // The backdrop is a flat fill; the cursor glyph is what differs from it.
          const distinct = new Set<number>();
          for (let i = 0; i + 2 < pixels.length; i += 3) {
            distinct.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
          }
          resolve({
            workerCursorDrawn: distinct.size > 1,
            workerCursorError:
              distinct.size > 1
                ? undefined
                : `worker rendered a uniform frame: no cursor pixels were drawn (transferred ${builtinCacheSize} built-in and ${packCacheSize} pack glyphs)`,
          });
        }
      };

      void buildWorkerCursorTestInit(width, height, cursorEvents, packId).then(
        (built) => {
          builtinCacheSize = built.payload.cursorBitmapCache?.size ?? 0;
          packCacheSize = built.payload.packCursorBitmapCache?.size ?? 0;
          worker.postMessage({ type: "init", payload: built.payload }, built.transfers);
        },
      );
    });
  } finally {
    worker.terminate();
  }
}

/** Build an init payload plus the transfer list for the worker cursor check. */
async function buildWorkerCursorTestInit(
  width: number,
  height: number,
  cursorEvents: WorkerInitPayload["cursorEvents"],
  packId: string,
): Promise<{
  payload: WorkerInitPayload;
  transfers: ImageBitmap[];
}> {
  const { buildWorkerCursorBitmapsForTest } = await import(
    "../export-engine/exportEngine"
  );
  const { cursorBitmapCache, packCursorBitmapCache } = await buildWorkerCursorBitmapsForTest({
    cursorPackId: packId,
  });
  return {
    payload: {
      width,
      height,
      cursorEvents,
      zoomKeyframes: [],
      // `CURSOR_CARD_FRACTION` is the scale that yields 1:1 cursor sizing in the
      // export path, so the glyph lands at a plausible size instead of swamping
      // the frame. Hard-coded rather than imported to keep this probe's geometry
      // pinned to what the renderer actually sends.
      cursorSizeFraction: 0.025,
      showClickRipple: true,
      scenePaddingPx: 0,
      backgroundFill: { kind: "solid", color: "#000000" },
      shadowStrength: 0,
      borderRadius: 0,
      cameraShape: "circle",
      includeCamera: false,
      cameraKeyframes: [],
      cameraStartTime: 0,
      cameraEndTime: 0,
      outputMode: "rgba",
      exportQuality: "medium",
      cursorPackId: packId,
      cursorBitmapCache,
      packCursorBitmapCache,
    },
    transfers: [...cursorBitmapCache.values(), ...packCursorBitmapCache.values()],
  };
}

/**
 * Verify the built-in glyphs rasterise too.
 *
 * These are the fallback for every failure above, so a broken fallback turns
 * "the pack did not load" into "there is no cursor at all".
 */
export async function runBuiltinCursorSelfCheck(): Promise<CursorSelfCheckResult> {
  const failures: CursorSelfCheckFailure[] = [];
  const sampleSizes: CursorSelfCheckResult["sampleSizes"] = [];
  let attempted = 0;

  for (const type of PROBE_TYPES) {
    attempted += 1;
    const resolved = await resolveCursorArtwork(null, type);
    if (!resolved || !resolved.bitmap) {
      failures.push({
        packId: "<builtin>",
        cursorType: type,
        reason: "built-in glyph produced no bitmap",
      });
      continue;
    }
    const { width, height } = resolved.bitmap;
    if (sampleSizes.length < 5) {
      sampleSizes.push({ packId: "<builtin>", cursorType: type, width, height });
    }
    if (!(width > 0 && height > 0)) {
      failures.push({
        packId: "<builtin>",
        cursorType: type,
        reason: `built-in glyph rasterised to ${width}x${height}`,
      });
    }
  }

  return { ok: failures.length === 0, attempted, failures, sampleSizes };
}

/**
 * What the runtime can actually do.
 *
 * Reported because the failure mode here is silent by construction: both
 * rasterisers (`rasterizeSvg` and `getCursorImageBitmap`) swallow their errors
 * and return null, so "no cursor artwork anywhere" has no cause attached to it.
 * The first version of this check reported exactly that — 78 failures, all
 * "returned no bitmap", no explanation — which is not actionable.
 */
export interface CursorRuntimeCapabilities {
  hasCreateImageBitmap: boolean;
  hasBlob: boolean;
  hasImageBitmapConstructor: boolean;
  /** A minimal 1x1 PNG decoded directly, to separate "API missing" from "SVG rejected". */
  pngDecodeWorks: boolean;
  /** A minimal SVG decoded directly, which is what the cursor path actually does. */
  svgDecodeWorks: boolean;
  svgDecodeError?: string;
  /**
   * Whether a frame rendered by the real export worker contains cursor pixels.
   *
   * This is the assertion that matters: it exercises the main-thread decode →
   * transfer → worker draw chain, which is where a cursor silently disappears.
   * The worker does not decode artwork itself — a `DedicatedWorkerGlobalScope`
   * has no DOM `Image` and `createImageBitmap` rejects SVG blobs there — so
   * `workerSvgDecodeWorks` was removed rather than kept as a probe of a path
   * that no longer runs. `workerCursorDrawn` is the end-to-end answer instead.
   */
  workerCursorDrawn: boolean;
  workerCursorError?: string;
  /**
   * Whether the capture actually excluded the OS cursor.
   *
   * Separate from every artwork question above: artwork can be perfect and the
   * footage can still contain a baked-in Windows cursor, which the export then
   * draws a second one over. Measured by
   * `runCursorSuppressionProbe`, not asserted from the constraint being sent.
   */
  cursorSuppressionOk: boolean;
  cursorSuppressionVerdict: "pass" | "fail" | "inconclusive";
  cursorSuppressionDetail: {
    cursorPresent: boolean;
    diffRatio: number;
    controlDiffRatio: number;
    controlSawCursor: boolean;
    distinctColors: number;
    frameDistinctColors: number;
    mouseMoved: boolean;
    frameSize: { width: number; height: number } | null;
    error?: string;
  };
  userAgent: string;
}

async function probe(
  blob: Blob,
  label: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const bitmap = await createImageBitmap(blob);
    const w = bitmap?.width ?? 0;
    const h = bitmap?.height ?? 0;
    // A 0-area decode is the same failure as a rejection for our purposes.
    return w > 0 && h > 0 ? { ok: true } : { ok: false, error: `${label} decoded to ${w}x${h}` };
  } catch (err) {
    return { ok: false, error: `${label}: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export async function probeCursorRuntime(): Promise<CursorRuntimeCapabilities> {
  // 1x1 transparent PNG, base64 — the smallest thing that must always decode.
  const PNG_1PX =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  const png = await probe(
    new Blob([Uint8Array.from(atob(PNG_1PX), (c) => c.charCodeAt(0))], {
      type: "image/png",
    }),
    "png"
  );

  const MINIMAL_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#fff"/></svg>';
  const svg = await probe(new Blob([MINIMAL_SVG], { type: "image/svg+xml" }), "svg");

  const workerPipeline = await checkWorkerCursorPipeline("windows-default");

  /*
   * Runs last, and deliberately: it moves the real mouse, so it must not be
   * racing the artwork checks for the compositor.
   */
  const suppression = await runCursorSuppressionProbe();

  return {
    hasCreateImageBitmap: typeof createImageBitmap === "function",
    hasBlob: typeof Blob === "function",
    hasImageBitmapConstructor: typeof ImageBitmap === "function",
    pngDecodeWorks: png.ok,
    svgDecodeWorks: svg.ok,
    svgDecodeError: svg.error,
    ...workerPipeline,
    cursorSuppressionOk: suppression.verdict === "pass",
    cursorSuppressionVerdict: suppression.verdict,
    cursorSuppressionDetail: {
      cursorPresent: suppression.cursorPresent,
      diffRatio: suppression.diffRatio,
      controlDiffRatio: suppression.controlDiffRatio,
      controlSawCursor: suppression.controlSawCursor,
      distinctColors: suppression.distinctColors,
      frameDistinctColors: suppression.frameDistinctColors,
      mouseMoved: suppression.mouseMoved,
      frameSize: suppression.frameSize,
      error: suppression.error,
    },
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
  };
}

/** Pack count only — cheap, and useful context when a check fails. */
export function registeredPackSummary(): { total: number; ids: string[] } {
  const packs: CursorPack[] = getCursorPackRegistry();
  return { total: packs.length, ids: packs.map((p) => p.id) };
}