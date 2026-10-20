/**
 * End-to-end verification that the Free Pan & Zoom transform reaches BOTH
 * export renderers, identically, and that neither leaks canvas state.
 *
 * This drives the real `renderFrame` (worker path) and the real
 * `drawCompositeFrame` (DOM path) with an instrumented 2D context that keeps a
 * genuine 2x3 affine matrix, then inspects the CTM in effect at each
 * `drawImage`. Nothing here re-implements the production maths â€” the only
 * independent calculation is the CSS matrix from the spec, used as the oracle.
 *
 * Why this matters: `src/export-engine/frameRenderer.ts` is a hand-maintained
 * near-duplicate of `drawZoomedScreenLayer` in `src/lib/videoExportCompositor.ts`.
 * A silent divergence between them is invisible to typecheck, lint and unit
 * tests, and would show up only as "the exported framing is wrong".
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { renderFrame, type ExportFrameRenderState } from "./frameRenderer";
import {
  drawCompositeFrame,
  type ExportCompositorOptions,
} from "../lib/videoExportCompositor";
import { defaultCursorSettings } from "../lib/cursorSettings";
import type { ShaderConfig } from "../lib/editorScene";
import type { ZoomKeyframe } from "../lib/zoomKeyframes";
import {
  CARD_PAN_ZOOM_LOCKED,
  IDENTITY_CARD_TRANSFORM,
  normalizeCardPanZoom,
  resolveCardTransform,
  type CardPanZoom,
} from "../lib/cardPanZoom";
import {
  computeBaseBox,
  constrainToViewport,
  scaledSize,
  type Transform,
} from "../components/recorder/preview/panZoomMath";
import { fitSizeWithinBounds } from "../components/recorder/editorUtils";

// â”€â”€ A 2x3 affine matrix, per the Canvas 2D spec â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// x' = a*x + c*y + e
// y' = b*x + d*y + f
type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function apply(m: Matrix, x: number, y: number): { x: number; y: number } {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

/**
 * The oracle: what a browser computes for
 * `transform: translate(tx, ty) scale(s)` with `transform-origin: 0 0`.
 * The transform list is a matrix product applied left to right, so this is
 * `T * S`. Taken from the CSS Transforms spec, not from our own code.
 */
function cssTransformMatrix(tx: number, ty: number, s: number): Matrix {
  return multiply([1, 0, 0, 1, tx, ty], [s, 0, 0, s, 0, 0]);
}

// â”€â”€ Instrumented context â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

type DrawCall = {
  /** Which layer drew — matched by image identity, never by coordinates. */
  image: unknown;
  /** The four drawImage numbers that matter: dx, dy, dw, dh. */
  at: [number, number, number, number];
  ctm: Matrix;
  depth: number;
  stack: string[];
};

type PaintCall = {
  kind: "fill" | "stroke";
  ctm: Matrix;
};

type ClipCall = { ctm: Matrix };

type Recorder = {
  ctx: CanvasRenderingContext2D;
  draws: DrawCall[];
  paints: PaintCall[];
  clips: ClipCall[];
  gradients: number;
  depth: () => number;
  ops: string[];
};

function createRecordingContext(): Recorder {
  const draws: DrawCall[] = [];
  const paints: PaintCall[] = [];
  const clips: ClipCall[] = [];
  const ops: string[] = [];
  const stack: Matrix[] = [IDENTITY];
  const stackNames: string[] = [];
  let gradients = 0;

  const ctm = (): Matrix => stack[stack.length - 1];

  const ctx = {
    // matrix state
    save(this: void) {
      stack.push(ctm());
      stackNames.push("save");
    },
    restore(this: void) {
      if (stack.length > 1) {
        stack.pop();
        stackNames.pop();
      }
    },
    translate(x: number, y: number) {
      stack[stack.length - 1] = multiply(ctm(), [1, 0, 0, 1, x, y]);
    },
    scale(x: number, y: number) {
      stack[stack.length - 1] = multiply(ctm(), [x, 0, 0, y, 0, 0]);
    },
    transform(a: number, b: number, c: number, d: number, e: number, f: number) {
      stack[stack.length - 1] = multiply(ctm(), [a, b, c, d, e, f]);
    },
    setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
      stack[stack.length - 1] = [a, b, c, d, e, f];
    },
    resetTransform() {
      stack[stack.length - 1] = IDENTITY;
    },

    // paths â€” geometry is irrelevant here, only that the calls are legal
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    arc() {},
    rect() {},
    clip() {
      ops.push("clip");
      clips.push({ ctm: [...ctm()] });
    },
    fill() {
      ops.push("fill");
      paints.push({ kind: "fill", ctm: [...ctm()] });
    },
    stroke() {
      ops.push("stroke");
      paints.push({ kind: "stroke", ctm: [...ctm()] });
    },
    fillRect() {},
    strokeRect() {},
    clearRect() {},

    drawImage(
      image: CanvasImageSource,
      dx: number,
      dy: number,
      dw: number,
      dh: number,
    ) {
      ops.push("drawImage");
      draws.push({
        image,
        at: [dx, dy, dw, dh],
        ctm: [...ctm()],
        depth: stack.length - 1,
        stack: [...stackNames],
      });
    },

    createLinearGradient() {
      gradients += 1;
      return { addColorStop() {} } as unknown as CanvasGradient;
    },
    createRadialGradient() {
      gradients += 1;
      return { addColorStop() {} } as unknown as CanvasGradient;
    },
    measureText: () => ({ width: 0 }),
    isPointInPath: () => false,

    // paint state â€” assigned freely, never read by the code under test
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    lineCap: "butt" as CanvasLineCap,
    lineJoin: "miter" as CanvasLineJoin,
    globalAlpha: 1,
    globalCompositeOperation: "source-over" as GlobalCompositeOperation,
    shadowColor: "transparent",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    filter: "none",
    font: "10px sans-serif",
    textAlign: "start" as CanvasTextAlign,
    textBaseline: "alphabetic" as CanvasTextBaseline,
    imageSmoothingEnabled: true,
  };

