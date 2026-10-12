/**
 * cursorGlyphResolution.ts
 *
 * Which glyph does the export draw, when the requested one does not exist?
 *
 * ── The problem this fixes ────────────────────────────────────────────────────
 * Two export paths resolved this independently and disagreed:
 *
 *   `frameRenderer` (worker):   pack[type] → pack[default] → builtin[type] → …
 *   `videoExportCompositor`:    pack[type] → builtin[type] → builtin[default]
 *
 * The second falls through to a *stock built-in* arrow before it ever tries the
 * pack's default. So a themed cursor pack missing one glyph produced a themed
 * preview and a Windows arrow in the exported file — same recording, same
 * settings, two different cursors depending on which export path ran.
 *
 * That is invisible until someone swaps their cursor after recording, which is
 * exactly the thing this codebase wants to support well.
 *
 * ── The rule ──────────────────────────────────────────────────────────────────
 * Never mix sources mid-chain. If a pack is chosen, the pack supplies the
 * fallback; the built-in set is only consulted when there is no pack at all.
 * Otherwise the exported footage quietly reverts to the OS artwork the user just
 * asked to replace.
 */

/** Where the chosen glyph came from. */
export type CursorGlyphSource = "explicit" | "pack" | "builtin";

export interface CursorGlyphResolution<T> {
  bitmap: T | null;
  /** Which cache answered. Drives the hotspot lookup. */
  source: CursorGlyphSource;
  /**
   * The type actually found, which is usually *not* the requested one.
   *
   * Callers must use this — not the requested type — to look up a hotspot.
   * Reading the built-in spec for a pack glyph uses the wrong hotspot origin,
   * which offsets the cursor by a few pixels from where it was recorded.
   */
  resolvedType: string;
}

export interface CursorGlyphCaches<T> {
  /** A bitmap the caller already resolved. Wins outright. */
  explicit?: T | null;
  /** Keyed `${packId}:${type}`. */
  pack?: Map<string, T> | null;
  /** Keyed by bare type. */
  builtin?: Map<string, T> | null;
  /** `default` unless the caller names another universal fallback. */
  fallbackType?: string;
  /** Pack id, required to build the pack cache keys. */
  packId?: string | null;
  /** Requested type, e.g. `"text"`. */
  requestedType: string;
}

/**
 * Resolve the glyph to draw, in one documented order.
 *
 * Pure and generic over the bitmap type so it can be exercised without a canvas —
 * `ImageBitmap` is not available under jsdom, and a resolution rule that cannot
 * be unit-tested is a rule that will drift again.
 */
export function resolveCursorGlyph<T>(caches: CursorGlyphCaches<T>): CursorGlyphResolution<T> {
  const {
    explicit,
    pack,
    builtin,
    packId,
    requestedType,
    fallbackType = "default",
  } = caches;

  if (explicit) {
    return { bitmap: explicit, source: "explicit", resolvedType: requestedType };
  }

  // Pack first, and stay inside it. `pack[default]` before `builtin[type]` is the
  // entire point — see the module header.
  if (pack && packId) {
    const packKey = (type: string) => `${packId}:${type}`;
    const exact = pack.get(packKey(requestedType));
    if (exact) {
      return { bitmap: exact, source: "pack", resolvedType: requestedType };
    }
    const packDefault = pack.get(packKey(fallbackType));
    if (packDefault) {
      return { bitmap: packDefault, source: "pack", resolvedType: fallbackType };
    }
  }

  // No pack, or the pack is empty for this session.
  if (builtin) {
    const exact = builtin.get(requestedType);
    if (exact) {
      return { bitmap: exact, source: "builtin", resolvedType: requestedType };
    }
    const builtinDefault = builtin.get(fallbackType);
    if (builtinDefault) {
      return { bitmap: builtinDefault, source: "builtin", resolvedType: fallbackType };
    }
  }

  return { bitmap: null, source: "builtin", resolvedType: fallbackType };
}

/**
 * Does the request need a hotspot override?
 *
 * A pack glyph carries its own hotspot (`hotspotX`/`hotspotY` as 0–1
 * fractions). `getCursorImageSpec` only knows the built-in artwork, so calling
 * it for a pack cursor silently applies the arrow's hotspot to someone else's
 * artwork — and a pack whose pointer is drawn from a different origin ends up
 * offset from its recorded position.
 */
export function needsPackHotspot(source: CursorGlyphSource): boolean {
  return source === "pack";
}