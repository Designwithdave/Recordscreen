/**
 * Cursor Image Library
 *
 * Provides high-quality SVG cursor images that match real operating system
 * cursor styles. Each cursor type has its own authentic-looking graphic.
 *
 * These images are used during export compositing to preserve the user's
 * original cursor type while allowing scaling and effects.
 */

import type { CursorType } from "./cursorSettings";
import { decodeSvgImage } from "./cursorDecode";

export interface CursorImageSpec {
  svg: string;
  width: number;
  height: number;
  /** Hotspot as fraction of cursor image size (0-1) */
  hotspotX: number;
  hotspotY: number;
}

const SIZE = 24;

/**
 * Hotspot of the arrow-family glyphs, as a 0..1 fraction of the drawn size.
 *
 * The hotspot is the point that must land on the recorded coordinate — for an
 * arrow that is its tip, not its top-left corner. Every arrow path below starts
 * at `M4.5 3.5`, so the tip sits at (4.5, 3.5) of the 24×24 viewBox. Declaring
 * `0, 0` here anchors the sprite's *top-left* on the sample instead, which parks
 * the visible tip roughly (4.5, 3.5)/24 of the drawn size down and to the right —
 * a constant offset on every frame, and one the cover-scale multiplies rather
 * than absorbs.
 *
 * Derived from the same numbers as the path data so the two cannot drift apart.
 */
const ARROW_HOTSPOT_X = 4.5 / SIZE;
const ARROW_HOTSPOT_Y = 3.5 / SIZE;

/** `pointerCursor` is drawn 5px further right than `arrowCursor` (tip at 9.5). */
const POINTER_HOTSPOT_X = 9.5 / SIZE;