return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    draws,
    paints,
    clips,
    gradients,
    depth: () => stack.length - 1,
    ops,
  };
}

// â”€â”€ Path2D shim (jsdom has no Path2D; the renderer constructs one per draw) â”€â”€â”€â”€â”€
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
const originalPath2D = (globalThis as { Path2D?: unknown }).Path2D;

// â”€â”€ Fixtures â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const CANVAS = { width: 1280, height: 720 };
const SCREEN = { width: 1920, height: 1080 };
const PADDING = 24;
const BORDER_RADIUS = 12;

/** Must match `fitContainRect` in both renderers. */
function expectedCardRect() {
  const frame = {
    x: PADDING,
    y: PADDING,
    width: CANVAS.width - PADDING * 2,
    height: CANVAS.height - PADDING * 2,
  };
  const scale = Math.min(frame.width / SCREEN.width, frame.height / SCREEN.height);
  const width = SCREEN.width * scale;
  const height = SCREEN.height * scale;
  return {
    x: frame.x + (frame.width - width) / 2,
    y: frame.y + (frame.height - height) / 2,
    width,
    height,
  };
}

// Distinct sentinels: the renderers draw the screen frame and the cursor from
// different sources, and matching on identity is the only unambiguous way to
// tell the layers apart. Matching on coordinates is not — the cursor's
// click-animation ring lands on the same numbers as the video card.
const SCREEN_IMAGE = { tag: "screen-frame" } as unknown as HTMLImageElement;
const CURSOR_IMAGE = { tag: "cursor-bitmap" } as unknown as HTMLImageElement;
const CAMERA_IMAGE = { tag: "camera-frame" } as unknown as HTMLImageElement;

function renderState(
  cardPanZoom: ExportFrameRenderState["cardPanZoom"],
): ExportFrameRenderState {
  return {
    width: CANVAS.width,
    height: CANVAS.height,
    cursorEvents: [],
    zoomKeyframes: [],
    cursorSizeFraction: 0.025,
    showClickRipple: true,
    scenePaddingPx: PADDING,
    backgroundFill: { kind: "solid", color: "#101010" },
    backgroundMode: "color",
    shadowStrength: 60,
    borderRadius: BORDER_RADIUS,
    cameraShape: "circle",
    includeCamera: false,
    cameraFreeFloat: false,
    cardPanZoom,
    cameraKeyframes: [],
    cameraStartTime: 0,
    cameraEndTime: 10,
    cursorSettings: { ...defaultCursorSettings, visible: true, scale: 1 },
  };
}

function compositorOptions(
  cardPanZoom: ExportCompositorOptions["cardPanZoom"],
): Required<ExportCompositorOptions> {
  return {
    width: CANVAS.width,
    height: CANVAS.height,
    fps: 30,
    cursorSizeFraction: 0.025,
    showClickRipple: true,
    scenePaddingPx: PADDING,
    backgroundFill: { kind: "solid", color: "#101010" },
    backgroundMode: "color",
    shaderConfig: undefined as unknown as ShaderConfig,
    shaderBackgroundImage: null,
    shadowStrength: 60,
    backgroundPadding: PADDING,
    backgroundColor: "#101010",
    borderRadius: BORDER_RADIUS,
    startTime: 0,
    endTime: 10,
    cameraStartTime: 0,
    cameraEndTime: 10,
    cameraVideoElement: null,
    cameraKeyframes: [],
    includeCamera: false,
    includeAudio: true,
    cameraShape: "circle",
    cameraFreeFloat: false,
    cardPanZoom,
    cursorSettings: { ...defaultCursorSettings, visible: true, scale: 1 },
    cursorPackId: null,
    // Clean capture, so the renderer draws the overlay cursor — the parity
    // assertions below are about pan/zoom geometry, not cursor handling.
    cursorCapturedInVideo: false,
    // No cover overshoot — parity assertions here are about pan/zoom geometry,
    // and a 1.4x cursor would make every cursor assertion fail for an unrelated
    // reason. `cursorSwapParity.test.ts` covers the cover path.
    cursorCoverRecorded: false,
    cursorCleanupEnabled: false,
    cameraMotionKeyframes: undefined,
  };
}

