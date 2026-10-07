/**
 * Cursor Asset Normalizer
 *
 * Ensures every imported or bundled cursor asset fits within a standard cursor
 * canvas (32×32px by default), preventing oversized artwork from becoming giant
 * system cursors.
 *
 * Features:
 * - Auto-scale oversized assets to TARGET_SIZE while preserving aspect ratio
 * - Center subject within cursor bounds
 * - Recompute hotspot proportionally
 * - Handle both image-based SVGs (PNG wrappers) and path-based SVGs
 *
 * ── Hotspot units ────────────────────────────────────────────────────────────
 * `CursorPackCursor.hotspotX/Y` is a **0..1 fraction of the cursor canvas**,
 * which is the unit `cursorRasterizer.ts` and the Editor's overlay both expect.
 *
 * Incoming pack files use a different unit: `.cursorpack.json` stores the
 * hotspot in *artwork pixels* (a 24px cursor centred at 12, a 128px arrow tip at
 * 2). This module is the boundary that converts pixels → fraction. It used to
 * return pixels, which meant every imported pack reached the rasterizer in the
 * wrong unit — an imported 32px cursor with hotspot 16 became `16 * (32/32) = 16`
 * by luck, but a built-in pack's `0.5` became `0.5` and pinned to pixel 0,
 * putting every centered cursor's hotspot in the top-left corner.
 */

export const TARGET_CURSOR_SIZE = 32;

export const CURSOR_SIZE_PRESETS = [0.75, 1.0, 1.25, 1.5] as const;
export type CursorSizePreset = (typeof CURSOR_SIZE_PRESETS)[number];

export const MAX_NORMALIZE_THRESHOLD = 64;

export interface NormalizedCursor {
  svg: string;
  width: number;
  height: number;
  /** 0..1 fraction of the canvas width — see the hotspot-unit note above. */
  hotspotX: number;
  /** 0..1 fraction of the canvas height. */
  hotspotY: number;
}

/**
 * Normalize a cursor asset to fit within the target canvas.
 *
 * @param svg   - The SVG string
 * @param width - Original asset width
 * @param height - Original asset height
 * @param hotspotX - Original hotspot X, in pixels from the asset's left edge
 * @param hotspotY - Original hotspot Y, in pixels from the asset's top edge
 * @param targetSize - Desired canvas size (default 32)
 */
export function normalizeCursorAsset(
  svg: string,
  width: number,
  height: number,
  hotspotX: number,
  hotspotY: number,
  targetSize: number = TARGET_CURSOR_SIZE
): NormalizedCursor {
  if (!svg || width <= 0 || height <= 0) {
    return { svg, width, height, hotspotX, hotspotY };
  }

  // Already within target size — no scaling, but the hotspot still has to be
  // converted from pixels to a fraction (see the unit note at the top).
  if (width <= targetSize && height <= targetSize) {
    return {
      svg,
      width,
      height,
      hotspotX: hotspotX / width,
      hotspotY: hotspotY / height,
    };
  }

  // Compute the scale factor to fit within target canvas while preserving aspect ratio
  const scale = Math.min(targetSize / width, targetSize / height);
  const newWidth = Math.round(width * scale);
  const newHeight = Math.round(height * scale);

  // Center the artwork within the target canvas
  const offsetX = Math.round((targetSize - newWidth) / 2);
  const offsetY = Math.round((targetSize - newHeight) / 2);

  // Recompute hotspot proportionally + center offset, then express it as a
  // fraction of the canvas.
  const newHotspotX = Math.round(hotspotX * scale) + offsetX;
  const newHotspotY = Math.round(hotspotY * scale) + offsetY;

  // Normalize the SVG content
  const normalizedSvg = normalizeSvgContent(
    svg,
    width,
    height,
    targetSize,
    targetSize,
    scale,
    offsetX,
    offsetY,
    newWidth,
    newHeight
  );

  return {
    svg: normalizedSvg,
    width: targetSize,
    height: targetSize,
    hotspotX: newHotspotX / targetSize,
    hotspotY: newHotspotY / targetSize,
  };
}

/**
 * Normalize the SVG string itself.
 *
 * For image-based SVGs (containing <image href="...">), we resize the image
 * element and canvas dimensions.
 *
 * For path-based SVGs, we wrap the content in a scaled <g> group.
 */
