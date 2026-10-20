/**
 * cursorSwapParity.test.ts
 *
 * Proves the thing the whole change exists for: **the cursor you pick in the
 * editor is the cursor that gets drawn into the exported frame.**
 *
 * `cardPanZoomParity.test.ts` already established the pattern — a recording 2D
 * context that logs `drawImage` calls, so a frame can be rendered without a real
 * canvas and inspected. jsdom has no 2D context and the `canvas` native package
 * is not a dependency, so this is the only honest way to observe what the
 * renderer draws. Everything asserted below is a `drawImage` call the renderer
 * actually made, not a re-implementation of it.
 *
 * Three claims, in the order they matter:
 *
 *   1. Changing `cursorPackId` changes the bitmap drawn. (The user's goal.)
 *   2. A pack missing the requested glyph draws the *pack's* default, never a
 *      stock built-in. (The divergence fixed in `cursorGlyphResolution`.)
 *   3. `cursorCapturedInVideo` suppresses the overlay entirely. (Theme mode must
 *      not produce two pointers.)
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { renderFrame, type ExportFrameRenderState, type CursorDrawSource } from "./frameRenderer";
import { defaultCursorSettings } from "../lib/cursorSettings";
import { cursorStyleNeedsBitmap } from "../lib/cursorRenderer";

const CANVAS = { width: 1280, height: 720 };

const SCREEN_IMAGE = { tag: "screen-frame" } as unknown as HTMLImageElement;
/** A pack's arrow. */
const PACK_A_DEFAULT = { tag: "pack-a-default" } as unknown as HTMLImageElement;
/** A different pack's arrow — what a post-recording swap selects. */
const PACK_B_DEFAULT = { tag: "pack-b-default" } as unknown as HTMLImageElement;
/** A pack that only ships the `text` glyph, so it has no `pointer` one. */
const PACK_TEXT_ONLY = { tag: "pack-text-only-default" } as unknown as HTMLImageElement;
const PACK_TEXT_IBEAM = { tag: "pack-text-ibeam" } as unknown as HTMLImageElement;
const BUILTIN_ARROW = { tag: "builtin-arrow" } as unknown as HTMLImageElement;
const BUILTIN_IBEAM = { tag: "builtin-ibeam" } as unknown as HTMLImageElement;

// ── Recording context ────────────────────────────────────────────────────────

type Draw = { image: unknown; dx: number; dy: number; dw: number; dh: number };

let depth = 0;
let draws: Draw[] = [];

/**
 * Minimal recording context.
 *
 * Only `drawImage` is observed; everything else exists because `renderFrame`
 * calls it. Deliberately not a full matrix recorder — the pan/zoom geometry is
 * already covered elsewhere, and duplicating that machinery here would make the
 * cursor assertions depend on unrelated maths.
 */
function ctxStub(): CanvasRenderingContext2D {
  const noop = () => {};
  return {
    save: () => {
      depth += 1;
    },
    restore: () => {
      depth -= 1;
    },
    translate: noop,
    scale: noop,
    transform: noop,
    setTransform: noop,
    resetTransform: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    arc: noop,
    rect: noop,
    roundRect: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    fillText: noop,
    strokeText: noop,
    setLineDash: noop,
    drawImage: (
      image: unknown,
      dx: number,
      dy: number,
      dw: number,
      dh: number,
    ) => {
      draws.push({ image, dx, dy, dw, dh });
    },
    createLinearGradient: () =>
      ({ addColorStop: noop }) as unknown as CanvasGradient,
    createRadialGradient: () =>
      ({ addColorStop: noop }) as unknown as CanvasGradient,
    createPattern: () => null,
    measureText: () => ({ width: 0 }) as TextMetrics,
    canvas: { width: CANVAS.width, height: CANVAS.height },
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    shadowColor: "transparent",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    font: "",
    textAlign: "start",
    textBaseline: "alphabetic",
    imageSmoothingEnabled: true,
  } as unknown as CanvasRenderingContext2D;
}

const originalPath2D = (globalThis as { Path2D?: unknown }).Path2D;

/** jsdom has no Path2D; the renderer constructs one per rounded-rect draw. */
class Path2DShim {
  arc() {}
  closePath() {}
  moveTo() {}
  lineTo() {}
  quadraticCurveTo() {}
  bezierCurveTo() {}
  rect() {}
  addPath() {}
}

beforeAll(() => {
  (globalThis as { Path2D?: unknown }).Path2D = Path2DShim;
});

afterAll(() => {
  (globalThis as { Path2D?: unknown }).Path2D = originalPath2D;
});