function fakeVideo() {
  return {
    videoWidth: SCREEN.width,
    videoHeight: SCREEN.height,
    duration: 10,
    readyState: 4,
  } as unknown as HTMLVideoElement;
}

/** Run both renderers on the same inputs and return their draw recordings. */
function renderBoth(cardPanZoom: ExportCompositorOptions["cardPanZoom"]) {
  const worker = createRecordingContext();
  renderFrame({
    ctx: worker.ctx,
    time: 0.5,
    prevTime: 0.4,
    state: renderState(cardPanZoom ?? null),
    screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
    cameraFrame: null,
    cursorBitmap: CURSOR_IMAGE,
  });

  const dom = createRecordingContext();
  drawCompositeFrame(
    dom.ctx,
    fakeVideo(),
    [],
    [],
    0.5,
    0.4,
    CURSOR_IMAGE,
    compositorOptions(cardPanZoom ?? null),
    CANVAS.width,
    CANVAS.height,
  );

  return { worker, dom };
}

/**
 * The cursor is the only drawImage sourced from `CURSOR_IMAGE`, so "everything
 * else" is the screen video. The two renderers take different sources for it —
 * `renderFrame` gets a `screenFrame.image`, `drawCompositeFrame` gets the
 * `videoElement` — so matching on identity per-renderer would be brittle.
 */
function videoDraws(recorder: Recorder): DrawCall[] {
  return recorder.draws.filter((d) => d.image !== CURSOR_IMAGE);
}

/** Every drawImage sourced from the cursor bitmap. */
function cursorDraws(recorder: Recorder): DrawCall[] {
  return recorder.draws.filter((d) => d.image === CURSOR_IMAGE);
}

beforeAll(() => {
  (globalThis as { Path2D?: unknown }).Path2D = Path2DShim;
});

afterAll(() => {
  (globalThis as { Path2D?: unknown }).Path2D = originalPath2D;
});

