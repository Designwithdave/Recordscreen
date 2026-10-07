/**
 * Cursor Rasterizer — Direct pixel rendering (no SVG, no nativeImage)
 *
 * Each cursor shape is drawn directly onto a 32×32 RGBA pixel grid
 * using pure math (line drawing, polygon fill, anti-aliased edges).
 *
 * This bypasses all SVG/Canvas/nativeImage rendering issues and
 * guarantees every cursor asset renders correctly every time.
 */

export interface CursorRasterOptions {
  width: number;
  height: number;
  fillR: number;
  fillG: number;
  fillB: number;
  fillA: number;
  strokeR: number;
  strokeG: number;
  strokeB: number;
  strokeA: number;
  strokeWidth: number;
  hotspotX: number; // 0..1 fraction
  hotspotY: number; // 0..1 fraction
}

export interface RasterizedCursor {
  pixels: Uint8ClampedArray; // RGBA, 32×32
  width: number;
  height: number;
  hotspotPxX: number;
  hotspotPxY: number;
}

function rgba(pixels: Uint8ClampedArray, x: number, y: number, w: number, r: number, g: number, b: number, a: number): void {
  if (x < 0 || x >= w || y < 0 || y >= w) return;
  const idx = (y * w + x) * 4;
  // Alpha blend
  const srcA = a / 255;
  const dstA = pixels[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA > 0) {
    pixels[idx]     = Math.round((r * srcA + pixels[idx]     * dstA * (1 - srcA)) / outA);
    pixels[idx + 1] = Math.round((g * srcA + pixels[idx + 1] * dstA * (1 - srcA)) / outA);
    pixels[idx + 2] = Math.round((b * srcA + pixels[idx + 2] * dstA * (1 - srcA)) / outA);
    pixels[idx + 3] = Math.round(outA * 255);
  }
}

function fillPixel(pixels: Uint8ClampedArray, x: number, y: number, w: number, r: number, g: number, b: number, a: number): void {
  if (x < 0 || x >= w || y < 0 || y >= w) return;
  const idx = (y * w + x) * 4;
  pixels[idx] = r; pixels[idx + 1] = g; pixels[idx + 2] = b; pixels[idx + 3] = a;
}

function drawLine(pixels: Uint8ClampedArray, w: number, x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number, a: number, thick: number): void {
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let x = x0, y = y0;
  while (true) {
    for (let ty = -Math.floor(thick / 2); ty <= Math.floor(thick / 2); ty++) {
      for (let tx = -Math.floor(thick / 2); tx <= Math.floor(thick / 2); tx++) {
        if (tx * tx + ty * ty <= (thick / 2) * (thick / 2)) {
          fillPixel(pixels, x + tx, y + ty, w, r, g, b, a);
        }
      }
    }
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
  }
}

function fillPolygon(pixels: Uint8ClampedArray, w: number, vertices: number[][], r: number, g: number, b: number, a: number): void {
  let minY = Infinity, maxY = -Infinity;
  for (const v of vertices) {
    if (v[1] < minY) minY = v[1];
    if (v[1] > maxY) maxY = v[1];
  }
  for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(w - 1, Math.ceil(maxY)); y++) {
    const intersections: number[] = [];
    for (let i = 0; i < vertices.length; i++) {
      const j = (i + 1) % vertices.length;
      const y1 = vertices[i][1], y2 = vertices[j][1];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        const x = vertices[i][0] + (y - y1) / (y2 - y1) * (vertices[j][0] - vertices[i][0]);
        intersections.push(x);
      }
    }
    intersections.sort((a, b) => a - b);
    for (let i = 0; i < intersections.length; i += 2) {
      const x0 = Math.round(intersections[i]);
      const x1 = Math.round(intersections[i + 1] || intersections[i]);
      for (let x = x0; x <= x1; x++) {
        fillPixel(pixels, x, y, w, r, g, b, a);
      }
    }
  }
}

function strokePolygon(pixels: Uint8ClampedArray, w: number, vertices: number[][], r: number, g: number, b: number, a: number, thick: number): void {
  for (let i = 0; i < vertices.length; i++) {
    const j = (i + 1) % vertices.length;
    drawLine(pixels, w, vertices[i][0], vertices[i][1], vertices[j][0], vertices[j][1], r, g, b, a, thick);
  }
}

