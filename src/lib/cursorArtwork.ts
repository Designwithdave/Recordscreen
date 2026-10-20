/**
 * Cursor Artwork — the single resolver for cursor bitmaps.
 *
 * ── Why this file exists ─────────────────────────────────────────────────────
 * Resolving "which image represents cursor type T, optionally from pack P" was
 * implemented **four separate times**:
 *
 *   1. `videoExportCompositor.getCachedCursorBitmap`      (2-hop fallback)
 *   2. `videoExportCompositor.getCachedPackCursorBitmap`  (4-hop fallback)
 *   3. `videoExportCompositor` render path, inline        (4-hop fallback)
 *   4. `frameRenderer` render path, inline                (4-hop fallback)
 *
 * plus two hardcoded 18-name preload arrays and two copies of the same
 * `Blob → createImageBitmap` body. The chains were not even uniform: the
 * exported helpers did two hops, the inline sites did four, so a cursor present
 * under one path could resolve to nothing under another.
 *
 * All of them now come through here, so a cursor type added to `CURSOR_SVGS` or
 * to a pack is picked up everywhere at once.
 *
 * ── Resolution order ─────────────────────────────────────────────────────────
 *   pack[type] → pack[default] → builtIn[type] → builtIn[default] → null
 *
 * A pack is allowed to be partial (import only requires 8 of the 18 types), so
 * every step has to fall through rather than assume the pack is complete.
 *
 * ── The baked shadow ─────────────────────────────────────────────────────────
 * Every SVG in `cursorImages.ts` carries its own `<filter id="shadow">`
 * `feDropShadow`, *and* `drawCursorWithEffects` sets `ctx.shadow*` when
 * `shadowEnabled` is true. So the shadow was drawn twice, and — worse —
 * switching the shadow toggle off in the UI changed nothing for built-in
 * cursors in either the preview or the export. Pack cursors have no baked
 * filter, so for those the toggle did work. The two paths therefore disagreed
 * with each other as well as with the toggle.
 *
 * The filter is stripped at rasterization time so that `shadowEnabled` is one
 * honest boolean in all three paths. The artwork is unaffected until it is
 * rasterized, and `getCursorImageSpec()` still returns the original SVG for
 * previews that want the unfiltered version.
 */

import type { CursorType } from "./cursorSettings";
import { getCursorImageBitmap, getCursorImageSpec } from "./cursorImages";
import { getCursorPack } from "./cursorPack";
import { decodeSvgImage } from "./cursorDecode";

/** Keyed `${packId}:${type}` when a pack is in play, else bare `type`. */
function cacheKey(packId: string | null | undefined, type: CursorType): string {
  return packId ? `${packId}:${type}` : type;
}

/**
 * Remove the shadow filter that `CURSOR_SVGS` bakes into every cursor.
 *
 * Done here rather than by editing 18 SVG literals so the artwork stays readable
 * and the decision is documented in one place.
 */
