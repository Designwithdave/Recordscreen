import { describe, it, expect } from "vitest";
import {
  resolveCursorGlyph,
  needsPackHotspot,
} from "@/lib/cursorGlyphResolution";

/** Stand-in for `ImageBitmap`, which jsdom does not provide. */
type Glyph = string;

const map = (entries: Record<string, Glyph>) => new Map(Object.entries(entries));

describe("resolveCursorGlyph", () => {
  it("prefers an explicit bitmap over everything", () => {
    const r = resolveCursorGlyph<Glyph>({
      explicit: "explicit",
      pack: map({ "pack:default": "pack-default" }),
      packId: "pack",
      builtin: map({ default: "builtin-default" }),
      requestedType: "text",
    });
    expect(r.bitmap).toBe("explicit");
    expect(r.source).toBe("explicit");
    // The caller resolved it, so the requested type still stands.
    expect(r.resolvedType).toBe("text");
  });

  it("uses the exact pack glyph when the pack has it", () => {
    const r = resolveCursorGlyph<Glyph>({
      pack: map({ "pack:text": "pack-text", "pack:default": "pack-default" }),
      packId: "pack",
      requestedType: "text",
    });
    expect(r.bitmap).toBe("pack-text");
    expect(r.source).toBe("pack");
    expect(r.resolvedType).toBe("text");
  });

  it("falls back to the pack default, never to a stock built-in", () => {
    // THE regression this module exists for. The old fallback path tried
    // `builtin[type]` before `pack[default]`, producing a Windows arrow in the
    // middle of a themed export.
    const r = resolveCursorGlyph<Glyph>({
      pack: map({ "pack:default": "pack-default" }),
      packId: "pack",
      builtin: map({ text: "builtin-text", default: "builtin-default" }),
      requestedType: "text",
    });
    expect(r.bitmap).toBe("pack-default");
    expect(r.source).toBe("pack");
  });

  it("reports the type it actually found, not the one requested", () => {
    const r = resolveCursorGlyph<Glyph>({
      pack: map({ "pack:default": "pack-default" }),
      packId: "pack",
      requestedType: "text",
    });
    expect(r.resolvedType).toBe("default");
  });

  it("uses the built-ins when no pack is selected", () => {
    const r = resolveCursorGlyph<Glyph>({
      builtin: map({ text: "builtin-text", default: "builtin-default" }),
      requestedType: "text",
    });
    expect(r.bitmap).toBe("builtin-text");
    expect(r.source).toBe("builtin");
  });

  it("falls back within the built-ins when the type is missing", () => {
    const r = resolveCursorGlyph<Glyph>({
      builtin: map({ default: "builtin-default" }),
      requestedType: "progress",
    });
    expect(r.bitmap).toBe("builtin-default");
    expect(r.source).toBe("builtin");
    expect(r.resolvedType).toBe("default");
  });

  it("never mixes a pack request into the built-in cache", () => {
    // Even with a rich built-in set, a pack that lacks the glyph must not borrow
    // from it — that is the double-source bug.
    const r = resolveCursorGlyph<Glyph>({
      pack: map({ "pack:default": "pack-default" }),
      packId: "pack",
      builtin: map({ text: "builtin-text", pointer: "builtin-pointer" }),
      requestedType: "text",
    });
    expect(r.source).toBe("pack");
    expect(String(r.bitmap)).toMatch(/^pack-/);
  });

  it("falls through to built-ins only when the pack cache has nothing at all", () => {
    const r = resolveCursorGlyph<Glyph>({
      pack: map({}),
      packId: "pack",
      builtin: map({ default: "builtin-default" }),
      requestedType: "text",
    });
    expect(r.bitmap).toBe("builtin-default");
    expect(r.source).toBe("builtin");
  });

  it("ignores a pack cache with no pack id, since it cannot be keyed", () => {
    const r = resolveCursorGlyph<Glyph>({
      pack: map({ "undefined:default": "pack-default" }),
      builtin: map({ default: "builtin-default" }),
      requestedType: "text",
    });
    expect(r.bitmap).toBe("builtin-default");
    expect(r.source).toBe("builtin");
  });

  it("returns a null bitmap rather than throwing when nothing resolves", () => {
    const r = resolveCursorGlyph<Glyph>({ requestedType: "text" });
    expect(r.bitmap).toBeNull();
    expect(r.resolvedType).toBe("default");
  });

  it("handles every cursor type without throwing", () => {
    const types = [
      "default", "pointer", "text", "crosshair", "wait", "move",
      "resize-ns", "resize-ew", "resize-nesw", "resize-nwse",
      "not-allowed", "help", "progress", "zoom-in", "zoom-out",
      "grab", "grabbing", "custom",
    ];
    for (const t of types) {
      const r = resolveCursorGlyph<Glyph>({
        pack: map({ "pack:default": "pack-default" }),
        packId: "pack",
        requestedType: t,
      });
      expect(r.bitmap, t).toBe("pack-default");
    }
  });

  it("honours a custom fallback type", () => {
    const r = resolveCursorGlyph<Glyph>({
      pack: map({ "pack:arrow": "pack-arrow" }),
      packId: "pack",
      fallbackType: "arrow",
      requestedType: "text",
    });
    expect(r.bitmap).toBe("pack-arrow");
    expect(r.resolvedType).toBe("arrow");
  });

  it("is pure — same input, same output", () => {
    const caches = {
      pack: map({ "pack:default": "pack-default" }),
      packId: "pack",
      requestedType: "text",
    };
    expect(resolveCursorGlyph(caches)).toEqual(resolveCursorGlyph(caches));
  });
});

describe("needsPackHotspot", () => {
  it("requires the pack hotspot for pack glyphs", () => {
    // A pack's artwork can have a different hotspot origin from the built-in
    // arrow; reading the built-in spec instead offsets the cursor.
    expect(needsPackHotspot("pack")).toBe(true);
  });

  it("does not for built-in or explicit glyphs", () => {
    expect(needsPackHotspot("builtin")).toBe(false);
    expect(needsPackHotspot("explicit")).toBe(false);
  });
});