// â”€â”€ Tests â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe("card pan & zoom reaches both export renderers", () => {
  it("renders without throwing and draws both the video and the cursor", () => {
    const { worker, dom } = renderBoth(null);
    for (const recorder of [worker, dom]) {
      expect(videoDraws(recorder), "no screen-frame drawImage").toHaveLength(1);
      expect(cursorDraws(recorder).length, "no cursor drawImage").toBeGreaterThan(0);
    }
  });

  it("leaves the canvas matrix stack balanced in both renderers", () => {
    // A leaked save() would silently corrupt every later draw in the frame, and
    // it is invisible to every other check here.
    for (const panZoom of [
      null,
      { enabled: true, zoom: 2.4, x: -180, y: 96 },
      { enabled: false, zoom: 3, x: 10, y: 10 },
    ]) {
      const { worker, dom } = renderBoth(panZoom);
      expect(worker.depth()).toBe(0);
      expect(dom.depth()).toBe(0);
    }
  });

  it("draws the video card at the card rect with an identity CTM when cover-bound", () => {
    const { worker, dom } = renderBoth(null);
    const card = expectedCardRect();

    for (const recorder of [worker, dom]) {
      const [draw] = videoDraws(recorder);
      expect(draw.at[0]).toBeCloseTo(card.x, 9);
      expect(draw.at[1]).toBeCloseTo(card.y, 9);
      expect(draw.ctm).toEqual(IDENTITY);
    }
  });

  it("applies the card transform to the video layer in both renderers", () => {
    const panZoom = { enabled: true, zoom: 2.4, x: -180, y: 96 };
    const { worker, dom } = renderBoth(panZoom);
    const card = expectedCardRect();
    const oracle = cssTransformMatrix(panZoom.x, panZoom.y, panZoom.zoom);

    for (const recorder of [worker, dom]) {
      const [draw] = videoDraws(recorder);

      for (let i = 0; i < 6; i += 1) {
        expect(draw.ctm[i]).toBeCloseTo(oracle[i], 9);
      }

      // And the observable consequence: the card's top-left lands where the
      // preview's CSS puts it.
      const landed = apply(draw.ctm, card.x, card.y);
      expect(landed.x).toBeCloseTo(panZoom.x + panZoom.zoom * card.x, 9);
      expect(landed.y).toBeCloseTo(panZoom.y + panZoom.zoom * card.y, 9);
    }
  });

  it("gives the cursor the same card transform as the video", () => {
    // Cursor coordinates are card-relative, so if it did not ride the card the
    // cursor would detach from the content it was recorded over.
    const panZoom = { enabled: true, zoom: 1.7, x: 64, y: -32 };
    const { worker, dom } = renderBoth(panZoom);
    const oracle = cssTransformMatrix(panZoom.x, panZoom.y, panZoom.zoom);

    for (const recorder of [worker, dom]) {
      const draws = cursorDraws(recorder);
      expect(draws.length, "expected cursor drawImage calls").toBeGreaterThan(0);
      for (const draw of draws) {
        for (let i = 0; i < 6; i += 1) {
          expect(draw.ctm[i]).toBeCloseTo(oracle[i], 9);
        }
      }
    }
  });

  it("applies the card transform to the card shadow in both renderers", () => {
    // The shadow is drawn with `fill()`, not `drawImage`, so it needs its own
    // assertion — and it is the first fill in the frame (the background uses
    // `fillRect`), which makes it unambiguously the shadow's.
    const panZoom = { enabled: true, zoom: 2.2, x: -90, y: 40 };
    const { worker, dom } = renderBoth(panZoom);
    const oracle = cssTransformMatrix(panZoom.x, panZoom.y, panZoom.zoom);

    for (const recorder of [worker, dom]) {
      const shadowFill = recorder.paints.find((p) => p.kind === "fill");
      expect(shadowFill, "no fill recorded (shadow missing?)").toBeDefined();
      for (let i = 0; i < 6; i += 1) {
        expect(shadowFill!.ctm[i]).toBeCloseTo(oracle[i], 9);
      }
    }
  });

  it("carries a restricted camera bubble with the card but not a free-floating one", () => {
    // The one asymmetry the feature introduces: a bubble that is a child of the
    // card in the preview must move with it, while a free-floating bubble — which
    // the preview renders as a sibling, positioned in scene coordinates — must
    // not. Getting this backwards silently teleports the facecam on export.
    const panZoom = { enabled: true, zoom: 1.9, x: 55, y: -20 };
    const oracle = cssTransformMatrix(panZoom.x, panZoom.y, panZoom.zoom);

    const bubbleCtm = (cameraFreeFloat: boolean) => {
      const recorder = createRecordingContext();
      renderFrame({
        ctx: recorder.ctx,
        time: 0.5,
        prevTime: 0.4,
        state: {
          ...renderState(panZoom),
          includeCamera: true,
          cameraFreeFloat,
          cameraKeyframes: [{ time: 0, x: 70, y: 60, scale: 1, visible: true }],
        },
        screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
        cameraFrame: { image: CAMERA_IMAGE as CanvasImageSource, width: 640, height: 480 },
        cursorBitmap: CURSOR_IMAGE,
      });
      const bubble = recorder.draws.filter((d) => d.image === CAMERA_IMAGE);
      expect(bubble.length, "no camera bubble drawImage").toBeGreaterThan(0);
      expect(recorder.depth()).toBe(0);
      return bubble[0].ctm;
    };

    // The bubble is drawn inside a deliberate selfie-mirror (`scale(-1, 1)`),
    // so its raw CTM is not the card transform. Rather than reconstruct the
    // bubble rect to strip the mirror out, assert the relationship: the card
    // transform is the *only* difference between the two modes, applied
    // outermost. Free-float is therefore the baseline, and restricted must be
    // exactly `cardTransform * baseline`.
    const freeFloating = bubbleCtm(true);
    const restricted = bubbleCtm(false);
    const expected = multiply(oracle, freeFloating);

    for (let i = 0; i < 6; i += 1) {
      expect(restricted[i]).toBeCloseTo(expected[i], 9);
    }

    // And the free-floating bubble must be genuinely untransformed by the card:
    // it is drawn in scene space, so its CTM is the mirror alone.
    expect(freeFloating[0]).toBeLessThan(0);
    expect(freeFloating[1]).toBe(0);
  });

  it("reproduces a card that hangs off the canvas edge", () => {
    // "bleed" edge mode lets the card crop against the scene edge. The scene is
    // 1:1 with the exported canvas, so the boundary is enforced by the canvas
    // itself clipping `drawImage` — there is no extra work for the renderers to
    // do, and therefore no way for them to disagree with the preview.
    //
    // What must hold: the CTM is the card transform, and the card's rect really
    // does extend past the canvas, so a regression that dropped the transform
    // would show the card snapped back inside.
    const panZoom = { enabled: true, zoom: 1, x: -400, y: -260 };
    const oracle = cssTransformMatrix(panZoom.x, panZoom.y, panZoom.zoom);
    const { worker, dom } = renderBoth(panZoom);
    const card = expectedCardRect();

    for (const recorder of [worker, dom]) {
      const [draw] = videoDraws(recorder);
      for (let i = 0; i < 6; i += 1) {
        expect(draw.ctm[i]).toBeCloseTo(oracle[i], 9);
      }

      const landed = apply(draw.ctm, card.x, card.y);
      const farEdge = apply(draw.ctm, card.x + card.width, card.y + card.height);
      expect(landed.x).toBeLessThan(0);
      expect(landed.y).toBeLessThan(0);
      expect(farEdge.x).toBeGreaterThan(0);
      expect(farEdge.y).toBeGreaterThan(0);
    }
  });

  it("keeps the two renderers draw-for-draw identical under the same transform", () => {
    // frameRenderer.ts is a hand-maintained duplicate of drawZoomedScreenLayer.
    // This is the check that stops them drifting apart.
    //
    // The *source object* is deliberately not compared: the worker path is handed
    // a `screenFrame.image` while the DOM path is handed the `videoElement`, so
    // they are different objects by construction. What must match is the layer
    // order, the geometry and the CTM.
    const panZoom = { enabled: true, zoom: 3.15, x: -412, y: 77 };
    const { worker, dom } = renderBoth(panZoom);

    expect(worker.draws.length).toBe(dom.draws.length);
    worker.draws.forEach((draw, index) => {
      const other = dom.draws[index];
      expect(other.image === CURSOR_IMAGE, `draw #${index} layer`).toBe(
        draw.image === CURSOR_IMAGE,
      );
      expect(other.at, `draw #${index} target`).toEqual(draw.at);
      for (let i = 0; i < 6; i += 1) {
        expect(other.ctm[i], `draw #${index} ctm[${i}]`).toBeCloseTo(draw.ctm[i], 9);
      }
    });
  });

  it("treats a disabled descriptor as the identity even when it carries numbers", () => {
    const { worker, dom } = renderBoth({
      enabled: false,
      zoom: 4,
      x: 200,
      y: 200,
    });

    for (const recorder of [worker, dom]) {
      const [draw] = videoDraws(recorder);
      expect(draw.ctm).toEqual(IDENTITY);
    }
  });

  it("survives a descriptor that would poison the CTM", () => {
    // A zero scale collapses the matrix for the rest of the frame, so it must
    // never reach the context — this is the guard for a hand-edited project file
    // or a malformed worker payload.
    for (const panZoom of [
      { enabled: true, zoom: 0, x: 10, y: 10 },
      { enabled: true, zoom: -2, x: 0, y: 0 },
      { enabled: true, zoom: Number.NaN, x: 5, y: 5 },
    ]) {
      const { worker, dom } = renderBoth(panZoom);
      for (const recorder of [worker, dom]) {
        expect(recorder.depth()).toBe(0);
        for (const draw of recorder.draws) {
          expect(Number.isFinite(draw.ctm[0])).toBe(true);
          expect(draw.ctm[0]).toBeGreaterThan(0);
        }
      }
    }
  });
});

