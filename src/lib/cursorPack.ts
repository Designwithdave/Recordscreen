/**
 * Cursor Pack Architecture
 *
 * Defines the cursor pack data model, built-in cursor packs,
 * and the pack registry for the Screenrec cursor themes system.
 *
 * Each pack provides a complete set of cursor assets that can be
 * temporarily applied during recording and used during export.
 */

import type { CursorType } from "./cursorSettings";

export interface CursorPackCursor {
  svg: string;
  width: number;
  height: number;
  hotspotX: number;
  hotspotY: number;
}

export interface CursorPack {
  id: string;
  name: string;
  author: string;
  version: string;
  description: string;
  /** Preview thumbnail (data URL or path) */
  thumbnail: string;
  /** Source of the pack */
  source: "built-in" | "imported" | "koso" | "marketplace";
  /** Category for organization */
  category: "default" | "presentation" | "minimal" | "modern" | "creator" | "accessibility" | "neon" | "gaming" | "professional" | "custom";
  cursors: Record<CursorType, CursorPackCursor>;
}

/**
 * How the cursor gets into the recording.
 *
 * Three modes, not two, because "use a nice cursor" and "capture my real OS
 * cursor" are different needs and only one of them can be reversed later.
 *
 *   system  Clean capture, built-in arrow drawn as an overlay.
 *   pack    Clean capture, the selected pack's artwork drawn as an overlay.
 *   theme   The *real* Windows cursor is captured into the frames as pixels.
 *
 * `system` and `pack` are the Screen Studio model: record the screen without the
 * pointer, log its motion, draw it back at export. That is the only architecture
 * in which cursor appearance survives editing — and it is why the other two are
 * separate rather than `pack` being a flavour of `theme`.
 *
 * `theme` is the OBS model: the pointer is part of the picture. It is the only
 * way to capture an accessibility cursor or a third-party Windows scheme, and
 * the only one where the artwork cannot be changed afterwards. It is opt-in and
 * named for what it does so nobody discovers the trade-off after recording.
 */
export type CursorSourceMode = "system" | "pack" | "theme";

export interface CursorThemeState {
  sourceMode: CursorSourceMode;
  selectedPackId: string | null;
}

export const DEFAULT_THEME_STATE: CursorThemeState = {
  sourceMode: "system",
  selectedPackId: null,
};

// ── Built-in Cursor Pack SVGs ────────────────────────────────────────────────

const SIZE = 24;

function arrowCursor(fill: string, stroke: string, shadow = true): string {
  const shadowFilter = shadow
    ? `<defs><filter id="s"><feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/></filter></defs>`
    : "";
  const filter = shadow ? ' filter="url(#s)"' : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">${shadowFilter}<path d="M4.5 3.5L4.5 19.5L8.5 15.5L11.5 21.5L14.5 20L11.5 14L17.5 13.5Z" fill="${fill}"${filter} stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
}

function pointerCursor(fill: string, stroke: string, shadow = true): string {
  const shadowFilter = shadow
    ? `<defs><filter id="s"><feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/></filter></defs>`
    : "";
  const filter = shadow ? ' filter="url(#s)"' : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">${shadowFilter}<path d="M9.5 3.5L9.5 15.5L6.5 12.5L4.5 14.5L9.5 19.5L11.5 21.5L13.5 19.5L18.5 14.5L16.5 12.5L13.5 15.5L13.5 3.5Z" fill="${fill}"${filter} stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
}

function textCursor(fill: string, stroke: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24"><g><rect x="11" y="2" width="2" height="20" fill="${stroke}" rx="0.5"/><rect x="9" y="4" width="6" height="2" fill="${stroke}" rx="0.5"/><rect x="9" y="18" width="6" height="2" fill="${stroke}" rx="0.5"/></g></svg>`;
}

function crosshairCursor(stroke: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24"><g><rect x="11" y="2" width="2" height="20" fill="${stroke}" rx="0.5"/><rect x="2" y="11" width="20" height="2" fill="${stroke}" rx="0.5"/><circle cx="12" cy="12" r="2" fill="none" stroke="${stroke}" stroke-width="1.2"/></g></svg>`;
}

