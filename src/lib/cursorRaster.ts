/**
 * Cursor SVG → ImageBitmap, in a way Chromium (and so Electron) supports.
 *
 * Every export path used `createImageBitmap(new Blob([svg], { type: "image/svg+xml" }))`.
 * Chromium rejects SVG blobs there ("The source image could not be decoded"), on
 * the main thread and in workers alike. Every cursor bitmap — the system set and
 * every theme pack, built-in or imported — silently failed to load, so the export
 * fell back to a hand-drawn stock arrow: the custom cursor never reached the file.
 *
 * The fix is to decode the SVG through an <img> (which Chromium does support) and
 * copy it onto a canvas. That needs the DOM, so it runs on the main thread; the
 * export engine rasterizes once there and hands the bitmaps to its workers.
 *
 * The bitmap is rasterized large (CURSOR_RASTER_PX square) rather than at the
 * SVG's own 24 px, so a cursor drawn at 1080p/4K size is sharp instead of an
 * upscaled 24 px blur.
 */

/** Edge length of a rasterized cursor bitmap, in pixels. */
export const CURSOR_RASTER_PX = 256;

function parseLength(value: string | undefined): number | null {
  if (!value) return null;
  const n = parseFloat(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function readAttr(tag: string, name: string): string | undefined {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, "i"));
  return match?.[2];
}

/**
 * Rewrites the root <svg> so it renders at `px` × `px`, scaling its content the
 * same way the editor preview's `<img width={size} height={size}>` does (uniform,
 * centred — the SVG default `xMidYMid meet`).
 *
 * A viewBox is added from the original width/height when missing; without one,
 * resizing the root would crop the artwork instead of scaling it.
 */
export function prepareCursorSvgForRaster(svg: string, px: number = CURSOR_RASTER_PX): string {
  const rootMatch = svg.match(/<svg\b[^>]*>/i);
  if (!rootMatch) return svg;
  const root = rootMatch[0];

  const width = parseLength(readAttr(root, "width"));
  const height = parseLength(readAttr(root, "height"));
  const hasViewBox = readAttr(root, "viewBox") !== undefined;

  let next = root
    .replace(/\swidth\s*=\s*(["']).*?\1/i, "")
    .replace(/\sheight\s*=\s*(["']).*?\1/i, "");
  const extra: string[] = [`width="${px}"`, `height="${px}"`];
  if (!hasViewBox) {
    extra.push(`viewBox="0 0 ${width ?? 24} ${height ?? width ?? 24}"`);
  }
  if (!/\sxmlns\s*=/.test(next)) {
    extra.push('xmlns="http://www.w3.org/2000/svg"');
  }
  next = next.replace(/^<svg\b/i, `<svg ${extra.join(" ")}`);
  return svg.replace(root, next);
}

function hasDom(): boolean {
  return (
    typeof document !== "undefined" &&
    typeof Image !== "undefined" &&
    typeof document.createElement === "function"
  );
}

async function rasterizeWithImageElement(svg: string, px: number): Promise<ImageBitmap | null> {
  const img = new Image();
  img.decoding = "async";
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  try {
    await img.decode();
  } catch {
    return null;
  }

  const canvas = document.createElement("canvas");
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, px, px);
  ctx.drawImage(img, 0, 0, px, px);
  return createImageBitmap(canvas);
}

/**
 * Decode a cursor SVG into a square ImageBitmap `px` wide. Returns null when the
 * SVG can't be decoded in this context (callers already have a vector fallback).
 */
export async function rasterizeCursorSvg(
  svg: string,
  px: number = CURSOR_RASTER_PX
): Promise<ImageBitmap | null> {
  if (!svg) return null;
  const prepared = prepareCursorSvgForRaster(svg, px);

  if (hasDom()) {
    try {
      const bitmap = await rasterizeWithImageElement(prepared, px);
      if (bitmap) return bitmap;
    } catch {
      // fall through to the blob path
    }
  }

  // Workers have no <img>. Firefox and Safari can decode SVG blobs here;
  // Chromium can't, which is why the export engine rasterizes on the main thread.
  try {
    return await createImageBitmap(new Blob([prepared], { type: "image/svg+xml" }));
  } catch {
    return null;
  }
}