export function stripBakedShadow(svg: string): string {
  if (!svg) return svg;
  return svg
    // Whole filter definitions.
    .replace(/<filter\b[^>]*\bid=["']shadow["'][^>]*>[\s\S]*?<\/filter>/g, "")
    // References to it.
    .replace(/\s+filter=["']url\(#shadow\)["']/g, "")
    // Now-unused <defs> wrappers.
    .replace(/<defs>([\s\S]*?)<\/defs>/g, (_match, inner: string) =>
      inner.trim().length > 0 ? `<defs>${inner}</defs>` : ""
    );
}

/**
 * Decode a pack glyph, with the baked shadow removed.
 *
 * `stripBakedShadow` is applied here and nowhere else, so `shadowEnabled` stays
 * one honest boolean across the preview and both export paths.
 *
 * Returns `null` on failure — callers fall through to the next candidate in the
 * resolution chain rather than substituting an arrow.
 */
async function rasterizeSvg(svg: string): Promise<HTMLImageElement | null> {
  if (!svg) return null;
  return decodeSvgImage(stripBakedShadow(svg));
}

// ─────────────────────────────────────────────────────────────────────────────
// Resolution
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A decoded cursor glyph.
 *
 * An `HTMLImageElement`, not an `ImageBitmap`: Chromium rejects SVG blobs
 * through `createImageBitmap` in this build, and both rasterisers swallowed the
 * failure — so no cursor artwork ever loaded, packs or built-in alike. See
 * `cursorDecode.ts`.
 */
export interface ResolvedCursorArtwork {
  /** Where the bitmap came from - useful for diagnostics and tests. */
  source: "pack" | "builtin";
  /** The type that actually resolved, which may differ from the one requested. */
  resolvedType: CursorType;
  bitmap: HTMLImageElement | null;
}

/**
 * Resolve `(packId, type)` to a bitmap, rasterizing on first use.
 *
 * Returns `bitmap: null` when nothing could be produced. Callers should treat
 * that as "draw nothing" rather than substituting an arrow: a cursor that
 * silently changes shape is worse than one that is briefly missing.
 */
export async function resolveCursorArtwork(
  packId: string | null | undefined,
  type: CursorType
): Promise<ResolvedCursorArtwork | null> {
  const cached = getCachedCursorArtwork(packId, type);
  if (cached) return cached;

  const order: Array<{ source: "pack" | "builtin"; resolvedType: CursorType; svg?: string }> = [];

  const pack = packId ? getCursorPack(packId) : null;
  if (pack) {
    const cursors = pack.cursors as Partial<Record<CursorType, { svg?: string }>>;
    if (cursors[type]?.svg) order.push({ source: "pack", resolvedType: type, svg: cursors[type]!.svg });
    if (cursors.default?.svg) order.push({ source: "pack", resolvedType: "default", svg: cursors.default!.svg });
  }

  if (getCursorImageSpec(type)) order.push({ source: "builtin", resolvedType: type });
  order.push({ source: "builtin", resolvedType: "default" });

  for (const candidate of order) {
    const bitmap =
      candidate.source === "pack"
        ? await rasterizeSvg(candidate.svg!)
        : await getCursorImageBitmap(candidate.resolvedType);
    if (bitmap) {
      const resolved: ResolvedCursorArtwork = {
        source: candidate.source,
        resolvedType: candidate.resolvedType,
        bitmap,
      };
      setCachedCursorArtwork(packId, candidate.resolvedType, resolved);
      // Also memoise under the requested type, so the next frame for the same
      // cursor is a cache hit rather than a fresh chain walk.
      if (candidate.resolvedType !== type) setCachedCursorArtwork(packId, type, resolved);
      return resolved;
    }
  }

  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Cache
// ─────────────────────────────────────────────────────────────────────────────

const _artworkCache = new Map<string, ResolvedCursorArtwork | null>();

/** Synchronous cache read — safe to call every animation frame. */
export function getCachedCursorArtwork(
  packId: string | null | undefined,
  type: CursorType
): ResolvedCursorArtwork | null | undefined {
  return _artworkCache.get(cacheKey(packId, type));
}

/**
 * Synchronous cache read for a drawing hot path. `null` when not yet resolved.
 *
 * Returns an `HTMLImageElement` for the reason described on
 * `ResolvedCursorArtwork.bitmap` — Chromium will not decode an SVG blob through
 * `createImageBitmap` in this build.
 */
export function getCachedCursorBitmap(
  packId: string | null | undefined,
  type: CursorType
): HTMLImageElement | null {
  return _artworkCache.get(cacheKey(packId, type))?.bitmap ?? null;
}

function setCachedCursorArtwork(
  packId: string | null | undefined,
  type: CursorType,
  value: ResolvedCursorArtwork | null
): void {
  _artworkCache.set(cacheKey(packId, type), value);
}

export function clearCursorArtworkCache(): void {
  // Nothing to release: the entries are `<img>` elements, which are freed by
  // normal GC once dropped from the cache. `ImageBitmap.close()` only exists on
  // the type we no longer produce.
  _artworkCache.clear();
}

/**
 * Warm the cache for a pack and the built-in set.
 *
 * Worth calling when the Editor mounts or the selected pack changes, so the
 * first frames of playback draw real cursors instead of waiting on a decode.
 */
export async function preloadCursorArtwork(packId?: string | null): Promise<void> {
  const types: CursorType[] = [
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
    "custom",
  ];
  await Promise.all(types.map((t) => resolveCursorArtwork(packId, t)));
}

// ─────────────────────────────────────────────────────────────────────────────
// Hotspot
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Hotspot for `(packId, type)` as a **0..1 fraction**, matching what
 * `getCursorImageSpec` reports and what `drawMotionBlurTrail` expects.
 *
 * Pack assets carry their hotspot in pixels until `cursorNormalizer` converts
 * it; by the time a pack reaches the registry every cursor has been through
 * `normalizePackCursors`, so a value greater than 1 here would mean a pack
 * bypassed normalization and is treated as a pixel count against its own width.
 */
export function getCursorHotspotFraction(
  packId: string | null | undefined,
  type: CursorType,
  cursorTypeKey?: string
): { x: number; y: number } {
  const pack = packId ? getCursorPack(packId) : null;
  if (pack) {
    const cursors = pack.cursors as Record<string, { hotspotX?: number; hotspotY?: number; width?: number; height?: number } | undefined>;
    const hit =
      (cursorTypeKey ? cursors[cursorTypeKey] : undefined) ??
      cursors[type] ??
      cursors.default;
    if (hit) {
      const { hotspotX = 0, hotspotY = 0, width = 0, height = 0 } = hit;
      return {
        x: hotspotX > 1 && width > 0 ? hotspotX / width : hotspotX,
        y: hotspotY > 1 && height > 0 ? hotspotY / height : hotspotY,
      };
    }
  }

  const spec = getCursorImageSpec(type);
  return { x: spec.hotspotX, y: spec.hotspotY };
}