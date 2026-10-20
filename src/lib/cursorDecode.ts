/**
 * cursorDecode.ts
 *
 * Turning a cursor SVG string into something a canvas can draw.
 *
 * ── Why this file exists ─────────────────────────────────────────────────────
 * `cursorImages.ts` owns the built-in glyphs; `cursorArtwork.ts` owns the
 * pack-vs-built-in resolution order. Both need to decode, so the decoder used to
 * live in `cursorArtwork.ts` and `cursorImages.ts` imported it — which made the
 * two a cycle, load-bearing only because `decodeSvgImage` happened to be a
 * hoisted function declaration. Nothing enforces that, and a future `const` arrow
 * in that position would have broken every glyph in the app.
 *
 * So the decoder sits here instead: a leaf module with no imports, which both
 * sides may depend on freely.
 *
 * ── Why not `createImageBitmap` ───────────────────────────────────────────────
 * It was the decoder everywhere, and it silently failed for *every* cursor in the
 * app. The smoke run's runtime probe reports it directly:
 *
 *   createImageBitmap present  true
 *   1x1 PNG decodes          true
 *   SVG decodes              false — "The source image could not be decoded."
 *
 * Chromium will not decode an SVG blob through `createImageBitmap` in this
 * build. Every call site caught and discarded the error, so the symptom was a
 * cursor that simply never appeared — with the built-in fallback glyph failing
 * for the same reason, so there was nothing to fall back *to*. All the call sites
 * were replaced together; none works alone.
 *
 * An `<img>` with a data URL goes through the ordinary image pipeline, which
 * handles SVG fine, and `drawImage` accepts an `HTMLImageElement` everywhere an
 * `ImageBitmap` was accepted.
 */

/**
 * Decode an SVG into something drawable.
 *
 * Returns `null` rather than throwing: every caller treats that as "this artwork
 * is unavailable" and falls through to the next candidate in the resolution
 * chain, which is the documented behaviour in `resolveCursorArtwork`.
 */
export function decodeSvgImage(svg: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (typeof Image !== "function") {
      resolve(null);
      return;
    }
    const image = new Image();
    // Settled exactly once. Both `onload` and `onerror` are detached first so a
    // late second event cannot resolve an already-resolved promise.
    const settled = (result: HTMLImageElement | null) => {
      image.onload = null;
      image.onerror = null;
      resolve(result);
    };
    image.onload = () => settled(image);
    image.onerror = () => settled(null);
    try {
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    } catch {
      settled(null);
    }
  });
}

/**
 * Decode an SVG to a transferable `ImageBitmap`, for the export worker.
 *
 * `HTMLImageElement` is how artwork decodes on the main thread, but it cannot be
 * structured-cloned into a worker, and the worker cannot decode SVG itself — a
 * `DedicatedWorkerGlobalScope` has no DOM `Image` constructor, and
 * `createImageBitmap` rejects SVG blobs there for the reason above. So the main
 * thread decodes and then re-draws through an `OffscreenCanvas` to obtain an
 * `ImageBitmap`, which transfers rather than clones.
 *
 * Note this does **not** strip the baked shadow the way the preview path does:
 * pack glyphs have no baked filter, and the worker only draws whatever the main
 * thread hands it.
 */
export async function rasterizeSvgToBitmap(svg: string): Promise<ImageBitmap | null> {
  const image = await decodeSvgImage(svg);
  if (!image) return null;
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  // A 0-area decode is the classic SVG failure: no intrinsic size and no
  // viewBox-derived default, so `drawImage` becomes a silent no-op.
  if (width <= 0 || height <= 0) return null;

  if (typeof OffscreenCanvas !== "function") return null;
  try {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, width, height);
    return canvas.transferToImageBitmap();
  } catch {
    return null;
  }
}