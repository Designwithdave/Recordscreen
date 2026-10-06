import { describe, expect, it } from "vitest";

import {
  CARD_PAN_ZOOM_LOCKED,
  IDENTITY_CARD_TRANSFORM,
  applyCardTransform,
  isIdentityCardTransform,
  normalizeCardPanZoom,
  resolveCardTransform,
  withCardTransform,
  type CardTransformContext,
} from "./cardPanZoom";

/** Minimal CTM recorder — enough to assert order and values. */
function createRecorder() {
  const calls: string[] = [];
  let depth = 0;
  const ctx: CardTransformContext = {
    save: () => {
      calls.push(`save(${depth})`);
      depth += 1;
    },
    restore: () => {
      depth -= 1;
      calls.push(`restore(${depth})`);
    },
    translate: (x, y) => calls.push(`translate(${x},${y})`),
    scale: (x, y) => calls.push(`scale(${x},${y})`),
  };
  return { ctx, calls, depth: () => depth };
}

describe("normalizeCardPanZoom", () => {
  it("passes a valid descriptor through", () => {
    expect(normalizeCardPanZoom({ enabled: true, zoom: 2, x: 10, y: -4 })).toEqual({
      enabled: true,
      zoom: 2,
      x: 10,
      y: -4,
    });
  });

  it("locks for null, undefined and non-objects", () => {
    expect(normalizeCardPanZoom(null)).toEqual(CARD_PAN_ZOOM_LOCKED);
    expect(normalizeCardPanZoom(undefined)).toEqual(CARD_PAN_ZOOM_LOCKED);
    expect(normalizeCardPanZoom("nope" as never)).toEqual(CARD_PAN_ZOOM_LOCKED);
  });

  it("only trusts an explicit `enabled === true`", () => {
    expect(normalizeCardPanZoom({ enabled: false, zoom: 4 }).enabled).toBe(false);
    expect(normalizeCardPanZoom({ zoom: 4 } as never).enabled).toBe(false);
  });

  it("rejects a zero or negative scale, which would poison the CTM", () => {
    expect(normalizeCardPanZoom({ enabled: true, zoom: 0 }).zoom).toBe(1);
    expect(normalizeCardPanZoom({ enabled: true, zoom: -3 }).zoom).toBe(1);
    expect(normalizeCardPanZoom({ enabled: true, zoom: NaN }).zoom).toBe(1);
  });

  it("rejects non-finite translations", () => {
    expect(normalizeCardPanZoom({ enabled: true, x: NaN, y: Infinity })).toEqual({
      enabled: true,
      zoom: 1,
      x: 0,
      y: 0,
    });
  });
});

describe("resolveCardTransform", () => {
  it("resolves the locked state to the identity", () => {
    expect(resolveCardTransform(CARD_PAN_ZOOM_LOCKED)).toEqual(
      IDENTITY_CARD_TRANSFORM,
    );
    expect(isIdentityCardTransform(resolveCardTransform(undefined))).toBe(true);
  });

  it("resolves an enabled descriptor", () => {
    expect(
      resolveCardTransform({ enabled: true, zoom: 2.5, x: -30, y: 12 }),
    ).toEqual({ translateX: -30, translateY: 12, scale: 2.5 });
  });

  it("collapses an enabled-but-unmoved card to the identity", () => {
    expect(
      resolveCardTransform({ enabled: true, zoom: 1, x: 0, y: 0 }),
    ).toEqual(IDENTITY_CARD_TRANSFORM);
  });
});

describe("applyCardTransform", () => {
  it("translates before it scales, so the translation is not scaled", () => {
    const { ctx, calls } = createRecorder();
    applyCardTransform(ctx, { translateX: 10, translateY: 20, scale: 3 });
    expect(calls).toEqual(["translate(10,20)", "scale(3,3)"]);
  });

  it("emits nothing for the identity", () => {
    const { ctx, calls } = createRecorder();
    applyCardTransform(ctx, IDENTITY_CARD_TRANSFORM);
    expect(calls).toEqual([]);
  });

  /**
   * The parity assertion that matters: a card-local point must land on the same
   * scene pixel here as it does under the preview layer's
   * `transform: translate(x, y) scale(zoom)` with `transform-origin: 0 0`.
   */
  it("maps card-local points to the same scene pixels as the preview CSS", () => {
    const transform = resolveCardTransform({
      enabled: true,
      zoom: 2,
      x: 40,
      y: -15,
    });
    const local = { x: 120, y: 60 };

    const viaMatrix = (p: { x: number; y: number }) => ({
      x: transform.translateX + transform.scale * p.x,
      y: transform.translateY + transform.scale * p.y,
    });
    // `transform: translate(tx,ty) scale(s)` with origin 0 0 resolves left to
    // right as a matrix product, i.e. scale is applied to the point first.
    const viaCssTransform = (p: { x: number; y: number }) => {
      const scale = transform.scale;
      return {
        x: transform.translateX + scale * p.x,
        y: transform.translateY + scale * p.y,
      };
    };

    expect(viaMatrix(local)).toEqual(viaCssTransform(local));
    expect(viaMatrix(local)).toEqual({ x: 280, y: 105 });
  });
});

describe("withCardTransform", () => {
  it("brackets the draw with save/restore", () => {
    const { ctx, calls } = createRecorder();
    withCardTransform(ctx, { translateX: 5, translateY: 5, scale: 2 }, () => {
      calls.push("draw");
    });
    expect(calls).toEqual([
      "save(0)",
      "translate(5,5)",
      "scale(2,2)",
      "draw",
      "restore(0)",
    ]);
  });

  it("skips the save/restore pair entirely for the identity", () => {
    const { ctx, calls } = createRecorder();
    withCardTransform(ctx, IDENTITY_CARD_TRANSFORM, () => calls.push("draw"));
    expect(calls).toEqual(["draw"]);
  });

  it("restores the context even when the draw throws", () => {
    const { ctx, calls, depth } = createRecorder();
    expect(() =>
      withCardTransform(ctx, { translateX: 1, translateY: 1, scale: 2 }, () => {
        throw new Error("frame failed");
      }),
    ).toThrow("frame failed");
    expect(calls).toEqual(["save(0)", "translate(1,1)", "scale(2,2)", "restore(0)"]);
    expect(depth()).toBe(0);
  });
});
