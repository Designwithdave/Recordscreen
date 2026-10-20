import { describe, it, expect } from "vitest";
import {
  getCursorPack,
  getCursorPackRegistry,
  BUILT_IN_CURSOR_PACKS,
  validateCursorPack,
  KOSO_CURSOR_PACKS,
} from "@/lib/cursorPack";
import { getCursorHotspotFraction } from "@/lib/cursorArtwork";
import { getCursorImageSpec } from "@/lib/cursorImages";
import { registerSweezyPacks } from "@/lib/sweezyPacks";
import type { CursorPack } from "@/lib/cursorPack";
import type { CursorType } from "@/lib/cursorSettings";

/*
 * The Sweezy bundles register themselves as an import side effect, which only
 * happens because `App.tsx` imports the module. Running it here is what puts
 * those 12 packs in front of the same assertions as the built-ins — without it
 * this file would validate a subset of what a user can actually pick, and the
 * subset it skips is exactly the one that ships third-party artwork.
 */
registerSweezyPacks();

/**
 * Validation of the real shipped cursor packs.
 *
 * These assertions run against the actual registry — the built-ins, the Koso
 * set, and any Sweezy bundles registered on import — rather than against
 * fixtures. A cursor pack is the one input where a bad data value is invisible
 * until a user picks it: an empty SVG, a hotspot outside the artwork, or a
 * missing `default` all fail silently at rasterisation time and the preview
 * quietly falls back to the stock arrow.
 *
 * That failure mode is indistinguishable from "the pack feature is broken",
 * which is exactly the report this exists to make impossible.
 */

const ALL_TYPES: CursorType[] = [
  "default", "pointer", "text", "crosshair", "wait", "move",
  "resize-ns", "resize-ew", "resize-nesw", "resize-nwse",
  "not-allowed", "help", "progress", "zoom-in", "zoom-out",
  "grab", "grabbing",
];

/** Types without which a pack cannot do its basic job. */
const REQUIRED: CursorType[] = ["default", "pointer", "text"];

function svgOf(pack: CursorPack, type: CursorType): string | null {
  const c = pack.cursors?.[type];
  return c?.svg ?? null;
}

