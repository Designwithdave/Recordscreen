/**
 * Cursor Pack Importer
 *
 * Allows users to import custom cursor packs from:
 *   - .cur files   (Windows static cursor)
 *   - .ani files   (Windows animated cursor)
 *   - .zip files   (Cursor pack bundles)
 *   - .json files  (Screenrec cursor pack format)
 *
 * Imported packs are validated, stored, and added to the user library.
 */

import type { CursorPack, CursorPackCursor } from "./cursorPack";
import type { CursorType } from "./cursorSettings";
import { addUserPack } from "./cursorPackStore";
import { normalizePackCursors, MAX_NORMALIZE_THRESHOLD } from "./cursorNormalizer";

export interface ImportResult {
  success: boolean;
  pack?: CursorPack;
  error?: string;
  warnings?: string[];
}

/**
 * Parse a .cur file (Windows cursor format).
 * Extracts the bitmap data and creates an SVG representation.
 *
 * .cur files contain:
 *   - A BITMAPINFOHEADER structure
 *   - XOR mask (color pixels)
 *   - AND mask (transparency)
 *   - Hotspot coordinates
 */
async function parseCurFile(_file: File): Promise<CursorPackCursor | null> {
  // .cur parsing requires binary file handling.
  // For now, return null to indicate unsupported direct import.
  // Users should use .zip or .json format for custom packs.
  return null;
}

/**
 * Parse a .ani file (Windows animated cursor format).
 */
async function parseAniFile(_file: File): Promise<CursorPackCursor | null> {
  return null;
}

/**
 * Parse a .zip cursor pack.
 * Expected structure:
 *   pack.zip
 *   ├── manifest.json       (pack metadata)
 *   ├── arrow.svg           (default cursor)
 *   ├── hand.svg            (pointer cursor)
 *   ├── text.svg            (text cursor)
 *   ├── crosshair.svg       (crosshair cursor)
 *   ├── wait.svg            (wait cursor)
 *   ├── move.svg            (move cursor)
 *   ├── resize-horizontal.svg (horizontal resize)
 *   └── resize-vertical.svg   (vertical resize)
 */
async function parseZipPack(file: File): Promise<CursorPack | null> {
  try {
    // In browser context, we can use JSZip or similar.
    // For now, check if the file is actually a JSON pack with .zip extension
    const text = await file.text();
    try {
      const json = JSON.parse(text);
      if (json && json.cursors && json.id) {
        return json as CursorPack;
      }
    } catch {
      // Not JSON, try actual zip
    }

    // ZIP parsing requires a library. Return null for now.
    // The pack should be imported as .json for direct use.
    return null;
  } catch {
    return null;
  }
}

/**
 * Parse a .json cursor pack file (Screenrec format).
 */
async function parseJsonPack(file: File): Promise<{ pack: CursorPack | null; warnings: string[] }> {
  try {
    const text = await file.text();
    const json = JSON.parse(text);
    const warnings: string[] = [];

    if (!json.id || !json.name || !json.cursors) {
      return { pack: null, warnings };
    }

    const requiredTypes: CursorType[] = [
      "default",
      "pointer",
      "text",
      "crosshair",
      "wait",
      "move",
      "resize-ns",
      "resize-ew",
    ];

    for (const type of requiredTypes) {
      const cursor = json.cursors[type];
      if (!cursor || !cursor.svg) {
        return { pack: null, warnings };
      }
    }

    // Validate dimensions and auto-normalize oversized cursors
    let cursors = json.cursors;
    let needsNormalization = false;

    for (const type of requiredTypes) {
      const cursor = cursors[type];
      const w = cursor.width ?? cursor.w ?? 0;
      const h = cursor.height ?? cursor.h ?? 0;

      if (w > MAX_NORMALIZE_THRESHOLD || h > MAX_NORMALIZE_THRESHOLD) {
        needsNormalization = true;
        break;
      }
      if (typeof cursor.hotspotX !== "number" || typeof cursor.hotspotY !== "number") {
        warnings.push(`Cursor "${type}" has missing hotspot — defaulting to (0,0)`);
        cursor.hotspotX = cursor.hotspotX ?? 0;
        cursor.hotspotY = cursor.hotspotY ?? 0;
      }
    }

    if (needsNormalization) {
      cursors = normalizePackCursors(cursors);
      warnings.push(
        `Cursor assets were larger than ${MAX_NORMALIZE_THRESHOLD}px and have been normalized to 32×32px for professional system cursor display.`
      );
    }

    return {
      pack: {
        id: `imported-${json.id}-${Date.now()}`,
        name: json.name,
        author: json.author || "Imported",
        version: json.version || "1.0.0",
        description: json.description || "Imported cursor pack",
        source: "imported",
        category: json.category || "custom",
        thumbnail: json.thumbnail || "",
        cursors,
      },
      warnings,
    };
  } catch {
    return { pack: null, warnings: [] };
  }
}

/**
 * Convert an SVG string to a data URL usable as a cursor.
 */