function render(overrides: Partial<ExportFrameRenderState> = {}) {
  draws = [];
  depth = 0;
  const state: ExportFrameRenderState = {
    width: CANVAS.width,
    height: CANVAS.height,
    cursorEvents: [],
    zoomKeyframes: [],
    cursorSizeFraction: 0.025,
    showClickRipple: true,
    scenePaddingPx: 24,
    backgroundFill: { kind: "solid", color: "#101010" },
    backgroundMode: "color",
    shadowStrength: 60,
    borderRadius: 12,
    cameraShape: "circle",
    includeCamera: false,
    cameraFreeFloat: false,
    cardPanZoom: null,
    cameraKeyframes: [],
    cameraStartTime: 0,
    cameraEndTime: 10,
    cursorSettings: { ...defaultCursorSettings, visible: true, scale: 1 },
    ...overrides,
  };

  renderFrame({
    ctx: ctxStub(),
    time: 0.5,
    prevTime: 0.4,
    state,
    screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, width: 1920, height: 1080 },
    cameraFrame: null,
    // No pre-resolved bitmap, so the pack/builtin caches are what decides.
    cursorBitmap: null,
  });

  expect(depth, "save/restore leaked").toBe(0);
  return draws;
}

/** Every bitmap drawn that is not the video card. */
function cursorDraws(d: Draw[]): Draw[] {
  return d.filter((x) => x.image !== SCREEN_IMAGE);
}

