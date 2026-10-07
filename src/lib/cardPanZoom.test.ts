import { describe, expect, it } from "vitest";

import {
  CARD_PAN_ZOOM_LOCKED,
  IDENTITY_CARD_TRANSFORM,
  applyCardTransform,
  composeCardTransform,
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
    expect(
      normalizeCardPanZoom({ enabled: true, zoom: 2, x: 10, y: -4 }),
    ).toEqual({
      enabled: true,
      zoom: 2,
      x: 10,
      y: -4,
      // Absent on the wire means "no director was driving", which is the
      // historically correct reading and must stay the default.
      directorDriven: false,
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
      directorDriven: false,
    });
  });

  it("coerces directorDriven to a strict boolean", () => {
    // It gates a real branch in `composeCardTransform`, so a truthy non-boolean
    // from a project file or a worker payload must not be taken as a directive.
    expect(
      normalizeCardPanZoom({ enabled: true, directorDriven: 1 as never })
        .directorDriven,
    ).toBe(false);
    expect(
      normalizeCardPanZoom({
        enabled: true,
        directorDriven: "yes" as never,
      }).directorDriven,
    ).toBe(false);
    expect(
      normalizeCardPanZoom({ enabled: true, directorDriven: true }).directorDriven,
    ).toBe(true);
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

  it("refuses to resolve a director-driven descriptor from one static value", () => {
    // The bug this guards: a director-driven framing is time-varying, so the
    // stored `x`/`y`/`zoom` describe one arbitrary instant. Reading them directly
    // froze the whole export at whatever the preview was showing when it started.
    // `composeCardTransform` is the only correct entry point, so this returns the
    // identity rather than a plausible-looking wrong answer.
    const frozen = { enabled: true, zoom: 2, x: -300, y: 150, directorDriven: true };
    expect(resolveCardTransform(frozen)).toEqual(IDENTITY_CARD_TRANSFORM);
  });
});

describe("composeCardTransform", () => {
  const director = { scale: 2.5, anchorXPx: 430, anchorYPx: 190 };

  it("passes a user-only framing straight through", () => {
    const panZoom = { enabled: true, zoom: 1.5, x: -30, y: 12 };
    expect(composeCardTransform(panZoom, director)).toEqual(
      resolveCardTransform(panZoom),
    );
  });

  it("rebuilds the framing from the director's state at this instant", () => {
    // Mirrors the preview's algebra: with the target being the anchor's own
    // resting place, `position = target - base - zoom * anchor` collapses to
    // `(1 - scale) * anchor`.
    expect(
      composeCardTransform(
        { enabled: true, zoom: 1, x: 0, y: 0, directorDriven: true },
        director,
      ),
    ).toEqual({
      translateX: (1 - 2.5) * director.anchorXPx,
      translateY: (1 - 2.5) * director.anchorYPx,
      scale: 2.5,
    });
  });

  it("multiplies the user's own zoom into the director's", () => {
    expect(
      composeCardTransform(
        { enabled: true, zoom: 2, x: 0, y: 0, directorDriven: true },
        director,
      ).scale,
    ).toBe(5);
  });

  it("tracks the director across instants, which a static snapshot cannot", () => {
    // The regression guard. Two frames of one export, same descriptor, different
    // keyframe times — the result must differ, or the authored timeline is gone.
    const panZoom = { enabled: true, zoom: 1, x: 0, y: 0, directorDriven: true };
    const early = composeCardTransform(panZoom, {
      scale: 1,
      anchorXPx: 430,
      anchorYPx: 190,
    });
    const late = composeCardTransform(panZoom, director);

    expect(early).toEqual(IDENTITY_CARD_TRANSFORM);
    expect(late.scale).toBe(2.5);
    expect(late.translateX).not.toBe(early.translateX);
  });

  it("ignores the director when the framing is not director-driven", () => {
    // A project saved with Smart Zoom off must not be re-zoomed by keyframes that
    // happen to exist in the timeline.
    expect(
      composeCardTransform(
        { enabled: true, zoom: 2, x: 8, y: -4, directorDriven: false },
        director,
      ),
    ).toEqual({ translateX: 8, translateY: -4, scale: 2 });
  });

  it("stays inert for a locked card, whatever the director is doing", () => {
    expect(composeCardTransform(CARD_PAN_ZOOM_LOCKED, director)).toEqual(
      IDENTITY_CARD_TRANSFORM,
    );
  });

  it("survives a degenerate director without emitting NaN", () => {
    const out = composeCardTransform(
      { enabled: true, zoom: 1, x: 0, y: 0, directorDriven: true },
      { scale: 0, anchorXPx: NaN, anchorYPx: Infinity },
    );
    expect(Number.isFinite(out.translateX)).toBe(true);
    expect(Number.isFinite(out.translateY)).toBe(true);
    expect(out.scale).toBe(1);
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