function waitCursor(stroke: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24"><g><circle cx="12" cy="12" r="9" fill="none" stroke="${stroke}" stroke-width="2" opacity="0.3"/><path d="M12 3 A9 9 0 0 1 21 12" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="2" fill="${stroke}"/></g></svg>`;
}

function moveCursor(fill: string, stroke: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24"><g stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" fill="${fill}"><path d="M12 4L12 20M4 12L20 12"/><path d="M8 8L12 4L16 8"/><path d="M8 16L12 20L16 16"/><path d="M16 8L20 12L16 16"/><path d="M8 16L4 12L8 8"/></g></svg>`;
}

function resizeNSCursor(fill: string, stroke: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24"><g stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" fill="${fill}"><path d="M12 4L12 20"/><path d="M8 8L12 4L16 8"/><path d="M8 16L12 20L16 16"/></g></svg>`;
}

function resizeEWCursor(fill: string, stroke: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24"><g stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" fill="${fill}"><path d="M4 12L20 12"/><path d="M8 8L4 12L8 16"/><path d="M16 8L20 12L16 16"/></g></svg>`;
}

/**
 * Hotspot of the arrow glyphs drawn by `arrowCursor` / `pointerCursor`, as a 0..1
 * fraction of the drawn size.
 *
 * Both paths above start at their tip: `M4.5 3.5` for the arrow and `M9.5 3.5`
 * for the hand. Anchoring those sprites at `0, 0` instead pins the sprite's
 * top-left corner to the recorded coordinate, parking the visible tip down and to
 * the right of the real pointer by a fixed fraction of the cursor's drawn size on
 * every frame — which is exactly the misalignment the overlay shows against a
 * Windows cursor already burned into the footage.
 *
 * Derived from the same coordinates as the path data so the two cannot diverge.
 */
const ARROW_HOTSPOT_X = 4.5 / SIZE;
const ARROW_HOTSPOT_Y = 3.5 / SIZE;
const POINTER_HOTSPOT_X = 9.5 / SIZE;

/** Centred glyphs (I-beam, crosshair, move, resize): hotspot is the middle. */
function makeCursorCenter(svg: string): CursorPackCursor {
  return { svg, width: SIZE, height: SIZE, hotspotX: 0.5, hotspotY: 0.5 };
}

/** `arrowCursor` artwork — hotspot at the arrow tip. */
function makeArrowCursor(svg: string): CursorPackCursor {
  return { svg, width: SIZE, height: SIZE, hotspotX: ARROW_HOTSPOT_X, hotspotY: ARROW_HOTSPOT_Y };
}

/** `pointerCursor` artwork — hotspot at the fingertip, 5px right of the arrow. */
function makePointerCursor(svg: string): CursorPackCursor {
  return { svg, width: SIZE, height: SIZE, hotspotX: POINTER_HOTSPOT_X, hotspotY: ARROW_HOTSPOT_Y };
}

function buildPackCursors(
  arrowSvg: string,
  pointerSvg: string,
  textSvg: string,
  crosshairSvg: string,
  waitSvg: string,
  moveSvg: string,
  resizeNsSvg: string,
  resizeEwSvg: string
): Record<CursorType, CursorPackCursor> {
  const arrow = makeArrowCursor(arrowSvg);
  const pointer = makePointerCursor(pointerSvg);
  const text = makeCursorCenter(textSvg);
  const crosshair = makeCursorCenter(crosshairSvg);
  const wait = makeCursorCenter(waitSvg);
  const move = makeCursorCenter(moveSvg);
  const resizeNs = makeCursorCenter(resizeNsSvg);
  const resizeEw = makeCursorCenter(resizeEwSvg);
  const resizeNesw = makeCursorCenter(resizeEwSvg);
  const resizeNwse = makeCursorCenter(resizeEwSvg);

  return {
    default: arrow,
    pointer,
    text,
    crosshair,
    wait,
    move,
    "resize-ns": resizeNs,
    "resize-ew": resizeEw,
    "resize-nesw": resizeNesw,
    "resize-nwse": resizeNwse,
    // Arrow artwork, so it takes the arrow tip as its hotspot like every other
    // entry built from `arrowSvg` — centring it would offset the whole glyph by
    // half a cursor, the same defect `makeArrowCursor` exists to prevent.
    "not-allowed": makeArrowCursor(arrowSvg),
    help: makeArrowCursor(arrowSvg),
    progress: makeArrowCursor(arrowSvg),
    "zoom-in": makeCursorCenter(crosshairSvg),
    "zoom-out": makeCursorCenter(crosshairSvg),
    grab: makeCursorCenter(moveSvg),
    grabbing: makeCursorCenter(moveSvg),
    custom: makeArrowCursor(arrowSvg),
  };
}

// ── Built-in Packs ───────────────────────────────────────────────────────────

export const BUILT_IN_CURSOR_PACKS: CursorPack[] = [
  {
    id: "windows-default",
    name: "Windows Default",
    author: "Screenrec",
    version: "1.0.0",
    description: "Native Windows cursor appearance.",
    source: "built-in",
    category: "default",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("white", "black"),
      pointerCursor("white", "black"),
      textCursor("white", "black"),
      crosshairCursor("black"),
      waitCursor("black"),
      moveCursor("white", "black"),
      resizeNSCursor("white", "black"),
      resizeEWCursor("white", "black")
    ),
  },

  {
    id: "presentation",
    name: "Presentation",
    author: "Screenrec",
    version: "1.0.0",
    description: "Large, high-visibility cursor designed for tutorials and presentations.",
    source: "built-in",
    category: "presentation",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("#FFEB3B", "#F44336"),
      pointerCursor("#FFEB3B", "#F44336"),
      textCursor("#FFEB3B", "#F44336"),
      crosshairCursor("#F44336"),
      waitCursor("#F44336"),
      moveCursor("#FFEB3B", "#F44336"),
      resizeNSCursor("#FFEB3B", "#F44336"),
      resizeEWCursor("#FFEB3B", "#F44336")
    ),
  },

  {
    id: "creator",
    name: "Creator",
    author: "Screenrec",
    version: "1.0.0",
    description: "Modern cursor style designed for YouTube content creation.",
    source: "built-in",
    category: "creator",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("#0D47A1", "#FFFFFF"),
      pointerCursor("#0D47A1", "#FFFFFF"),
      textCursor("#0D47A1", "#FFFFFF"),
      crosshairCursor("#0D47A1"),
      waitCursor("#0D47A1"),
      moveCursor("#0D47A1", "#FFFFFF"),
      resizeNSCursor("#0D47A1", "#FFFFFF"),
      resizeEWCursor("#0D47A1", "#FFFFFF")
    ),
  },

  {
    id: "accessibility",
    name: "Accessibility",
    author: "Screenrec",
    version: "1.0.0",
    description: "Extra large, high-contrast cursor for easy visibility.",
    source: "built-in",
    category: "accessibility",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("#FFFFFF", "#000000"),
      pointerCursor("#FFFFFF", "#000000"),
      textCursor("#FFFFFF", "#000000"),
      crosshairCursor("#000000"),
      waitCursor("#000000"),
      moveCursor("#FFFFFF", "#000000"),
      resizeNSCursor("#FFFFFF", "#000000"),
      resizeEWCursor("#FFFFFF", "#000000")
    ),
  },

  {
    id: "minimal",
    name: "Minimal",
    author: "Screenrec",
    version: "1.0.0",
    description: "Clean monochrome cursor with modern aesthetic.",
    source: "built-in",
    category: "minimal",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("#F8FAFC", "#334155", false),
      pointerCursor("#F8FAFC", "#334155", false),
      textCursor("#F8FAFC", "#334155"),
      crosshairCursor("#334155"),
      waitCursor("#334155"),
      moveCursor("#F8FAFC", "#334155"),
      resizeNSCursor("#F8FAFC", "#334155"),
      resizeEWCursor("#F8FAFC", "#334155")
    ),
  },

  {
    id: "neon",
    name: "Neon",
    author: "Screenrec",
    version: "1.0.0",
    description: "Bright colorful cursor with tech aesthetic and neon glow.",
    source: "built-in",
    category: "neon",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("#00E5FF", "#651FFF"),
      pointerCursor("#00E5FF", "#651FFF"),
      textCursor("#00E5FF", "#651FFF"),
      crosshairCursor("#00E5FF"),
      waitCursor("#00E5FF"),
      moveCursor("#00E5FF", "#651FFF"),
      resizeNSCursor("#00E5FF", "#651FFF"),
      resizeEWCursor("#00E5FF", "#651FFF")
    ),
  },

  {
    id: "gaming",
    name: "Gaming",
    author: "Screenrec",
    version: "1.0.0",
    description: "Bold cursor design with high visibility for gaming content.",
    source: "built-in",
    category: "gaming",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("#FF1744", "#000000"),
      pointerCursor("#FF1744", "#000000"),
      textCursor("#FF1744", "#000000"),
      crosshairCursor("#FF1744"),
      waitCursor("#FF1744"),
      moveCursor("#FF1744", "#000000"),
      resizeNSCursor("#FF1744", "#000000"),
      resizeEWCursor("#FF1744", "#000000")
    ),
  },

  {
    id: "professional",
    name: "Professional",
    author: "Screenrec",
    version: "1.0.0",
    description: "Subtle, polished cursor for business and professional recordings.",
    source: "built-in",
    category: "professional",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("#FFFFFF", "#475569"),
      pointerCursor("#FFFFFF", "#475569"),
      textCursor("#FFFFFF", "#475569"),
      crosshairCursor("#475569"),
      waitCursor("#475569"),
      moveCursor("#FFFFFF", "#475569"),
      resizeNSCursor("#FFFFFF", "#475569"),
      resizeEWCursor("#FFFFFF", "#475569")
    ),
  },
];

// ── Koso Cursor Collection ──────────────────────────────────────────────────

export const KOSO_CURSOR_PACKS: CursorPack[] = [
  {
    id: "koso-default",
    name: "Koso Default",
    author: "Koso",
    version: "1.0.0",
    description: "The standard Koso cursor style — clean and modern.",
    source: "koso",
    category: "modern",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("#84CC16", "#FFFFFF"),
      pointerCursor("#84CC16", "#FFFFFF"),
      textCursor("#84CC16", "#FFFFFF"),
      crosshairCursor("#84CC16"),
      waitCursor("#84CC16"),
      moveCursor("#84CC16", "#FFFFFF"),
      resizeNSCursor("#84CC16", "#FFFFFF"),
      resizeEWCursor("#84CC16", "#FFFFFF")
    ),
  },
  {
    id: "koso-creator",
    name: "Koso Creator",
    author: "Koso",
    version: "1.0.0",
    description: "Koso cursor optimized for content creators.",
    source: "koso",
    category: "creator",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("#F97316", "#FFFFFF"),
      pointerCursor("#F97316", "#FFFFFF"),
      textCursor("#F97316", "#FFFFFF"),
      crosshairCursor("#F97316"),
      waitCursor("#F97316"),
      moveCursor("#F97316", "#FFFFFF"),
      resizeNSCursor("#F97316", "#FFFFFF"),
      resizeEWCursor("#F97316", "#FFFFFF")
    ),
  },
  {
    id: "koso-studio",
    name: "Koso Studio",
    author: "Koso",
    version: "1.0.0",
    description: "Professional Koso cursor for studio recordings.",
    source: "koso",
    category: "professional",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("#2563EB", "#FFFFFF"),
      pointerCursor("#2563EB", "#FFFFFF"),
      textCursor("#2563EB", "#FFFFFF"),
      crosshairCursor("#2563EB"),
      waitCursor("#2563EB"),
      moveCursor("#2563EB", "#FFFFFF"),
      resizeNSCursor("#2563EB", "#FFFFFF"),
      resizeEWCursor("#2563EB", "#FFFFFF")
    ),
  },
  {
    id: "koso-neon",
    name: "Koso Neon",
    author: "Koso",
    version: "1.0.0",
    description: "Vibrant neon Koso cursor for tech content.",
    source: "koso",
    category: "neon",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("#22D3EE", "#84CC16"),
      pointerCursor("#22D3EE", "#84CC16"),
      textCursor("#22D3EE", "#84CC16"),
      crosshairCursor("#22D3EE"),
      waitCursor("#22D3EE"),
      moveCursor("#22D3EE", "#84CC16"),
      resizeNSCursor("#22D3EE", "#84CC16"),
      resizeEWCursor("#22D3EE", "#84CC16")
    ),
  },
  {
    id: "koso-accessibility",
    name: "Koso Accessibility",
    author: "Koso",
    version: "1.0.0",
    description: "High-contrast Koso cursor for accessibility.",
    source: "koso",
    category: "accessibility",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("#000000", "#FFFFFF"),
      pointerCursor("#000000", "#FFFFFF"),
      textCursor("#000000", "#FFFFFF"),
      crosshairCursor("#000000"),
      waitCursor("#000000"),
      moveCursor("#000000", "#FFFFFF"),
      resizeNSCursor("#000000", "#FFFFFF"),
      resizeEWCursor("#000000", "#FFFFFF")
    ),
  },
  {
    id: "koso-professional",
    name: "Koso Professional",
    author: "Koso",
    version: "1.0.0",
    description: "Elegant Koso cursor for business use.",
    source: "koso",
    category: "professional",
    thumbnail: "",
    cursors: buildPackCursors(
      arrowCursor("#FFFFFF", "#1E293B"),
      pointerCursor("#FFFFFF", "#1E293B"),
      textCursor("#FFFFFF", "#1E293B"),
      crosshairCursor("#1E293B"),
      waitCursor("#1E293B"),
      moveCursor("#FFFFFF", "#1E293B"),
      resizeNSCursor("#FFFFFF", "#1E293B"),
      resizeEWCursor("#FFFFFF", "#1E293B")
    ),
  },
];

// ── Pack Registry ────────────────────────────────────────────────────────────

let _registry: CursorPack[] = [...BUILT_IN_CURSOR_PACKS, ...KOSO_CURSOR_PACKS];

export function getCursorPackRegistry(): CursorPack[] {
  return _registry;
}

export function getCursorPack(id: string): CursorPack | undefined {
  return _registry.find((p) => p.id === id);
}

export function getBuiltInPacks(): CursorPack[] {
  return _registry.filter((p) => p.source === "built-in");
}

export function getKosoPacks(): CursorPack[] {
  return _registry.filter((p) => p.source === "koso");
}

export function getImportedPacks(): CursorPack[] {
  return _registry.filter((p) => p.source === "imported");
}

export function registerCursorPack(pack: CursorPack): void {
  const existing = _registry.findIndex((p) => p.id === pack.id);
  if (existing >= 0) {
    _registry[existing] = pack;
  } else {
    _registry.push(pack);
  }
}

export function unregisterCursorPack(id: string): void {
  _registry = _registry.filter((p) => p.id !== id);
}

export function getCustomPacks(): CursorPack[] {
  return _registry.filter((p) => p.source === "imported" || p.source === "marketplace");
}

export function getAllCategories(): string[] {
  const cats = new Set(_registry.map((p) => p.category));
  return Array.from(cats);
}

export function getPacksByCategory(category: string): CursorPack[] {
  return _registry.filter((p) => p.category === category);
}

// ── Theme Validation ────────────────────────────────────────────────────────

const REQUIRED_CURSOR_TYPES: CursorType[] = [
  "default",
  "pointer",
  "text",
  "crosshair",
  "wait",
  "move",
  "resize-ns",
  "resize-ew",
];

export interface ThemeValidationResult {
  valid: boolean;
  missing: CursorType[];
  invalidSvg: CursorType[];
  errors: string[];
}

export function validateCursorPack(packId: string): ThemeValidationResult {
  const result: ThemeValidationResult = {
    valid: true,
    missing: [],
    invalidSvg: [],
    errors: [],
  };

  const pack = getCursorPack(packId);
  if (!pack) {
    result.valid = false;
    result.errors.push(`Cursor pack not found: "${packId}"`);
    return result;
  }

  for (const type of REQUIRED_CURSOR_TYPES) {
    const cursor = pack.cursors[type];

    if (!cursor) {
      result.valid = false;
      result.missing.push(type);
      continue;
    }

    if (!cursor.svg || !cursor.svg.includes("<svg")) {
      result.valid = false;
      result.invalidSvg.push(type);
    }
  }

  if (result.missing.length > 0) {
    result.errors.push(
      `Missing cursor types: ${result.missing.join(", ")}`
    );
  }

  if (result.invalidSvg.length > 0) {
    result.errors.push(
      `Invalid SVG for cursor types: ${result.invalidSvg.join(", ")}`
    );
  }

  return result;
}

export function getRequiredCursorTypes(): CursorType[] {
  return [...REQUIRED_CURSOR_TYPES];
}