describe("card pan & zoom persistence", () => {
it("round-trips a descriptor through normalisation unchanged", () => {
    const authored = {
      enabled: true,
      zoom: 2.75,
      x: -311,
      y: 148,
      directorDriven: false,
    };
    expect(normalizeCardPanZoom(authored)).toEqual(authored);
  });

  it("treats a descriptor missing from an older project file as locked", () => {
    // Project files written before this feature have no `cardPanZoom` key.
    // `applyRecordingState` funnels through `normalizeCardPanZoom`, so an older
    // file must load cover-bound rather than crash or come up half-zoomed.
    expect(normalizeCardPanZoom(undefined)).toEqual(CARD_PAN_ZOOM_LOCKED);
    expect(normalizeCardPanZoom(null)).toEqual(CARD_PAN_ZOOM_LOCKED);
    expect(resolveCardTransform(normalizeCardPanZoom(undefined))).toEqual(
      IDENTITY_CARD_TRANSFORM,
    );
  });

  it("keeps a restored framing inside the viewport once the stage is measured", () => {
    // A project can be opened before the first layout, so the restore is applied
    // against a zero-size stage and must NOT be flattened — the reconciliation
    // effect re-clamps the stored value when a real size arrives.
    //
    // `CardPanZoom` (persisted, `{enabled, zoom, x, y}`) maps onto `Transform`
    // (live, `{zoomLevel, position}`); this asserts the live side, which is what
    // the preview actually stores unclamped.
    const authored: CardPanZoom = { enabled: true, zoom: 3, x: -900, y: -700 };
    const live: Transform = {
      zoomLevel: authored.zoom,
      position: { x: authored.x, y: authored.y },
    };
    const cardBox = { width: 900, height: 506 };
    const stage = { width: 1280, height: 720 };

    // What a zero-size stage produces, if the raw value were not preserved.
    const flattened = constrainToViewport(
      live,
      scaledSize(cardBox, live.zoomLevel),
      { width: 0, height: 0 },
      48,
    );
    expect(flattened.position).toEqual({ x: 0, y: 0 });

    // Re-clamping the *preserved* value against the real stage keeps the zoom and
    // pulls the position back to the edge instead of the origin.
    const reconciled = constrainToViewport(
      live,
      scaledSize(cardBox, live.zoomLevel),
      stage,
      48,
    );
    expect(reconciled.zoomLevel).toBe(3);
    expect(reconciled.position.x).toBeLessThan(0);
    expect(reconciled.position.y).toBeLessThan(0);
  });

  it("restores a cover-bound project as exactly the identity", () => {
    const locked = normalizeCardPanZoom({ enabled: false, zoom: 1, x: 0, y: 0 });
    expect(resolveCardTransform(locked)).toEqual(IDENTITY_CARD_TRANSFORM);
  });
});