function normalizeSvgContent(
  svg: string,
  origWidth: number,
  origHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  scale: number,
  offsetX: number,
  offsetY: number,
  newWidth: number,
  newHeight: number
): string {
  const hasImage = /<image\s[^>]*href=["']/.test(svg);

  if (hasImage) {
    return normalizeImageSvg(svg, canvasWidth, canvasHeight, offsetX, offsetY, newWidth, newHeight);
  }

  return normalizePathSvg(svg, canvasWidth, canvasHeight, scale, offsetX, offsetY);
}

/**
 * Normalize an image-based SVG (PNG/bitmap wrapper).
 * Replaces dimensions and image size while keeping the data URL intact.
 */
function normalizeImageSvg(
  svg: string,
  canvasWidth: number,
  canvasHeight: number,
  offsetX: number,
  offsetY: number,
  newWidth: number,
  newHeight: number
): string {
  // Replace SVG width/height/viewBox attributes
  let result = svg
    .replace(
      /width=["']\d+["']/,
      `width="${canvasWidth}"`
    )
    .replace(
      /height=["']\d+["']/,
      `height="${canvasHeight}"`
    )
    .replace(
      /viewBox=["'][^"']*["']/,
      `viewBox="0 0 ${canvasWidth} ${canvasHeight}"`
    );

  // If no viewBox, add one
  if (!result.includes('viewBox="')) {
    result = result.replace(
      /<svg/,
      `<svg viewBox="0 0 ${canvasWidth} ${canvasHeight}"`
    );
  }

  // Replace image dimensions and add positioning
  result = result.replace(
    /<image\s[^>]*>/,
    (match) => {
      let replaced = match
        .replace(/width=["']\d+["']/, `width="${newWidth}"`)
        .replace(/height=["']\d+["']/, `height="${newHeight}"`);

      // Add x/y positioning for centering
      if (!replaced.includes("x=")) {
        replaced = replaced.replace("<image ", `<image x="${offsetX}" `);
      } else {
        replaced = replaced.replace(/x=["']\d+["']/, `x="${offsetX}"`);
      }
      if (!replaced.includes("y=")) {
        replaced = replaced.replace("<image ", `<image y="${offsetY}" `);
      } else {
        replaced = replaced.replace(/y=["']\d+["']/, `y="${offsetY}"`);
      }

      return replaced;
    }
  );

  return result;
}

/**
 * Normalize a path-based SVG by wrapping content in a scaled, centered group.
 */
function normalizePathSvg(
  svg: string,
  canvasWidth: number,
  canvasHeight: number,
  scale: number,
  offsetX: number,
  offsetY: number
): string {
  // Extract the inner content (everything between <svg...> and </svg>)
  const innerMatch = svg.match(/<svg[^>]*>([\s\S]*)<\/svg>/i);
  if (!innerMatch) return svg;

  const innerContent = innerMatch[1];

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${canvasWidth}" height="${canvasHeight}" viewBox="0 0 ${canvasWidth} ${canvasHeight}">`,
    `<g transform="translate(${offsetX}, ${offsetY}) scale(${scale})">`,
    innerContent
      // Remove xmlns from inner SVG content to avoid nesting issues
      .replace(/\s*xmlns=["']http:\/\/www\.w3\.org\/2000\/svg["']/g, ""),
    `</g>`,
    `</svg>`,
  ].join("\n");
}

/**
 * Normalize all cursors in a pack to fit the target canvas.
 * Returns a new pack object with normalized cursors.
 */
export function normalizePackCursors(
  cursors: Record<string, { svg: string; width: number; height: number; hotspotX: number; hotspotY: number }>,
  targetSize: number = TARGET_CURSOR_SIZE
): Record<string, { svg: string; width: number; height: number; hotspotX: number; hotspotY: number }> {
  const normalized: Record<string, { svg: string; width: number; height: number; hotspotX: number; hotspotY: number }> = {};

  for (const [type, cursor] of Object.entries(cursors)) {
    if (!cursor?.svg) {
      normalized[type] = cursor;
      continue;
    }

    // Small enough not to rescale — but `normalizeCursorAsset` is still the
    // thing that converts the hotspot from pixels to a fraction, so it runs
    // unconditionally. Passing these through raw is what left every 24px cursor
    // in a pack carrying a pixel hotspot into the fraction-expecting rasterizer.
    normalized[type] = normalizeCursorAsset(
      cursor.svg,
      cursor.width,
      cursor.height,
      cursor.hotspotX,
      cursor.hotspotY,
      targetSize
    );
  }

  return normalized;
}

/**
 * Compute the effective rendered cursor size in pixels given a base size and
 * a theme-level scale preset.
 */
export function getRenderedCursorSize(
  baseSize: number = TARGET_CURSOR_SIZE,
  themeScale: CursorSizePreset = 1.0,
  presetScale: number = 1.0
): number {
  return Math.round(baseSize * themeScale * presetScale);
}

/**
 * Generate an SVG that shows the cursor at its actual rendered size for preview.
 */
export function generateCursorSizePreviewSvg(
  cursorSvg: string,
  baseSize: number,
  themeScale: CursorSizePreset
): string {
  const renderedSize = getRenderedCursorSize(baseSize, themeScale);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${renderedSize}" height="${renderedSize}" viewBox="0 0 ${renderedSize} ${renderedSize}">
  <image href="data:image/svg+xml,${encodeURIComponent(cursorSvg)}" width="${renderedSize}" height="${renderedSize}"/>
</svg>`;
}