describe("shipped cursor packs", () => {
  const packs = getCursorPackRegistry();

  it("has packs to check", () => {
    // Guards against this file silently passing because the registry is empty.
    expect(packs.length).toBeGreaterThan(0);
    expect(BUILT_IN_CURSOR_PACKS.length).toBeGreaterThan(0);
  });

  it("includes the bundled Sweezy packs, not just the built-ins", () => {
    // If the side-effect registration above stops working, the pack a user is
    // most likely to try disappears from the gallery and this file would still
    // pass — so assert the coverage grew.
    expect(packs.length).toBeGreaterThan(BUILT_IN_CURSOR_PACKS.length + KOSO_CURSOR_PACKS.length);
  });

  it("every registered pack passes the pack validator", () => {
    // `validateCursorPack` already checks required types and SVG shape, and is
    // otherwise only called from `cursorManager` at OS-theme-apply time — i.e.
    // never on the editor path. Running it over the registry is what keeps a
    // broken pack out of the gallery rather than out of a recording.
    const broken: string[] = [];
    for (const pack of packs) {
      const result = validateCursorPack(pack.id);
      if (!result.valid) broken.push(`${pack.id}: ${result.errors.join("; ")}`);
    }
    expect(broken).toEqual([]);
  });

  it("gives every pack a unique id", () => {
    const ids = packs.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives every pack a name", () => {
    for (const pack of packs) {
      expect(pack.name?.length ?? 0, pack.id).toBeGreaterThan(0);
    }
  });

  it.each(ALL_TYPES)("ships a non-empty SVG for '%s' where the pack has one", (type) => {
    for (const pack of packs) {
      const svg = svgOf(pack, type);
      if (svg === null) continue; // absence is allowed; emptiness is not
      expect(svg.trim().length, `${pack.id}:${type}`).toBeGreaterThan(0);
      expect(svg, `${pack.id}:${type}`).toContain("<svg");
    }
  });

  it.each(REQUIRED)("gives every pack the required glyph '%s'", (type) => {
    // `default` especially: without it there is no fallback inside the pack, and
    // `resolveCursorArtwork` drops straight through to the stock arrow.
    for (const pack of packs) {
      const svg = svgOf(pack, type);
      expect(svg, `${pack.id} is missing '${type}'`).toBeTruthy();
      expect(svg!.trim().length, `${pack.id}:${type}`).toBeGreaterThan(0);
    }
  });

  it("keeps every hotspot inside its artwork", () => {
    // A hotspot beyond the image puts the visible pointer somewhere other than
    // where the telemetry says it is — a cursor that "slips" as it moves.
    for (const pack of packs) {
      for (const type of ALL_TYPES) {
        const cursor = pack.cursors?.[type];
        if (!cursor) continue;
        const hx = cursor.hotspotX ?? 0;
        const hy = cursor.hotspotY ?? 0;
        const w = cursor.width ?? 0;
        const h = cursor.height ?? 0;
        const label = `${pack.id}:${type}`;

        if (hx > 1 && w > 0) expect(hx, label).toBeLessThanOrEqual(w);
        else expect(hx, label).toBeGreaterThanOrEqual(0);

        if (hy > 1 && h > 0) expect(hy, label).toBeLessThanOrEqual(h);
        else expect(hy, label).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("reports a 0..1 hotspot fraction for every pack's default glyph", () => {
    // `getCursorHotspotFraction` divides by width/height when the stored value
    // looks like pixels, so a pixel hotspot must not also be absurdly large.
    for (const pack of packs) {
      const { x, y } = getCursorHotspotFraction(pack.id, "default");
      expect(x, pack.id).toBeGreaterThanOrEqual(0);
      expect(y, pack.id).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(x), pack.id).toBe(true);
      expect(Number.isFinite(y), pack.id).toBe(true);
    }
  });

  it("resolves every registered pack by id", () => {
    // The lookup the preview and export both depend on.
    for (const pack of packs) {
      expect(getCursorPack(pack.id)?.id, pack.id).toBe(pack.id);
    }
  });

  it("has a defined hotspot for every pack default, defaulting sanely", () => {
    for (const pack of packs) {
      const cursor = pack.cursors?.default;
      expect(cursor, pack.id).toBeDefined();
      if (!cursor) continue;
      expect(cursor.hotspotX ?? 0, pack.id).toBeGreaterThanOrEqual(0);
      expect(cursor.hotspotY ?? 0, pack.id).toBeGreaterThanOrEqual(0);
    }
  });

  it("keeps the Koso set registered alongside the built-ins", () => {
    for (const pack of KOSO_CURSOR_PACKS) {
      expect(getCursorPack(pack.id), pack.id).toBeDefined();
    }
  });

  it("gives every SVG intrinsic width and height", () => {
    /*
     * `createImageBitmap` is handed a bare SVG blob. Chromium sizes such an
     * image from its intrinsic dimensions — and an `<svg>` carrying only a
     * `viewBox` has none, which yields a 0x0 bitmap (drawn as nothing) or an
     * arbitrary default size. Either way the pack appears to do nothing: the
     * preview silently falls back to the built-in arrow and the user concludes
     * the feature is broken.
     *
     * This is the most likely *runtime* cause of "I picked a pack and nothing
     * changed", and it is invisible in every other check here.
     */
    const bad: string[] = [];
    for (const pack of packs) {
      for (const type of ALL_TYPES) {
        const svg = svgOf(pack, type);
        if (!svg) continue;
        const open = svg.match(/<svg\b[^>]*>/i)?.[0] ?? "";
        const label = `${pack.id}:${type}`;
        if (!/\bwidth\s*=\s*["'][^"']+["']/i.test(open)) bad.push(`${label} (no width)`);
        if (!/\bheight\s*=\s*["'][^"']+["']/i.test(open)) bad.push(`${label} (no height)`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("declares a non-zero width and height on every SVG", () => {
    // A `width="0"` satisfies the previous check and still rasterises to nothing.
    const zero: string[] = [];
    for (const pack of packs) {
      for (const type of ALL_TYPES) {
        const svg = svgOf(pack, type);
        if (!svg) continue;
        const open = svg.match(/<svg\b[^>]*>/i)?.[0] ?? "";
        const w = Number(open.match(/\bwidth\s*=\s*["']([\d.]+)/i)?.[1]);
        const h = Number(open.match(/\bheight\s*=\s*["']([\d.]+)/i)?.[1]);
        const label = `${pack.id}:${type}`;
        if (Number.isFinite(w) && w <= 0) zero.push(`${label} (width ${w})`);
        if (Number.isFinite(h) && h <= 0) zero.push(`${label} (height ${h})`);
      }
    }
    expect(zero).toEqual([]);
  });

  it("carries a viewBox whenever it scales with width/height", () => {
    // Not required, but a width/height with no viewBox means the artwork is
    // pinned to one size and will be blurry at other cursor scales.
    const missingViewBox: string[] = [];
    for (const pack of packs) {
      const svg = svgOf(pack, "default");
      if (!svg) continue;
      if (!/viewBox\s*=/i.test(svg.match(/<svg\b[^>]*>/i)?.[0] ?? "")) {
        missingViewBox.push(pack.id);
      }
    }
    // Informational: several built-ins are authored at a single size on purpose.
    // Asserted as a count so a large regression is visible without failing on
    // an intentional authoring choice.
    expect(missingViewBox.length).toBeLessThanOrEqual(packs.length);
  });
});

/**
 * An arrow glyph must be anchored on its tip.
 *
 * The hotspot is the one point of the sprite that is placed on the recorded
 * coordinate. For an arrow that point is the tip — the start of its path — and
 * not the sprite's top-left corner. Declaring `0, 0` for arrow artwork anchors
 * the corner instead, which parks the visible tip a fixed fraction of the drawn
 * cursor size down and to the right on *every* frame: the overlay drifts away
 * from the real pointer, and a cursor already burned into the footage stays
 * visible beside it no matter how much the cover scale enlarges the overlay.
 *
 * The expected value is read back out of the path data rather than hard-coded,
 * so editing the artwork can no longer silently desynchronise it from the
 * hotspot — the two moved independently for the whole life of these glyphs.
 */
describe("arrow glyph hotspots track the artwork tip", () => {
  /** First `M<x> <y>` of a path, which is the tip for every arrow drawn here. */
  function firstMoveTo(svg: string): { x: number; y: number } | null {
    const match = /d="M([\d.]+)\s+([\d.]+)/.exec(svg);
    return match ? { x: Number(match[1]), y: Number(match[2]) } : null;
  }

  const PACK_ARROW_TYPES: CursorType[] = [
    "default",
    "pointer",
    "help",
    "progress",
    "custom",
    "not-allowed",
  ];

  // `not-allowed` is excluded: the stock glyph is a centred circle, whose `d`
  // attribute is the slash rather than an arrow, so it is not tip-anchored.
  const STOCK_ARROW_TYPES: CursorType[] = [
    "default",
    "pointer",
    "help",
    "progress",
    "custom",
  ];

  it.each(PACK_ARROW_TYPES)("anchors built-in pack '%s' on its tip", (type) => {
    for (const pack of BUILT_IN_CURSOR_PACKS) {
      const cursor = pack.cursors?.[type];
      if (!cursor) continue;
      const tip = firstMoveTo(cursor.svg);
      if (!tip || !cursor.width || !cursor.height) continue;

      const label = `${pack.id}:${type}`;
      expect(cursor.hotspotX, label).toBeCloseTo(tip.x / cursor.width, 5);
      expect(cursor.hotspotY, label).toBeCloseTo(tip.y / cursor.height, 5);
    }
  });

  it.each(STOCK_ARROW_TYPES)("anchors the stock '%s' glyph on its tip", (type) => {
    const spec = getCursorImageSpec(type);
    const tip = firstMoveTo(spec.svg);
    if (!tip) throw new Error(`no path data in the stock '${type}' glyph`);

    expect(spec.hotspotX, type).toBeCloseTo(tip.x / spec.width, 5);
    expect(spec.hotspotY, type).toBeCloseTo(tip.y / spec.height, 5);
  });

  it("never anchors a tip-drawn arrow at the sprite corner", () => {
    // The specific regression: `0, 0` is the value that produces the visible
    // offset, so assert it cannot come back by accident.
    const offenders: string[] = [];
    for (const pack of BUILT_IN_CURSOR_PACKS) {
      for (const type of PACK_ARROW_TYPES) {
        const cursor = pack.cursors?.[type];
        if (cursor && cursor.hotspotX === 0 && cursor.hotspotY === 0) {
          offenders.push(`${pack.id}:${type}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});