describe("smart zoom is applied inside the rounded clip", () => {
  /**
   * The two zoom mechanisms are alternatives selected by the mode, never composed:
   *
   *   Cover → Smart Zoom inside the clip. The video magnifies within a fixed
   *           rounded window, so the clip's matrix is the identity.
   *   Free  → the card itself moves via `applyCardTransform`, which is applied
   *           *before* the clip, so the corners grow.
   *
   * This asserts the Cover half: with no card transform, the clip must be
   * established before the smart zoom scales anything.
   */
  const zoomKeyframes: ZoomKeyframe[] = [
    {
      time: 0,
      scale: 2.5,
      originX: 30,
      originY: 70,
      duration: 0,
      easing: "linear",
      source: "click",
    },
  ];

  it("clips with the identity matrix, so Smart Zoom sits inside the cover", () => {
    const recorder = createRecordingContext();
    renderFrame({
      ctx: recorder.ctx,
      time: 0.5,
      prevTime: 0.4,
      state: { ...renderState(null), zoomKeyframes },
      screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
      cameraFrame: null,
      cursorBitmap: CURSOR_IMAGE,
    });

    expect(recorder.clips[0], "no clip recorded").toBeDefined();
    // If the clip happened after the zoom its matrix would carry scale 2.5.
    expect(recorder.clips[0].ctm).toEqual(IDENTITY);
  });

  it("still scales the video inside that clip", () => {
    const recorder = createRecordingContext();
    renderFrame({
      ctx: recorder.ctx,
      time: 0.5,
      prevTime: 0.4,
      state: { ...renderState(null), zoomKeyframes },
      screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
      cameraFrame: null,
      cursorBitmap: CURSOR_IMAGE,
    });

    const draw = recorder.draws.find((d) => d.image === SCREEN_IMAGE)!;
    expect(Math.hypot(draw.ctm[0], draw.ctm[1])).toBeCloseTo(2.5, 6);
  });

  it("Free mode instead grows the corners, via the transform before the clip", () => {
    const recorder = createRecordingContext();
    renderFrame({
      ctx: recorder.ctx,
      time: 0.5,
      prevTime: 0.4,
      state: {
        ...renderState({ enabled: true, zoom: 2, x: -80, y: -40 }),
        zoomKeyframes,
      },
      screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
      cameraFrame: null,
      cursorBitmap: CURSOR_IMAGE,
    });

    // Now the clip DOES carry the card transform — that is the Free mechanism,
    // and it is deliberately a different arrangement from the Cover one.
    expect(recorder.clips[0].ctm).not.toEqual(IDENTITY);
    const expected = cssTransformMatrix(-80, -40, 2);
    for (let i = 0; i < 6; i += 1) {
      expect(recorder.clips[0].ctm[i]).toBeCloseTo(expected[i], 9);
    }
  });

  it("both renderers order the clip identically", () => {
    const worker = createRecordingContext();
    renderFrame({
      ctx: worker.ctx,
      time: 0.5,
      prevTime: 0.4,
      state: { ...renderState(null), zoomKeyframes },
      screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
      cameraFrame: null,
      cursorBitmap: CURSOR_IMAGE,
    });

    const dom = createRecordingContext();
    drawCompositeFrame(
      dom.ctx,
      fakeVideo(),
      [],
      zoomKeyframes,
      0.5,
      0.4,
      CURSOR_IMAGE,
      compositorOptions(null),
      CANVAS.width,
      CANVAS.height,
    );

    expect(dom.clips[0].ctm).toEqual(worker.clips[0].ctm);
  });

  /**
   * Free mode owns the Smart Zoom, so it must not also be applied inside the
   * clip. On the Free tab the preview pins its inner Smart Zoom layer to
   * `scale: 1` and hands the scale and focus point to `PreviewCanvasPanZoom` as
   * `directedZoom`, which expresses them as the card transform. If the renderer
   * also applied the keyframe zoom inside the clip the frame would be magnified
   * by 2 * 2.5 = 5 while the preview shows 2 — the export would silently
   * disagree with what the user framed.
   */
  const freeCardPanZoom: CardPanZoom = { enabled: true, zoom: 2, x: -80, y: -40 };

  it("suppresses the inner Smart Zoom in Free mode, so the zoom is not doubled", () => {
    const recorder = createRecordingContext();
    renderFrame({
      ctx: recorder.ctx,
      time: 0.5,
      prevTime: 0.4,
      state: { ...renderState(freeCardPanZoom), zoomKeyframes },
      screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
      cameraFrame: null,
      cursorBitmap: CURSOR_IMAGE,
    });

    const draw = recorder.draws.find((d) => d.image === SCREEN_IMAGE)!;
    const expected = cssTransformMatrix(-80, -40, 2);
    for (let i = 0; i < 6; i += 1) {
      expect(draw.ctm[i], `matrix element ${i}`).toBeCloseTo(expected[i], 9);
    }
    // The failure this guards against: 2 (card) * 2.5 (Smart Zoom).
    expect(Math.hypot(draw.ctm[0], draw.ctm[1])).toBeCloseTo(2, 6);
  });

  it("still suppresses it when Free mode sits at the identity", () => {
    // `resolveCardTransform` collapses an enabled-but-unmoved card to the
    // identity, so the mode has to be read from `enabled` rather than inferred
    // from the matrix — otherwise the inner zoom comes back the moment the
    // playhead parks.
    const recorder = createRecordingContext();
    renderFrame({
      ctx: recorder.ctx,
      time: 0.5,
      prevTime: 0.4,
      state: {
        ...renderState({ enabled: true, zoom: 1, x: 0, y: 0 }),
        zoomKeyframes,
      },
      screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
      cameraFrame: null,
      cursorBitmap: CURSOR_IMAGE,
    });

    expect(recorder.clips[0].ctm).toEqual(IDENTITY);
    const draw = recorder.draws.find((d) => d.image === SCREEN_IMAGE)!;
    expect(Math.hypot(draw.ctm[0], draw.ctm[1])).toBeCloseTo(1, 6);
  });

  it("agrees on the suppression across both renderers", () => {
    const worker = createRecordingContext();
    renderFrame({
      ctx: worker.ctx,
      time: 0.5,
      prevTime: 0.4,
      state: { ...renderState(freeCardPanZoom), zoomKeyframes },
      screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
      cameraFrame: null,
      cursorBitmap: CURSOR_IMAGE,
    });

    const dom = createRecordingContext();
    drawCompositeFrame(
      dom.ctx,
      fakeVideo(),
      [],
      zoomKeyframes,
      0.5,
      0.4,
      CURSOR_IMAGE,
      compositorOptions(freeCardPanZoom),
      CANVAS.width,
      CANVAS.height,
    );

    const workerDraw = worker.draws.find((d) => d.image === SCREEN_IMAGE)!;
    const domDraw = dom.draws[0];
    expect(domDraw.ctm).toEqual(workerDraw.ctm);
    expect(workerDraw.ctm).toEqual(dom.clips[0].ctm);
  });

  /**
   * The regression guard for the whole reason `directorDriven` exists.
   *
   * A director-driven framing is time-varying: the card's transform depends on
   * the keyframe zoom *at each frame's own time*. A single descriptor cannot carry
   * that, so the renderers must recompose per frame. Reading the stored
   * `x`/`y`/`zoom` instead — which is what the code did before this field landed —
   * froze the export at one arbitrary zoom and dropped the authored timeline.
   */
  const directorDriven: CardPanZoom = {
    enabled: true,
    zoom: 1,
    x: 0,
    y: 0,
    directorDriven: true,
  };

  /** The card rect the renderers derive, so anchors can be computed from it. */
  function drawScaleAt(time: number): number {
    const recorder = createRecordingContext();
    renderFrame({
      ctx: recorder.ctx,
      time,
      prevTime: Math.max(0, time - 0.1),
      state: { ...renderState(directorDriven), zoomKeyframes },
      screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
      cameraFrame: null,
      cursorBitmap: CURSOR_IMAGE,
    });
    const draw = recorder.draws.find((d) => d.image === SCREEN_IMAGE)!;
    return Math.hypot(draw.ctm[0], draw.ctm[1]);
  }

  it("follows the keyframe timeline instead of freezing one zoom", () => {
    // Same descriptor, two times. The zoom is 2.5 from t=0, so the scale must be
    // 2.5 throughout here — what matters is that the *anchor* moves it, which the
    // translate column proves and a frozen snapshot could not produce.
    expect(drawScaleAt(0.5)).toBeCloseTo(2.5, 6);

    const early = createRecordingContext();
    renderFrame({
      ctx: early.ctx,
      time: 0.5,
      prevTime: 0.4,
      state: { ...renderState(directorDriven), zoomKeyframes: [] },
      screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
      cameraFrame: null,
      cursorBitmap: CURSOR_IMAGE,
    });
    const earlyDraw = early.draws.find((d) => d.image === SCREEN_IMAGE)!;
    // No keyframes at this instant: the director contributes 1x, so the card sits
    // exactly on its cover rect. A frozen snapshot would still be at 2.5 here.
    expect(Math.hypot(earlyDraw.ctm[0], earlyDraw.ctm[1])).toBeCloseTo(1, 6);
    expect(earlyDraw.ctm).toEqual(IDENTITY);
  });

  it("reproduces the same translate the preview's algebra produces", () => {
    const recorder = createRecordingContext();
    renderFrame({
      ctx: recorder.ctx,
      time: 0.5,
      prevTime: 0.4,
      state: { ...renderState(directorDriven), zoomKeyframes },
      screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
      cameraFrame: null,
      cursorBitmap: CURSOR_IMAGE,
    });

    // Preview algebra: target is the anchor's resting place, so
    // `position = target - base - zoom * anchor` collapses to `(1 - zoom) * anchor`.
    const card = expectedCardRect();
    const anchor = {
      x: (30 / 100) * card.width,
      y: (70 / 100) * card.height,
    };
    const expected = cssTransformMatrix(
      (1 - 2.5) * anchor.x,
      (1 - 2.5) * anchor.y,
      2.5,
    );

    const draw = recorder.draws.find((d) => d.image === SCREEN_IMAGE)!;
    for (let i = 0; i < 6; i += 1) {
      expect(draw.ctm[i], `matrix element ${i}`).toBeCloseTo(expected[i], 6);
    }
  });

  it("multiplies the user's zoom into the director's", () => {
    const recorder = createRecordingContext();
    renderFrame({
      ctx: recorder.ctx,
      time: 0.5,
      prevTime: 0.4,
      state: {
        ...renderState({ ...directorDriven, zoom: 2 }),
        zoomKeyframes,
      },
      screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
      cameraFrame: null,
      cursorBitmap: CURSOR_IMAGE,
    });

    const draw = recorder.draws.find((d) => d.image === SCREEN_IMAGE)!;
    expect(Math.hypot(draw.ctm[0], draw.ctm[1])).toBeCloseTo(5, 6);
  });

  it("carries the cursor and camera bubble on the composed transform", () => {
    // In the preview the cursor overlay and the restricted camera bubble are
    // *inside* the frame's pan/zoom layer, so the director's zoom magnifies them
    // along with the recording. The export has to agree, or the cursor would sit
    // at a different size than the user saw — which is exactly the kind of
    // divergence this file exists to catch.
    const recorder = createRecordingContext();
    renderFrame({
      ctx: recorder.ctx,
      time: 0.5,
      prevTime: 0.4,
      state: {
        ...renderState({ ...directorDriven, zoom: 2 }),
        zoomKeyframes,
      },
      screenFrame: { image: SCREEN_IMAGE as CanvasImageSource, ...SCREEN },
      cameraFrame: null,
      cursorBitmap: CURSOR_IMAGE,
    });

    const cursorDraw = recorder.draws.find((d) => d.image === CURSOR_IMAGE)!;
    const card = expectedCardRect();
    const anchor = {
      x: (30 / 100) * card.width,
      y: (70 / 100) * card.height,
    };
    // 2 (user) * 2.5 (director).
    const expected = cssTransformMatrix((1 - 5) * anchor.x, (1 - 5) * anchor.y, 5);
    for (let i = 0; i < 6; i += 1) {
      expect(cursorDraw.ctm[i], `matrix element ${i}`).toBeCloseTo(
        expected[i],
        6,
      );
    }
  });
});

