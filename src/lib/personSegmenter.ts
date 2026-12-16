/**
 * personSegmenter — one shared MediaPipe SelfieSegmentation instance.
 *
 * Used by background blur while recording (`useWebcamSegmentation`), by the
 * editor preview for Camera cutout, and by the export for Camera cutout. The
 * model runs on the main thread (it needs WebGL + a DOM canvas), so calls are
 * queued and run one at a time.
 *
 * The mask MediaPipe hands back is only valid inside its results callback, so
 * callers pass a `consume` function that copies what it needs synchronously.
 * The mask carries the person in its alpha channel (opaque = person).
 */

type SelfieSegmentationType = import("@mediapipe/selfie_segmentation").SelfieSegmentation;
type ResultsType = import("@mediapipe/selfie_segmentation").Results;
type SelfieSegmentationCtor = typeof import("@mediapipe/selfie_segmentation").SelfieSegmentation;

export type MaskConsumer = (mask: CanvasImageSource, image: CanvasImageSource) => void;

let segPromise: Promise<SelfieSegmentationType> | null = null;
let currentConsumer: MaskConsumer | null = null;
let queue: Promise<unknown> = Promise.resolve();

/**
 * Where the app's static files live. Under file:// (packaged app, HashRouter)
 * that's the folder of index.html. Over http the router uses real paths like
 * /editor/<id>, so a page-relative URL would point inside them; resolve
 * against the configured base instead.
 */
function appRootUrl(): string {
  if (window.location.protocol === "file:") return document.baseURI;
  const base = import.meta.env.BASE_URL || "/";
  return new URL(base.startsWith("/") ? base : "/", window.location.origin).href;
}

async function loadSegmenter(): Promise<SelfieSegmentationType> {
  // The package is a Closure-compiled script, not a real ES module: it
  // registers the class on whatever `this` is when it runs. Depending on how
  // Vite wraps it (dev pre-bundle vs. production build), the class ends up as
  // a named export, on `default`, or on the global object.
  const mediapipe = (await import("@mediapipe/selfie_segmentation")) as unknown as {
    SelfieSegmentation?: SelfieSegmentationCtor;
    default?: { SelfieSegmentation?: SelfieSegmentationCtor };
  };
  const Ctor =
    mediapipe.SelfieSegmentation ??
    mediapipe.default?.SelfieSegmentation ??
    (globalThis as { SelfieSegmentation?: SelfieSegmentationCtor }).SelfieSegmentation;
  if (!Ctor) throw new Error("Person segmentation model failed to load");

  const seg = new Ctor({
    // Bundled with the app (see vite.config.ts), so it works offline and from
    // file:// in the packaged app.
    locateFile: (file: string) => new URL(`mediapipe/selfie_segmentation/${file}`, appRootUrl()).href,
  });
  seg.setOptions({ modelSelection: 1, selfieMode: false });
  seg.onResults((results: ResultsType) => {
    const consume = currentConsumer;
    currentConsumer = null;
    if (consume && results.segmentationMask) consume(results.segmentationMask, results.image);
  });
  await seg.initialize();
  return seg;
}

/** Load the model now (e.g. when the user turns blur on), so the first frame isn't slow. */
export function preloadPersonSegmenter(): Promise<void> {
  if (!segPromise) {
    segPromise = loadSegmenter().catch((err) => {
      segPromise = null;
      throw err;
    });
  }
  return segPromise.then(() => undefined);
}

/**
 * Segment one frame. `consume` is called synchronously with the mask when the
 * model has a result; resolves true if it was called.
 */
export function segmentPerson(
  image: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  consume: MaskConsumer
): Promise<boolean> {
  const run = async () => {
    await preloadPersonSegmenter();
    const seg = await segPromise!;
    let called = false;
    currentConsumer = (mask, img) => {
      called = true;
      consume(mask, img);
    };
    try {
      await seg.send({ image });
    } finally {
      currentConsumer = null;
    }
    return called;
  };
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

/** Long edge of the masks kept for Camera cutout (preview and export). */
export const CUTOUT_MASK_SIZE = 320;

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/**
 * A small alpha mask of the person in `source` (any drawable frame: video,
 * VideoFrame, ImageBitmap, canvas), as an ImageBitmap the caller owns. The
 * mask covers the whole source frame, so draw it with the same crop as the
 * camera image. Resolves null if segmentation failed.
 */
export function personMask(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number
): Promise<ImageBitmap | null> {
  if (!sourceWidth || !sourceHeight) return Promise.resolve(null);
  const k = CUTOUT_MASK_SIZE / Math.max(sourceWidth, sourceHeight);
  const w = Math.max(16, Math.round(sourceWidth * k));
  const h = Math.max(16, Math.round(sourceHeight * k));
  const input = makeCanvas(w, h);
  try {
    input.getContext("2d")!.drawImage(source, 0, 0, w, h);
  } catch {
    return Promise.resolve(null);
  }
  const out = makeCanvas(w, h);
  return segmentPerson(input, (mask) => {
    out.getContext("2d")!.drawImage(mask, 0, 0, w, h);
  })
    .then((ok) => (ok ? createImageBitmap(out) : null))
    .catch(() => null);
}