const CURSOR_SVGS: Record<CursorType, CursorImageSpec> = {
  default: {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <path d="M4.5 3.5L4.5 19.5L8.5 15.5L11.5 21.5L14.5 20L11.5 14L17.5 13.5Z" fill="white" filter="url(#shadow)" stroke="black" stroke-width="1.2" stroke-linejoin="round"/>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: ARROW_HOTSPOT_X,
    hotspotY: ARROW_HOTSPOT_Y,
  },

  pointer: {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <path d="M9.5 3.5L9.5 15.5L6.5 12.5L4.5 14.5L9.5 19.5L11.5 21.5L13.5 19.5L18.5 14.5L16.5 12.5L13.5 15.5L13.5 3.5Z" fill="white" filter="url(#shadow)" stroke="black" stroke-width="1.2" stroke-linejoin="round"/>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: POINTER_HOTSPOT_X,
    hotspotY: ARROW_HOTSPOT_Y,
  },

  text: {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)">
        <rect x="11" y="2" width="2" height="20" fill="black" rx="0.5"/>
        <rect x="9" y="4" width="6" height="2" fill="black" rx="0.5"/>
        <rect x="9" y="18" width="6" height="2" fill="black" rx="0.5"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: 0.5,
    hotspotY: 0.5,
  },

  crosshair: {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)">
        <rect x="11" y="2" width="2" height="20" fill="black" rx="0.5"/>
        <rect x="2" y="11" width="20" height="2" fill="black" rx="0.5"/>
        <circle cx="12" cy="12" r="2" fill="none" stroke="black" stroke-width="1.2"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: 0.5,
    hotspotY: 0.5,
  },

  wait: {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)">
        <circle cx="12" cy="12" r="9" fill="none" stroke="black" stroke-width="2" opacity="0.3"/>
        <path d="M12 3 A9 9 0 0 1 21 12" fill="none" stroke="black" stroke-width="2" stroke-linecap="round"/>
        <circle cx="12" cy="12" r="2" fill="black"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: 0.5,
    hotspotY: 0.5,
  },

  move: {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)" stroke="black" stroke-width="1.5" stroke-linecap="round" fill="white">
        <path d="M12 4L12 20M4 12L20 12"/>
        <path d="M8 8L12 4L16 8"/>
        <path d="M8 16L12 20L16 16"/>
        <path d="M16 8L20 12L16 16"/>
        <path d="M8 16L4 12L8 8"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: 0.5,
    hotspotY: 0.5,
  },

  "resize-ns": {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)" stroke="black" stroke-width="1.5" stroke-linecap="round" fill="white">
        <path d="M12 4L12 20"/>
        <path d="M8 8L12 4L16 8"/>
        <path d="M8 16L12 20L16 16"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: 0.5,
    hotspotY: 0.5,
  },

  "resize-ew": {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)" stroke="black" stroke-width="1.5" stroke-linecap="round" fill="white">
        <path d="M4 12L20 12"/>
        <path d="M8 8L4 12L8 16"/>
        <path d="M16 8L20 12L16 16"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: 0.5,
    hotspotY: 0.5,
  },

  "resize-nesw": {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)" stroke="black" stroke-width="1.5" stroke-linecap="round" fill="white">
        <path d="M7 17L17 7"/>
        <path d="M13 5L17 7L15 11"/>
        <path d="M11 19L7 17L9 13"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: 0.5,
    hotspotY: 0.5,
  },

  "resize-nwse": {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)" stroke="black" stroke-width="1.5" stroke-linecap="round" fill="white">
        <path d="M7 7L17 17"/>
        <path d="M11 5L7 7L9 11"/>
        <path d="M13 19L17 17L15 13"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: 0.5,
    hotspotY: 0.5,
  },

  "not-allowed": {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)">
        <circle cx="12" cy="12" r="9" fill="white" stroke="black" stroke-width="1.5"/>
        <path d="M6 6L18 18" stroke="black" stroke-width="1.5" stroke-linecap="round"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: 0.5,
    hotspotY: 0.5,
  },

  help: {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)">
        <path d="M4.5 3.5L4.5 19.5L8.5 15.5L11.5 21.5L14.5 20L11.5 14L17.5 13.5Z" fill="white" stroke="black" stroke-width="1.2" stroke-linejoin="round"/>
        <circle cx="16" cy="6" r="5" fill="white" stroke="black" stroke-width="1.2"/>
        <text x="16" y="8.5" font-size="7" font-family="Arial, sans-serif" font-weight="bold" text-anchor="middle" fill="black">?</text>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: ARROW_HOTSPOT_X,
    hotspotY: ARROW_HOTSPOT_Y,
  },

  progress: {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)">
        <path d="M4.5 3.5L4.5 19.5L8.5 15.5L11.5 21.5L14.5 20L11.5 14L17.5 13.5Z" fill="white" stroke="black" stroke-width="1.2" stroke-linejoin="round"/>
        <circle cx="16" cy="7" r="5" fill="white" stroke="black" stroke-width="1.2"/>
        <path d="M16 4L16 7L18.5 8.5" fill="none" stroke="black" stroke-width="1.5" stroke-linecap="round"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: ARROW_HOTSPOT_X,
    hotspotY: ARROW_HOTSPOT_Y,
  },

  "zoom-in": {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)">
        <circle cx="10" cy="10" r="7" fill="white" stroke="black" stroke-width="1.5"/>
        <path d="M15 15L20 20" stroke="black" stroke-width="2" stroke-linecap="round"/>
        <path d="M7 10L13 10M10 7L10 13" stroke="black" stroke-width="1.5" stroke-linecap="round"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: 0.5,
    hotspotY: 0.5,
  },

  "zoom-out": {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)">
        <circle cx="10" cy="10" r="7" fill="white" stroke="black" stroke-width="1.5"/>
        <path d="M15 15L20 20" stroke="black" stroke-width="2" stroke-linecap="round"/>
        <path d="M7 10L13 10" stroke="black" stroke-width="1.5" stroke-linecap="round"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: 0.5,
    hotspotY: 0.5,
  },

  grab: {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)" fill="white" stroke="black" stroke-width="1.2" stroke-linejoin="round">
        <path d="M8 6C8 4.5 9.5 3 11 3C12.5 3 14 4.5 14 6V8H8V6Z"/>
        <path d="M6 8C6 6.5 7.5 5 9 5C10.5 5 12 6.5 12 8V10H6V8Z"/>
        <path d="M14 8C14 6.5 15.5 5 17 5C18.5 5 20 6.5 20 8V10H14V8Z"/>
        <path d="M6 10H20V16C20 18 18 20 16 20H10C8 20 6 18 6 16V10Z"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: 0.5,
    hotspotY: 0.5,
  },

  grabbing: {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <g filter="url(#shadow)" fill="white" stroke="black" stroke-width="1.2" stroke-linejoin="round">
        <path d="M8 7C8 5.5 9.5 4 11 4C12.5 4 14 5.5 14 7V9H8V7Z"/>
        <path d="M6 9C6 7.5 7.5 6 9 6C10.5 6 12 7.5 12 9V11H6V9Z"/>
        <path d="M14 9C14 7.5 15.5 6 17 6C18.5 6 20 7.5 20 9V11H14V9Z"/>
        <path d="M6 11H20V17C20 19 18 21 16 21H10C8 21 6 19 6 17V11Z"/>
        <path d="M9 21L8 23M15 21L16 23" stroke="black" stroke-width="1" stroke-linecap="round"/>
      </g>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: 0.5,
    hotspotY: 0.5,
  },

  custom: {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0.5" dy="1" stdDeviation="0.5" flood-color="#000" flood-opacity="0.4"/>
        </filter>
      </defs>
      <path d="M4.5 3.5L4.5 19.5L8.5 15.5L11.5 21.5L14.5 20L11.5 14L17.5 13.5Z" fill="white" filter="url(#shadow)" stroke="black" stroke-width="1.2" stroke-linejoin="round"/>
    </svg>`,
    width: SIZE,
    height: SIZE,
    hotspotX: ARROW_HOTSPOT_X,
    hotspotY: ARROW_HOTSPOT_Y,
  },
};

// ── Bitmap cache ───────────────────────────────────────────────────────────

/**
 * Decoded cursor glyphs.
 *
 * Holds `HTMLImageElement`, not `ImageBitmap`: Chromium rejects SVG blobs
 * through `createImageBitmap` in this build, which is why no built-in glyph
 * ever loaded. See `cursorDecode.ts`.
 */
const _bitmapCache = new Map<CursorType, HTMLImageElement>();

/**
 * Get or create a decoded glyph for the given cursor type.
 * Results are cached to avoid repeated SVG parsing.
 */
export async function getCursorImageBitmap(
  type: CursorType = "default"
): Promise<HTMLImageElement | null> {
  const cached = _bitmapCache.get(type);
  if (cached) return cached;

  const spec = CURSOR_SVGS[type] ?? CURSOR_SVGS.default;
  // Decoded through an `<img>` rather than `createImageBitmap`: Chromium
  // rejects SVG blobs through `createImageBitmap` in this build, which meant
  // *no* built-in cursor glyph ever loaded. Verified by the smoke run's runtime
  // probe — see `cursorDecode.ts`.
  const image = await decodeSvgImage(spec.svg);
  if (image) {
    _bitmapCache.set(type, image);
  }
  return image;
}

/**
 * Preload all cursor images into the bitmap cache.
 * Call this once during app initialization for smoother exports.
 */
export async function preloadCursorImages(): Promise<void> {
  const types = Object.keys(CURSOR_SVGS) as CursorType[];
  await Promise.all(types.map((t) => getCursorImageBitmap(t)));
}

/**
 * Get the cursor image specification (SVG, hotspot, dimensions) for a type.
 */
export function getCursorImageSpec(type: CursorType = "default"): CursorImageSpec {
  return CURSOR_SVGS[type] ?? CURSOR_SVGS.default;
}

/**
 * Clear the cursor bitmap cache.
 */
export function clearCursorBitmapCache(): void {
  _bitmapCache.clear();
}

/**
 * Get all supported cursor types.
 */
export function getSupportedCursorTypes(): CursorType[] {
  return Object.keys(CURSOR_SVGS) as CursorType[];
}