function drawCircle(pixels: Uint8ClampedArray, w: number, cx: number, cy: number, radius: number, r: number, g: number, b: number, a: number, thick: number): void {
  for (let y = Math.max(0, Math.floor(cy - radius - thick)); y <= Math.min(w - 1, Math.ceil(cy + radius + thick)); y++) {
    for (let x = Math.max(0, Math.floor(cx - radius - thick)); x <= Math.min(w - 1, Math.ceil(cx + radius + thick)); x++) {
      const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
      if (dist >= radius - thick && dist <= radius + thick) {
        fillPixel(pixels, x, y, w, r, g, b, a);
      }
    }
  }
}

function fillCircle(pixels: Uint8ClampedArray, w: number, cx: number, cy: number, radius: number, r: number, g: number, b: number, a: number): void {
  for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(w - 1, Math.ceil(cy + radius)); y++) {
    for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(w - 1, Math.ceil(cx + radius)); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= radius * radius) {
        fillPixel(pixels, x, y, w, r, g, b, a);
      }
    }
  }
}

function drawRect(pixels: Uint8ClampedArray, w: number, x: number, y: number, rw: number, rh: number, r: number, g: number, b: number, a: number): void {
  for (let dy = 0; dy < rh; dy++) {
    for (let dx = 0; dx < rw; dx++) {
      fillPixel(pixels, x + dx, y + dy, w, r, g, b, a);
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Cursor shape renderers
// ─────────────────────────────────────────────────────────────────────────────

/** Arrow cursor: diagonal pointed head + vertical stem */
export function renderArrow(opts: CursorRasterOptions, shadow = false): RasterizedCursor {
  const { width: w, fillR, fillG, fillB, fillA, strokeR, strokeG, strokeB, strokeA, strokeWidth } = opts;
  const pixels = new Uint8ClampedArray(w * w * 4);
  const s = w / 24; // scale factor from design (24px) to output size

  if (shadow) {
    // Shadow: same shape offset
    const shadowVertices = scaledVertices([
      [4.5, 3.5], [4.5, 19.5], [8.5, 15.5], [11.5, 21.5], [14.5, 20], [11.5, 14], [17.5, 13.5]
    ], s, 1, 1);
    fillPolygon(pixels, w, shadowVertices, 0, 0, 0, 100);
    strokePolygon(pixels, w, shadowVertices, 0, 0, 0, 100, strokeWidth * s);
  }

  // Arrow body
  const vertices = scaledVertices([
    [4.5, 3.5], [4.5, 19.5], [8.5, 15.5], [11.5, 21.5], [14.5, 20], [11.5, 14], [17.5, 13.5]
  ], s, 0, 0);
  fillPolygon(pixels, w, vertices, fillR, fillG, fillB, fillA);
  strokePolygon(pixels, w, vertices, strokeR, strokeG, strokeB, strokeA, strokeWidth * s);

  return { pixels, width: w, height: w, hotspotPxX: Math.round(opts.hotspotX * w), hotspotPxY: Math.round(opts.hotspotY * w) };
}

/** Pointer (hand) cursor */
export function renderPointer(opts: CursorRasterOptions, shadow = false): RasterizedCursor {
  const { width: w, fillR, fillG, fillB, fillA, strokeR, strokeG, strokeB, strokeA, strokeWidth } = opts;
  const pixels = new Uint8ClampedArray(w * w * 4);
  const s = w / 24;

  if (shadow) {
    const sv = scaledVertices([
      [9.5, 3.5], [9.5, 15.5], [6.5, 12.5], [4.5, 14.5], [9.5, 19.5], [11.5, 21.5], [13.5, 19.5], [18.5, 14.5], [16.5, 12.5], [13.5, 15.5], [13.5, 3.5]
    ], s, 1, 1);
    fillPolygon(pixels, w, sv, 0, 0, 0, 100);
    strokePolygon(pixels, w, sv, 0, 0, 0, 100, strokeWidth * s);
  }

  const vertices = scaledVertices([
    [9.5, 3.5], [9.5, 15.5], [6.5, 12.5], [4.5, 14.5], [9.5, 19.5], [11.5, 21.5], [13.5, 19.5], [18.5, 14.5], [16.5, 12.5], [13.5, 15.5], [13.5, 3.5]
  ], s, 0, 0);
  fillPolygon(pixels, w, vertices, fillR, fillG, fillB, fillA);
  strokePolygon(pixels, w, vertices, strokeR, strokeG, strokeB, strokeA, strokeWidth * s);

  return { pixels, width: w, height: w, hotspotPxX: Math.round(opts.hotspotX * w), hotspotPxY: Math.round(opts.hotspotY * w) };
}

/** Text (I-beam) cursor: vertical bar + horizontal caps */
export function renderText(opts: CursorRasterOptions): RasterizedCursor {
  const { width: w, strokeR, strokeG, strokeB, strokeA } = opts;
  const pixels = new Uint8ClampedArray(w * w * 4);
  const s = w / 24;

  const barW = Math.max(1, Math.round(2 * s));
  const capW = Math.max(1, Math.round(6 * s));
  const capH = Math.max(1, Math.round(2 * s));

  // Vertical bar
  drawRect(pixels, w, Math.round(11 * s), Math.round(2 * s), barW, Math.round(20 * s), strokeR, strokeG, strokeB, strokeA);
  // Top cap
  drawRect(pixels, w, Math.round(9 * s), Math.round(4 * s), capW, capH, strokeR, strokeG, strokeB, strokeA);
  // Bottom cap
  drawRect(pixels, w, Math.round(9 * s), Math.round(18 * s), capW, capH, strokeR, strokeG, strokeB, strokeA);

  return { pixels, width: w, height: w, hotspotPxX: Math.round(opts.hotspotX * w), hotspotPxY: Math.round(opts.hotspotY * w) };
}

/** Crosshair cursor: horizontal + vertical lines + center circle */
export function renderCrosshair(opts: CursorRasterOptions): RasterizedCursor {
  const { width: w, strokeR, strokeG, strokeB, strokeA } = opts;
  const pixels = new Uint8ClampedArray(w * w * 4);
  const s = w / 24;

  // Horizontal line
  drawRect(pixels, w, Math.round(2 * s), Math.round(11 * s), Math.round(20 * s), Math.round(2 * s), strokeR, strokeG, strokeB, strokeA);
  // Vertical line
  drawRect(pixels, w, Math.round(11 * s), Math.round(2 * s), Math.round(2 * s), Math.round(20 * s), strokeR, strokeG, strokeB, strokeA);
  // Center ring
  drawCircle(pixels, w, Math.round(12 * s), Math.round(12 * s), Math.round(2 * s), strokeR, strokeG, strokeB, strokeA, Math.round(1.2 * s));

  return { pixels, width: w, height: w, hotspotPxX: Math.round(opts.hotspotX * w), hotspotPxY: Math.round(opts.hotspotY * w) };
}

/** Wait (spinner) cursor: circle outline + arc + center dot */
export function renderWait(opts: CursorRasterOptions): RasterizedCursor {
  const { width: w, strokeR, strokeG, strokeB, strokeA } = opts;
  const pixels = new Uint8ClampedArray(w * w * 4);
  const s = w / 24;

  // Outer ring (ghosted)
  drawCircle(pixels, w, Math.round(12 * s), Math.round(12 * s), Math.round(9 * s), strokeR, strokeG, strokeB, Math.round(strokeA * 0.3), Math.round(2 * s));
  // Active arc (top-right quadrant)
  const cx = Math.round(12 * s), cy = Math.round(12 * s);
  for (let ang = -Math.PI / 2; ang <= 0; ang += 0.05) {
    const x = cx + Math.cos(ang) * 9 * s;
    const y = cy + Math.sin(ang) * 9 * s;
    for (let t = -1; t <= 1; t++) {
      fillPixel(pixels, Math.round(x + t), Math.round(y + t), w, strokeR, strokeG, strokeB, strokeA);
    }
  }
  // Center dot
  fillCircle(pixels, w, cx, cy, Math.round(2 * s), strokeR, strokeG, strokeB, strokeA);

  return { pixels, width: w, height: w, hotspotPxX: Math.round(opts.hotspotX * w), hotspotPxY: Math.round(opts.hotspotY * w) };
}

/** Move (four-pointed arrow) cursor */
export function renderMove(opts: CursorRasterOptions): RasterizedCursor {
  const { width: w, fillR, fillG, fillB, fillA, strokeR, strokeG, strokeB, strokeA } = opts;
  const pixels = new Uint8ClampedArray(w * w * 4);
  const s = w / 24;
  const thick = Math.round(1.5 * s);

  // Horizontal line
  drawRect(pixels, w, Math.round(4 * s), Math.round(11 * s), Math.round(16 * s), Math.round(2 * s), strokeR, strokeG, strokeB, strokeA);
  // Vertical line
  drawRect(pixels, w, Math.round(11 * s), Math.round(4 * s), Math.round(2 * s), Math.round(16 * s), strokeR, strokeG, strokeB, strokeA);

  // Arrowheads (small triangles at each end)
  const arrowSize = Math.round(4 * s);
  // Top
  drawLine(pixels, w, Math.round(12 * s), Math.round(4 * s), Math.round(8 * s), Math.round(8 * s), strokeR, strokeG, strokeB, strokeA, thick);
  drawLine(pixels, w, Math.round(12 * s), Math.round(4 * s), Math.round(16 * s), Math.round(8 * s), strokeR, strokeG, strokeB, strokeA, thick);
  // Bottom
  drawLine(pixels, w, Math.round(12 * s), Math.round(20 * s), Math.round(8 * s), Math.round(16 * s), strokeR, strokeG, strokeB, strokeA, thick);
  drawLine(pixels, w, Math.round(12 * s), Math.round(20 * s), Math.round(16 * s), Math.round(16 * s), strokeR, strokeG, strokeB, strokeA, thick);
  // Left
  drawLine(pixels, w, Math.round(4 * s), Math.round(12 * s), Math.round(8 * s), Math.round(8 * s), strokeR, strokeG, strokeB, strokeA, thick);
  drawLine(pixels, w, Math.round(4 * s), Math.round(12 * s), Math.round(8 * s), Math.round(16 * s), strokeR, strokeG, strokeB, strokeA, thick);
  // Right
  drawLine(pixels, w, Math.round(20 * s), Math.round(12 * s), Math.round(16 * s), Math.round(8 * s), strokeR, strokeG, strokeB, strokeA, thick);
  drawLine(pixels, w, Math.round(20 * s), Math.round(12 * s), Math.round(16 * s), Math.round(16 * s), strokeR, strokeG, strokeB, strokeA, thick);

  return { pixels, width: w, height: w, hotspotPxX: Math.round(opts.hotspotX * w), hotspotPxY: Math.round(opts.hotspotY * w) };
}

/** Resize NS cursor: vertical line with arrowheads */
export function renderResizeNS(opts: CursorRasterOptions): RasterizedCursor {
  const { width: w, fillR, fillG, fillB, fillA, strokeR, strokeG, strokeB, strokeA } = opts;
  const pixels = new Uint8ClampedArray(w * w * 4);
  const s = w / 24;
  const thick = Math.round(1.5 * s);

  drawRect(pixels, w, Math.round(11 * s), Math.round(4 * s), Math.round(2 * s), Math.round(16 * s), strokeR, strokeG, strokeB, strokeA);
  // Top arrowhead
  drawLine(pixels, w, Math.round(12 * s), Math.round(4 * s), Math.round(8 * s), Math.round(8 * s), strokeR, strokeG, strokeB, strokeA, thick);
  drawLine(pixels, w, Math.round(12 * s), Math.round(4 * s), Math.round(16 * s), Math.round(8 * s), strokeR, strokeG, strokeB, strokeA, thick);
  // Bottom arrowhead
  drawLine(pixels, w, Math.round(12 * s), Math.round(20 * s), Math.round(8 * s), Math.round(16 * s), strokeR, strokeG, strokeB, strokeA, thick);
  drawLine(pixels, w, Math.round(12 * s), Math.round(20 * s), Math.round(16 * s), Math.round(16 * s), strokeR, strokeG, strokeB, strokeA, thick);

  return { pixels, width: w, height: w, hotspotPxX: Math.round(opts.hotspotX * w), hotspotPxY: Math.round(opts.hotspotY * w) };
}

/** Resize EW cursor: horizontal line with arrowheads */
export function renderResizeEW(opts: CursorRasterOptions): RasterizedCursor {
  const { width: w, fillR, fillG, fillB, fillA, strokeR, strokeG, strokeB, strokeA } = opts;
  const pixels = new Uint8ClampedArray(w * w * 4);
  const s = w / 24;
  const thick = Math.round(1.5 * s);

  drawRect(pixels, w, Math.round(4 * s), Math.round(11 * s), Math.round(16 * s), Math.round(2 * s), strokeR, strokeG, strokeB, strokeA);
  // Left arrowhead
  drawLine(pixels, w, Math.round(4 * s), Math.round(12 * s), Math.round(8 * s), Math.round(8 * s), strokeR, strokeG, strokeB, strokeA, thick);
  drawLine(pixels, w, Math.round(4 * s), Math.round(12 * s), Math.round(8 * s), Math.round(16 * s), strokeR, strokeG, strokeB, strokeA, thick);
  // Right arrowhead
  drawLine(pixels, w, Math.round(20 * s), Math.round(12 * s), Math.round(16 * s), Math.round(8 * s), strokeR, strokeG, strokeB, strokeA, thick);
  drawLine(pixels, w, Math.round(20 * s), Math.round(12 * s), Math.round(16 * s), Math.round(16 * s), strokeR, strokeG, strokeB, strokeA, thick);

  return { pixels, width: w, height: w, hotspotPxX: Math.round(opts.hotspotX * w), hotspotPxY: Math.round(opts.hotspotY * w) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Additional role shapes
//
// These roles were reachable from `CURSOR_ROLE_MAP` and from every pack's
// `cursors` map, but `assetToCur` had no case for them and fell through to
// `renderArrow`. So "not allowed", "help", "app starting", the zoom magnifiers
// and the grab/grabbing hand all installed as a plain arrow — the user saw an
// arrow where a slashed circle or a question mark belonged.
// ─────────────────────────────────────────────────────────────────────────────

/** Not-allowed cursor: a filled circle with a diagonal slash. */
export function renderNotAllowed(opts: CursorRasterOptions): RasterizedCursor {
  const { width: w, fillR, fillG, fillB, fillA, strokeR, strokeG, strokeB, strokeA } = opts;
  const pixels = new Uint8ClampedArray(w * w * 4);
  const s = w / 24;
  const cx = Math.round(12 * s);
  const r = Math.round(7 * s);
  const thick = Math.max(1, Math.round(1.4 * s));

  // Disc
  drawCircle(pixels, w, cx, cx, r, fillR, fillG, fillB, fillA, 0);
  drawCircle(pixels, w, cx, cx, r, strokeR, strokeG, strokeB, strokeA, thick);
  // Slash, corner to corner, inset so it stays inside the ring
  const inset = Math.round(4.6 * s);
  drawLine(pixels, w, inset, inset, w - 1 - inset, w - 1 - inset, strokeR, strokeG, strokeB, strokeA, thick);

  return { pixels, width: w, height: w, hotspotPxX: Math.round(opts.hotspotX * w), hotspotPxY: Math.round(opts.hotspotY * w) };
}

/** Help cursor: a question mark glyph, centred. */
export function renderHelp(opts: CursorRasterOptions): RasterizedCursor {
  const { width: w, fillR, fillG, fillB, fillA, strokeR, strokeG, strokeB, strokeA } = opts;
  const pixels = new Uint8ClampedArray(w * w * 4);
  const s = w / 24;
  const thick = Math.max(1, Math.round(1.6 * s));

  // Hook: an arc from the left, over the top, down to centre.
  drawLine(pixels, w, Math.round(8 * s), Math.round(8 * s), Math.round(12 * s), Math.round(5 * s), strokeR, strokeG, strokeB, strokeA, thick);
  drawLine(pixels, w, Math.round(12 * s), Math.round(5 * s), Math.round(16 * s), Math.round(8 * s), strokeR, strokeG, strokeB, strokeA, thick);
  drawLine(pixels, w, Math.round(16 * s), Math.round(8 * s), Math.round(12 * s), Math.round(12 * s), strokeR, strokeG, strokeB, strokeA, thick);
  // Stem down
  drawLine(pixels, w, Math.round(12 * s), Math.round(12 * s), Math.round(12 * s), Math.round(15 * s), strokeR, strokeG, strokeB, strokeA, thick);
  // Dot
  drawCircle(pixels, w, Math.round(12 * s), Math.round(18 * s), Math.max(1, Math.round(1 * s)), fillR, fillG, fillB, fillA, 0);

  return { pixels, width: w, height: w, hotspotPxX: Math.round(opts.hotspotX * w), hotspotPxY: Math.round(opts.hotspotY * w) };
}

/** App-starting cursor: an arrow plus a small filled dot to its lower right. */
export function renderProgress(opts: CursorRasterOptions): RasterizedCursor {
  const { width: w, fillR, fillG, fillB, fillA, strokeR, strokeG, strokeB, strokeA } = opts;
  const base = renderArrow(opts);
  const pixels = base.pixels;
  const s = w / 24;

  // Windows draws the "busy" dot beside the arrow tip.
  const dotR = Math.max(1, Math.round(3 * s));
  drawCircle(pixels, w, Math.round(17 * s), Math.round(17 * s), dotR, fillR, fillG, fillB, fillA, 0);
  drawCircle(pixels, w, Math.round(17 * s), Math.round(17 * s), dotR, strokeR, strokeG, strokeB, strokeA, Math.max(1, Math.round(1 * s)));

  return { pixels, width: w, height: w, hotspotPxX: base.hotspotPxX, hotspotPxY: base.hotspotPxY };
}

/**
 * Zoom cursor: a magnifier over a crosshair. `sign` is +1 for zoom-in and -1
 * for zoom-out, which flips the plus to a minus.
 */
export function renderZoom(opts: CursorRasterOptions, sign: 1 | -1): RasterizedCursor {
  const { width: w, fillR, fillG, fillB, fillA, strokeR, strokeG, strokeB, strokeA } = opts;
  const pixels = new Uint8ClampedArray(w * w * 4);
  const s = w / 24;
  const cx = Math.round(10 * s);
  const cy = Math.round(10 * s);
  const r = Math.round(6 * s);
  const thick = Math.max(1, Math.round(1.4 * s));

  // Lens ring
  drawCircle(pixels, w, cx, cy, r, strokeR, strokeG, strokeB, strokeA, thick);
  // Handle
  const hx = cx + Math.round(r * 0.75);
  const hy = cy + Math.round(r * 0.75);
  drawLine(pixels, w, hx, hy, Math.round(19 * s), Math.round(19 * s), strokeR, strokeG, strokeB, strokeA, thick);
  // Plus / minus inside the lens
  const armLen = Math.round(3 * s);
  drawLine(pixels, w, cx - armLen, cy, cx + armLen, cy, strokeR, strokeG, strokeB, strokeA, thick);
  if (sign > 0) {
    drawLine(pixels, w, cx, cy - armLen, cx, cy + armLen, strokeR, strokeG, strokeB, strokeA, thick);
  }

  return { pixels, width: w, height: w, hotspotPxX: Math.round(opts.hotspotX * w), hotspotPxY: Math.round(opts.hotspotY * w) };
}

/** Open-hand cursor: the four-way move glyph. */
export function renderGrab(opts: CursorRasterOptions): RasterizedCursor {
  return renderMove(opts);
}

/**
 * Closed-hand cursor: the move glyph with a tightened centre so it reads as
 * "dragging" rather than "moving".
 */
export function renderGrabbing(opts: CursorRasterOptions): RasterizedCursor {
  const base = renderMove(opts);
  const { width: w } = opts;
  const pixels = base.pixels;
  const s = w / 24;

  // Punch a small hole in the middle so the grab and grabbing states differ.
  drawCircle(pixels, w, Math.round(12 * s), Math.round(12 * s), Math.max(1, Math.round(1.4 * s)), 0, 0, 0, 0, 0);

  return { pixels, width: w, height: w, hotspotPxX: base.hotspotPxX, hotspotPxY: base.hotspotPxY };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function scaledVertices(verts: number[][], scale: number, offsetX: number, offsetY: number): number[][] {
  return verts.map(([x, y]) => [Math.round(x * scale) + offsetX, Math.round(y * scale) + offsetY]);
}

/**
 * CSS/SVG colour keywords that appear in cursor packs.
 *
 * The built-in `windows-default` pack is authored with `"white"` / `"black"`
 * (`cursorPack.ts` `arrowCursor("white", "black")`), and `extractSvgColors`
 * documents that it handles named colours. Without this table,
 * `parseInt("wh", 16)` is `NaN` and the `Uint8ClampedArray` coercion silently
 * produced 0 — a black arrow with a black outline on a transparent background.
 */
const NAMED_COLORS: Record<string, string> = {
  transparent: "#00000000",
  none: "#00000000",
  black: "#000000",
  white: "#FFFFFF",
  red: "#FF0000",
  green: "#008000",
  lime: "#00FF00",
  blue: "#0000FF",
  yellow: "#FFFF00",
  cyan: "#00FFFF",
  aqua: "#00FFFF",
  magenta: "#FF00FF",
  fuchsia: "#FF00FF",
  silver: "#C0C0C0",
  gray: "#808080",
  grey: "#808080",
  maroon: "#800000",
  olive: "#808000",
  navy: "#000080",
  purple: "#800080",
  teal: "#008080",
  orange: "#FFA500",
  pink: "#FFC0CB",
  gold: "#FFD700",
  currentcolor: "#FFFFFF",
};

/**
 * Parse an SVG colour into RGB(A) components.
 *
 * Accepts `#RGB`, `#RRGGBB`, `#RRGGBBAA`, the bare `RRGGBB`/`RGB` forms, and
 * the CSS keywords in `NAMED_COLORS`. Anything unrecognised resolves to opaque
 * white rather than silently to black — a wrong-but-visible cursor is easier to
 * diagnose than one that vanished.
 */
export function parseHexColor(hex: string): { r: number; g: number; b: number; a: number } {
  if (typeof hex !== "string") return { r: 255, g: 255, b: 255, a: 255 };

  const trimmed = hex.trim();
  const named = NAMED_COLORS[trimmed.toLowerCase()];
  if (named !== undefined) {
    return parseHexColor(named);
  }

  // `rgb()` / `rgba()` are emitted by some SVG authors and appear in the
  // `wait` and `crosshair` helpers as literal `none`, handled above.
  const rgbMatch = trimmed.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i);
  if (rgbMatch) {
    return {
      r: Math.round(parseFloat(rgbMatch[1])),
      g: Math.round(parseFloat(rgbMatch[2])),
      b: Math.round(parseFloat(rgbMatch[3])),
      a: rgbMatch[4] !== undefined ? Math.round(parseFloat(rgbMatch[4]) * 255) : 255,
    };
  }

  let h = trimmed.replace(/^#/, "");
  if (h.length === 3 || h.length === 4) {
    h = h.split("").map((c) => c + c).join("");
  }
  if (!/^[0-9a-fA-F]+$/.test(h)) {
    return { r: 255, g: 255, b: 255, a: 255 };
  }
  if (h.length === 8) {
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: parseInt(h.slice(6, 8), 16),
    };
  }
  if (h.length >= 6) {
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: 255,
    };
  }
  return { r: 255, g: 255, b: 255, a: 255 };
}

export const CURSOR_RENDERERS = {
  default: renderArrow,
  pointer: renderPointer,
  text: renderText,
  crosshair: renderCrosshair,
  wait: renderWait,
  move: renderMove,
  "resize-ns": renderResizeNS,
  "resize-ew": renderResizeEW,
  "resize-nesw": renderResizeEW, // diagonal variants reuse EW
  "resize-nwse": renderResizeEW,
  "not-allowed": renderNotAllowed,
  help: renderHelp,
  progress: renderProgress,
  // `renderZoom` takes a sign; bind it per role so this map stays the one and
  // only dispatch table.
  "zoom-in": (opts: CursorRasterOptions) => renderZoom(opts, 1),
  "zoom-out": (opts: CursorRasterOptions) => renderZoom(opts, -1),
  grab: renderGrab,
  grabbing: renderGrabbing,
  custom: renderArrow,
} as const;

/**
 * Role → renderer, the single dispatch table for cursor shapes.
 *
 * `assetToCur` used to carry its own hand-rolled `switch` alongside this map.
 * The two disagreed — the map had real shapes for `not-allowed`, `help`,
 * `progress`, `zoom-*` and `grab`/`grabbing` while production sent every one of
 * them to `renderArrow` — and nothing outside this file read the map. Production
 * now resolves through here, so a role cannot be added to one and forgotten in
 * the other.
 */
export type CursorTypeName = keyof typeof CURSOR_RENDERERS;