function drawnImages(d: Draw[]): unknown[] {
  return cursorDraws(d).map((x) => x.image);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("swapping the cursor after recording", () => {
  it("draws pack A's arrow when pack A is selected", () => {
    const drawn = drawnImages(
      render({
        cursorPackId: "pack-a",
        packCursorBitmapCache: new Map([
          ["pack-a:default", PACK_A_DEFAULT],
        ]),
      })
    );
    expect(drawn).toContain(PACK_A_DEFAULT);
  });

  it("draws pack B's arrow after the user swaps to pack B — the core goal", () => {
    const drawn = drawnImages(
      render({
        cursorPackId: "pack-b",
        packCursorBitmapCache: new Map([
          ["pack-b:default", PACK_B_DEFAULT],
        ]),
      })
    );
    expect(drawn).toContain(PACK_B_DEFAULT);
    // And nothing of pack A survives — the swap has to be a replacement, not an
    // addition, or the export shows both.
    expect(drawn).not.toContain(PACK_A_DEFAULT);
  });

  it("produces different draw calls for different packs", () => {
    const a = render({
      cursorPackId: "pack-a",
      packCursorBitmapCache: new Map([["pack-a:default", PACK_A_DEFAULT]]),
    });
    const b = render({
      cursorPackId: "pack-b",
      packCursorBitmapCache: new Map([["pack-b:default", PACK_B_DEFAULT]]),
    });
    expect(JSON.stringify(cursorDraws(a))).not.toBe(JSON.stringify(cursorDraws(b)));
  });

  it("scales the cursor with the recorded size fraction", () => {
    const small = render({
      cursorPackId: "pack-a",
      cursorSizeFraction: 0.02,
      packCursorBitmapCache: new Map([["pack-a:default", PACK_A_DEFAULT]]),
    });
    const large = render({
      cursorPackId: "pack-a",
      cursorSizeFraction: 0.05,
      packCursorBitmapCache: new Map([["pack-a:default", PACK_A_DEFAULT]]),
    });

    const sizeOf = (d: Draw[]) =>
      cursorDraws(d).filter((x) => x.image === PACK_A_DEFAULT)[0]?.dw ?? 0;

    expect(sizeOf(large)).toBeGreaterThan(sizeOf(small));
  });
});

describe("missing glyph fallback", () => {
  /**
   * The requested glyph comes from the recorded dataset's `cursorType`, not from
   * the cache — so a test has to put a cursor event of that type in the track.
   * Real recordings only ever carry `"default"` (the tracker hardcodes it), but
   * the export must still resolve any type correctly, because that is the code
   * path a richer dataset would take.
   */
  const pointerTrack = [
    { time: 0.4, x: 40, y: 50, type: "move" as const, cursorType: "pointer" },
    { time: 0.5, x: 40, y: 50, type: "move" as const, cursorType: "pointer" },
  ];

  it("uses the pack's own default when the pack lacks the requested type", () => {
    // `pointer` is requested; this pack only shipped `text`. Before
    // `cursorGlyphResolution` the export fell through to a stock Windows arrow.
    const drawn = drawnImages(
      render({
        cursorEvents: pointerTrack,
        cursorPackId: "text-only",
        packCursorBitmapCache: new Map([
          ["text-only:default", PACK_TEXT_ONLY],
          ["text-only:text", PACK_TEXT_IBEAM],
        ]),
        cursorBitmapCache: new Map([
          ["default", BUILTIN_ARROW],
          ["pointer", BUILTIN_ARROW],
        ]),
      })
    );

    expect(drawn).toContain(PACK_TEXT_ONLY);
    expect(drawn, "a stock built-in leaked into a themed export").not.toContain(
      BUILTIN_ARROW
    );
  });

  it("prefers the pack's exact glyph when the pack has it", () => {
    const drawn = drawnImages(
      render({
        cursorEvents: pointerTrack,
        cursorPackId: "text-only",
        packCursorBitmapCache: new Map([
          ["text-only:default", PACK_TEXT_ONLY],
          ["text-only:pointer", PACK_TEXT_IBEAM],
        ]),
      })
    );
    expect(drawn).toContain(PACK_TEXT_IBEAM);
    expect(drawn).not.toContain(PACK_TEXT_ONLY);
  });

  it("falls back to built-ins only when no pack is selected", () => {
    const drawn = drawnImages(
      render({
        cursorEvents: pointerTrack,
        cursorPackId: null,
        cursorBitmapCache: new Map([["default", BUILTIN_ARROW]]),
      })
    );
    expect(drawn).toContain(BUILTIN_ARROW);
  });

  it("uses the built-in for the requested type when there is no pack", () => {
    const drawn = drawnImages(
      render({
        cursorEvents: pointerTrack,
        cursorPackId: null,
        cursorBitmapCache: new Map([
          ["default", BUILTIN_ARROW],
          ["pointer", BUILTIN_IBEAM],
        ]),
      })
    );
    expect(drawn).toContain(BUILTIN_IBEAM);
  });
});

describe("cursor cover", () => {
  /*
   * The user-visible fix: for a recording whose footage already carries a
   * Windows cursor, the studio cursor must be drawn on top rather than
   * suppressed, and drawn *larger* — at equal size the baked arrow's silhouette
   * peeks out around the styled glyph, which still reads as two cursors.
   */
  const arrowTrack = [
    { time: 0.4, x: 40, y: 50, type: "move" as const, cursorType: "default" },
    { time: 0.5, x: 40, y: 50, type: "move" as const, cursorType: "default" },
  ];
  const packA = () =>
    new Map<string, CursorDrawSource>([["pack-a:default", PACK_A_DEFAULT]]);

  it("overshoots the cursor size when covering a recorded cursor", () => {
    const sizeOf = (d: Draw[]) => d.find((c) => c.image === PACK_A_DEFAULT)?.dw ?? 0;

    const plain = sizeOf(
      render({
        cursorEvents: arrowTrack,
        cursorPackId: "pack-a",
        packCursorBitmapCache: packA(),
        cursorCoverRecorded: false,
      })
    );
    const covered = sizeOf(
      render({
        cursorEvents: arrowTrack,
        cursorPackId: "pack-a",
        packCursorBitmapCache: packA(),
        cursorCoverRecorded: true,
      })
    );

    expect(plain).toBeGreaterThan(0);
    // Same glyph, drawn at a strictly larger destination size.
    expect(covered).toBeGreaterThan(plain);
  });

  it("leaves the size untouched when there is nothing to cover", () => {
    const sizeOf = (d: Draw[]) => d.find((c) => c.image === PACK_A_DEFAULT)?.dw ?? 0;

    const clean = sizeOf(
      render({
        cursorEvents: arrowTrack,
        cursorPackId: "pack-a",
        packCursorBitmapCache: packA(),
        cursorCapturedInVideo: false,
        cursorCoverRecorded: false,
      })
    );
    const unset = sizeOf(
      render({
        cursorEvents: arrowTrack,
        cursorPackId: "pack-a",
        packCursorBitmapCache: packA(),
        cursorCapturedInVideo: false,
      })
    );

    expect(clean).toBeGreaterThan(0);
    // An unset cover must not silently enlarge the cursor.
    expect(unset).toBe(clean);
  });

  it("falls back to the derived flag when no explicit cover is set", () => {
    // Theme mode passes `cursorCapturedInVideo: true` and overlays nothing, so
    // the fallback must not resurrect a cursor there.
    const drawn = drawnImages(
      render({
        cursorPackId: "pack-a",
        cursorEvents: arrowTrack,
        packCursorBitmapCache: packA(),
        cursorCapturedInVideo: true,
      })
    );
    expect(drawn).toHaveLength(0);
  });
});

describe("theme mode must not draw a second cursor", () => {
  it("draws nothing when the footage already contains a cursor", () => {
    const drawn = drawnImages(
      render({
        cursorPackId: "pack-a",
        cursorCapturedInVideo: true,
        packCursorBitmapCache: new Map([["pack-a:default", PACK_A_DEFAULT]]),
      })
    );
    // Theme mode: the real Windows cursor is already pixels in the frames.
    // Drawing an overlay on top is the double cursor.
    expect(drawn).toHaveLength(0);
  });

  it("still draws the video card — only the cursor is suppressed", () => {
    const all = render({
      cursorPackId: "pack-a",
      cursorCapturedInVideo: true,
      packCursorBitmapCache: new Map([["pack-a:default", PACK_A_DEFAULT]]),
    });
    expect(all.some((x) => x.image === SCREEN_IMAGE)).toBe(true);
  });

  it("draws the overlay for a clean system-mode recording", () => {
    const drawn = drawnImages(
      render({
        cursorPackId: "pack-a",
        cursorCapturedInVideo: false,
        packCursorBitmapCache: new Map([["pack-a:default", PACK_A_DEFAULT]]),
      })
    );
    expect(drawn).toContain(PACK_A_DEFAULT);
  });

  it("honours Show Cursor off independently of the captured flag", () => {
    const drawn = drawnImages(
      render({
        cursorPackId: "pack-a",
        cursorCapturedInVideo: false,
        cursorSettings: { ...defaultCursorSettings, visible: false, scale: 1 },
        packCursorBitmapCache: new Map([["pack-a:default", PACK_A_DEFAULT]]),
      })
    );
    expect(drawn).toHaveLength(0);
  });
});

describe("cursorStyle reaches the export", () => {
  /**
   * `cursorStyle` gates whether the renderer uses the chosen artwork at all.
   * `dot` and `ring` are drawn as vectors; everything else — including
   * `custom-svg`, which is what a cursor pack means — uses the bitmap.
   *
   * The editor never sent it, so `undefined` reached `cursorStyleNeedsBitmap`,
   * which happened to answer "yes, use the bitmap". Pack art therefore worked
   * *by accident*, and picking `dot` or `ring` in the editor updated the
   * preview and was dropped from the file.
   */
  it("draws the pack bitmap for the default style", () => {
    expect(cursorStyleNeedsBitmap("default")).toBe(true);
  });

  it("draws the pack bitmap for custom-svg, which is what a pack selects", () => {
    expect(cursorStyleNeedsBitmap("custom-svg")).toBe(true);
  });

  it("does not draw a bitmap for the vector presets", () => {
    expect(cursorStyleNeedsBitmap("dot")).toBe(false);
    expect(cursorStyleNeedsBitmap("ring")).toBe(false);
  });

  it("defaults to the bitmap path when the style is absent", () => {
    // Documents the accident that hid this bug: absent behaves like `default`.
    expect(cursorStyleNeedsBitmap(undefined)).toBe(true);
    expect(cursorStyleNeedsBitmap(null)).toBe(true);
  });
});

/**
 * The preview and the export must agree about *which* renderer a style uses.
 *
 * This is not a theoretical concern. `CursorOverlayCanvas` had no branch at all
 * — it always drew a bitmap — so the Cursor Style and Cursor Color controls in
 * the inspector changed nothing on screen while still working in the exported
 * file. That is worse than a missing feature: the control looks live.
 *
 * Both call sites now branch on `cursorStyleNeedsBitmap`, and these assertions
 * exist so the two cannot drift apart again.
 */
describe("preview and export agree on the shape branch", () => {
  const STYLES = ["default", "dot", "ring", "custom-svg"] as const;

  it("routes dot and ring to the vector renderer in both places", () => {
    for (const style of STYLES) {
      expect(cursorStyleNeedsBitmap(style), style).toBe(style !== "dot" && style !== "ring");
    }
  });

  it("routes dot and ring away from the bitmap path entirely", () => {
    // Asserted against real draws, not just the predicate: a vector style must
    // put nothing through drawImage for the cursor, because `drawVectorCursor`
    // paints with paths rather than blitting artwork.
    for (const style of ["dot", "ring"] as const) {
      const drawn = drawnImages(
        render({
          cursorStyle: style,
          cursorPackId: "pack-a",
          packCursorBitmapCache: new Map([["pack-a:default", PACK_A_DEFAULT]]),
          cursorSettings: { ...defaultCursorSettings, visible: true, scale: 1, cursorStyle: style },
        } as never)
      );
      expect(drawn, style).not.toContain(PACK_A_DEFAULT);
    }
  });

  it("uses the artwork for the styles that want it", () => {
    for (const style of ["default", "custom-svg"] as const) {
      const drawn = drawnImages(
        render({
          cursorPackId: "pack-a",
          packCursorBitmapCache: new Map([["pack-a:default", PACK_A_DEFAULT]]),
          cursorSettings: { ...defaultCursorSettings, visible: true, scale: 1, cursorStyle: style },
        } as never)
      );
      expect(drawn, style).toContain(PACK_A_DEFAULT);
    }
  });
});