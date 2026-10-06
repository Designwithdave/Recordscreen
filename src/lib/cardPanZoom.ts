/**
 * Card Pan & Zoom ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the shared descriptor for the free pan/zoom mode of the
 * screen-recording card.
 *
 * ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ Why this lives in `src/lib` ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬
 * The export pipeline never reads the preview DOM. `videoExportCompositor` and
 * `export-engine/frameRenderer` both re-render the composition from state into
 * a fresh canvas, so anything the preview can do to the card has to be
 * serialisable. That is exactly the contract `cameraKeyframes.ts` established
 * for the webcam bubble (`cameraSceneLayout`, `cameraPxRect`,
 * `cameraTravelRangeForScene` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â each consumed by the preview *and* both
 * renderers, with parity asserted in `cameraKeyframes.test.ts`). This module
 * follows that convention: one pure descriptor, one pure resolver, every
 * consumer goes through them.
 *
 * ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ What the transform means ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬
 *   scene(p) = translate + scale * p        (p in card-local pixels)
 *
 * Same algebra as the preview layer's `transform: translate(x, y) scale(zoom)`
 * with `transform-origin: 0 0`, and deliberately the same order. `scale` first
 * would multiply the translation by the zoom factor, so the preview and the
 * export would drift apart as soon as the user zoomed in.
 */

/** Authored state for the card's interactive pan/zoom. */
export interface CardPanZoom {
  /** Master gate. `false` pins the card to its cover ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the historic behaviour. */
  enabled: boolean;
  /** Scale factor. 1 is natural size. */
  zoom: number;
  /** Translation in scene pixels, applied before the scale. */
  x: number;
  y: number;
}

/** The resolved 2D transform, in the order the context must apply it. */
export interface CardTransform {
  translateX: number;
  translateY: number;
  scale: number;
}

/** The "locked to the cover" state. Every renderer treats this as a no-op. */
export const CARD_PAN_ZOOM_LOCKED: CardPanZoom = {
  enabled: false,
  zoom: 1,
  x: 0,
  y: 0,
};

export const IDENTITY_CARD_TRANSFORM: CardTransform = {
  translateX: 0,
  translateY: 0,
  scale: 1,
};

/**
 * Coerce anything that crossed a worker `postMessage` boundary into a usable
 * descriptor. Total by construction: a worker payload, a restored project file
 * and a fresh default must all be able to pass through here.
 */
export function normalizeCardPanZoom(
  raw: Partial<CardPanZoom> | null | undefined,
): CardPanZoom {
  if (!raw || typeof raw !== "object") return CARD_PAN_ZOOM_LOCKED;

  const zoom = Number(raw.zoom);
  const x = Number(raw.x);
  const y = Number(raw.y);

  return {
    enabled: raw.enabled === true,
    // Guard against 0/negative: a zero scale collapses the CTM and makes every
    // later `scale()` a no-op, which is unrecoverable for the rest of the frame.
    zoom: Number.isFinite(zoom) && zoom > 0 ? zoom : 1,
    x: Number.isFinite(x) ? x : 0,
    y: Number.isFinite(y) ? y : 0,
  };
}

/**
 * Resolve a descriptor to the numbers a renderer applies.
 *
 * A disabled descriptor -- or one that happens to be the identity -- resolves to
 * the exact identity so callers can skip the `save`/`restore` pair entirely on
 * the overwhelmingly common cover-bound path.
 */
export function resolveCardTransform(
  raw: Partial<CardPanZoom> | null | undefined,
): CardTransform {
  const panZoom = normalizeCardPanZoom(raw);
  if (!panZoom.enabled) return IDENTITY_CARD_TRANSFORM;

  const { zoom, x, y } = panZoom;
  if (zoom === 1 && x === 0 && y === 0) return IDENTITY_CARD_TRANSFORM;

  return { translateX: x, translateY: y, scale: zoom };
}

export function isIdentityCardTransform(transform: CardTransform): boolean {
  return (
    transform.scale === 1 &&
    transform.translateX === 0 &&
    transform.translateY === 0
  );
}

/**
 * The subset of `CanvasRenderingContext2D` that the transform needs.
 * `OffscreenCanvasRenderingContext2D` satisfies it structurally, which is what
 * lets the worker renderer share this code path.
 */
export type CardTransformContext = {
  save: () => void;
  restore: () => void;
  translate: (x: number, y: number) => void;
  scale: (x: number, y: number) => void;
};

/**
 * Apply the card transform to a context. Call between a `save()`/`restore()`
 * pair and *before* the card's clip, so the rounded-rect clip and the corner
 * radius scale with the card exactly as they do in the preview.
 *
 * Translate-then-scale, in that order -- see the module docblock.
 */
export function applyCardTransform(
  ctx: CardTransformContext,
  transform: CardTransform,
): void {
  if (isIdentityCardTransform(transform)) return;
  ctx.translate(transform.translateX, transform.translateY);
  ctx.scale(transform.scale, transform.scale);
}

/**
 * Run `draw` with the card transform applied. Restores the context even if
 * `draw` throws, so one bad frame cannot corrupt every frame after it.
 */
export function withCardTransform(
  ctx: CardTransformContext,
  transform: CardTransform,
  draw: () => void,
): void {
  if (isIdentityCardTransform(transform)) {
    draw();
    return;
  }

  ctx.save();
  applyCardTransform(ctx, transform);
  try {
    draw();
  } finally {
    ctx.restore();
  }
}
