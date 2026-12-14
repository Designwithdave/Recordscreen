import { describe, expect, it } from "vitest";
import { prepareCursorSvgForRaster } from "./cursorRaster";
import { resolvePackCursorType, type CursorPack } from "./cursorPack";

describe("prepareCursorSvgForRaster", () => {
  it("resizes the root to the raster size and keeps the viewBox", () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M0 0"/></svg>';
    const out = prepareCursorSvgForRaster(svg, 256);
    expect(out).toContain('width="256"');
    expect(out).toContain('height="256"');
    expect(out).toContain('viewBox="0 0 24 24"');
    expect(out).not.toContain('width="24"');
    expect(out).toContain('<path d="M0 0"/>');
  });

  it("adds a viewBox from the original size so the artwork scales instead of cropping", () => {
    const svg = '<svg width="32px" height="48" xmlns="http://www.w3.org/2000/svg"><rect/></svg>';
    const out = prepareCursorSvgForRaster(svg, 128);
    expect(out).toContain('viewBox="0 0 32 48"');
    expect(out).toContain('width="128"');
  });

  it("adds the SVG namespace when an imported cursor leaves it out", () => {
    const out = prepareCursorSvgForRaster('<svg viewBox="0 0 10 10"><circle/></svg>', 64);
    expect(out).toContain('xmlns="http://www.w3.org/2000/svg"');
  });

  it("does not touch width/height on child elements", () => {
    const svg = '<svg viewBox="0 0 24 24"><rect width="5" height="6"/></svg>';
    const out = prepareCursorSvgForRaster(svg, 64);
    expect(out).toContain('<rect width="5" height="6"/>');
  });
});

describe("resolvePackCursorType", () => {
  const cursor = { svg: "<svg/>", width: 24, height: 24, hotspotX: 0.5, hotspotY: 0.5 };
  const pack = {
    id: "p",
    cursors: { default: cursor, pointer: cursor },
  } as unknown as CursorPack;

  it("uses the type's own artwork when the pack has it", () => {
    expect(resolvePackCursorType(pack, "pointer")).toBe("pointer");
  });

  it("falls back to the pack default, like the preview", () => {
    expect(resolvePackCursorType(pack, "text")).toBe("default");
  });

  it("returns null without a pack", () => {
    expect(resolvePackCursorType(null, "default")).toBeNull();
  });
});