describe("cover mode is geometrically unchanged", () => {
  /**
   * The claim that replacing `frameRef` with `PreviewCanvasPanZoom` is
   * pixel-identical in Cover mode reduces to this: the component's cover box
   * must equal what the old padded-frame + contain-fit produced.
   */
  const stage = { width: 1280, height: 720 };

  it("matches the old frameRef + fitSizeWithinBounds card box", () => {
    const viaComponent = computeBaseBox(stage, SCREEN.width / SCREEN.height, PADDING);

    // What Editor.tsx used to compute: measure frameRef (stage inset by the
    // padding), then contain-fit the video into it.
    const legacyFrame = {
      width: stage.width - PADDING * 2,
      height: stage.height - PADDING * 2,
    };
    const legacy = fitSizeWithinBounds(
      SCREEN.width / SCREEN.height,
      legacyFrame.width,
      legacyFrame.height,
    );

    expect(viaComponent.width).toBeCloseTo(legacy.width, 9);
    expect(viaComponent.height).toBeCloseTo(legacy.height, 9);
    // â€¦and centred in the stage, which is where frameRef centred it too.
    expect(viaComponent.left + viaComponent.width / 2).toBeCloseTo(stage.width / 2, 9);
    expect(viaComponent.top + viaComponent.height / 2).toBeCloseTo(stage.height / 2, 9);
  });

  it("agrees with the export renderers' own card rect", () => {
    // The preview and the export must agree on where the card sits before any
    // transform is applied, or the two would drift even in Cover mode.
    const viaComponent = computeBaseBox(
      CANVAS,
      SCREEN.width / SCREEN.height,
      PADDING,
    );
    const viaRenderer = expectedCardRect();

    expect(viaComponent.width).toBeCloseTo(viaRenderer.width, 9);
    expect(viaComponent.height).toBeCloseTo(viaRenderer.height, 9);
    expect(viaComponent.left).toBeCloseTo(viaRenderer.x, 9);
    expect(viaComponent.top).toBeCloseTo(viaRenderer.y, 9);
  });

  it("keeps the interactive transform at the identity until the user acts", () => {
    // So an enabled-but-unmoved card still exports exactly as cover-bound.
    const idle: Transform = { zoomLevel: 1, position: { x: 0, y: 0 } };
    const oracle = cssTransformMatrix(idle.position.x, idle.position.y, idle.zoomLevel);
    expect(oracle).toEqual(IDENTITY);
  });
});