function svgToCursorDataUrl(svg: string): string {
  const encoded = encodeURIComponent(svg)
    .replace(/'/g, "%27")
    .replace(/"/g, "%22");
  return `data:image/svg+xml,${encoded}`;
}

/**
 * Validate an SVG string is well-formed.
 */
function validateSvg(svg: string): boolean {
  return svg.includes("<svg") && svg.includes("</svg>");
}

/**
 * Read a file as text with timeout.
 */
async function readFileAsText(file: File, timeoutMs = 5000): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const timer = setTimeout(() => {
      reader.abort();
      reject(new Error("File read timeout"));
    }, timeoutMs);

    reader.onload = () => {
      clearTimeout(timer);
      resolve(reader.result as string);
    };
    reader.onerror = () => {
      clearTimeout(timer);
      reject(new Error("Failed to read file"));
    };
    reader.readAsText(file);
  });
}

/**
 * Import a cursor pack from a file.
 *
 * Supported formats:
 *   - .json: Screenrec cursor pack format
 *   - .zip:  Cursor pack bundle
 *   - .cur:  Individual Windows cursor file
 *   - .ani:  Individual Windows animated cursor
 */
export async function importCursorPack(file: File): Promise<ImportResult> {
  const ext = file.name.split(".").pop()?.toLowerCase();
  const warnings: string[] = [];

  if (!ext || ![ "json", "zip", "cur", "ani" ].includes(ext)) {
    return {
      success: false,
      error: `Unsupported file format: .${ext || "unknown"}. Supported formats: .json, .zip, .cur, .ani`,
    };
  }

  try {
    let pack: CursorPack | null = null;

    switch (ext) {
      case "json": {
        const result = await parseJsonPack(file);
        pack = result.pack;
        if (result.warnings.length > 0) {
          warnings.push(...result.warnings);
        }
        if (!pack) {
          return {
            success: false,
            error: "Invalid cursor pack JSON. Check that id, name, and cursors fields are present.",
          };
        }
        break;
      }

      case "zip":
        pack = await parseZipPack(file);
        if (!pack) {
          warnings.push(
            "ZIP parsing is currently limited. Please use .json format for cursor packs, or extract the ZIP and import individual files."
          );
          return {
            success: false,
            error: "ZIP import not fully supported yet. Use .json format instead.",
          };
        }
        break;

      case "cur": {
        const cursor = await parseCurFile(file);
        if (!cursor) {
          return {
            success: false,
            error: ".cur file import is not supported yet. Convert to SVG and use .json format.",
          };
        }
        // Single .cur creates a minimal pack
        pack = {
          id: `imported-cur-${Date.now()}`,
          name: file.name.replace(/\.cur$/i, ""),
          author: "Imported",
          version: "1.0.0",
          description: `Imported from ${file.name}`,
          source: "imported",
          category: "custom",
          thumbnail: "",
          cursors: {
            default: cursor,
            pointer: cursor,
            text: cursor,
            crosshair: cursor,
            wait: cursor,
            move: cursor,
            "resize-ns": cursor,
            "resize-ew": cursor,
            "resize-nesw": cursor,
            "resize-nwse": cursor,
            "not-allowed": cursor,
            help: cursor,
            progress: cursor,
            "zoom-in": cursor,
            "zoom-out": cursor,
            grab: cursor,
            grabbing: cursor,
            custom: cursor,
          },
        };
        break;
      }

      case "ani": {
        return {
          success: false,
          error: ".ani (animated cursor) import is not supported yet.",
        };
      }

      default:
        return {
          success: false,
          error: `Unsupported format: .${ext}`,
        };
    }

    if (pack) {
      addUserPack(pack);
      return {
        success: true,
        pack,
        warnings: warnings.length > 0 ? warnings : undefined,
      };
    }

    return {
      success: false,
      error: "Failed to import cursor pack.",
    };
  } catch (e) {
    return {
      success: false,
      error: e instanceof Error ? e.message : "Unknown import error",
    };
  }
}

/**
 * Quick check if a file looks like a valid cursor pack.
 */
export function isCursorPackFile(file: File): boolean {
  const ext = file.name.split(".").pop()?.toLowerCase();
  return ext ? [ "json", "zip", "cur", "ani" ].includes(ext) : false;
}

/**
 * Get a preview SVG for a cursor pack to show in the gallery.
 */
export function getCursorPackPreviewSvg(pack: CursorPack): string {
  const defaultCursor = pack.cursors.default;
  if (defaultCursor?.svg) {
    return defaultCursor.svg;
  }
  return "";
}

/**
 * Convert cursor pack cursors to data URLs for CSS cursor usage.
 */
export function packCursorsToDataUrls(
  pack: CursorPack
): Partial<Record<CursorType, string>> {
  const urls: Partial<Record<CursorType, string>> = {};
  for (const [type, cursor] of Object.entries(pack.cursors)) {
    if (cursor.svg) {
      urls[type as CursorType] = svgToCursorDataUrl(cursor.svg);
    }
  }
  return urls;
}
