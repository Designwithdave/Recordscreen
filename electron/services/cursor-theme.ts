/**
 * Cursor Theme Service — Electron Main Process
 *
 * Handles Windows cursor modification via registry I/O and .cur file generation.
 *
 * Windows cursor scheme is stored in:
 *   HKEY_CURRENT_USER\Control Panel\Cursors
 *
 * Each cursor role (Arrow, Hand, Wait, etc.) is a REG_EXPAND_SZ value
 * pointing to a .cur or .ani file path. The (Default) value is the scheme name.
 *
 * Architecture:
 *   1. captureScheme() — reads current registry values → backup object
 *   2. applyScheme() — generates .cur files from SVGs → writes registry → notifies Windows
 *   3. restoreScheme() — writes backup values → notifies Windows
 *   4. applySingleCursor() — instant preview for one cursor role
 *
 * .cur file format (minimal static cursor):
 *   - ICONDIR header (6 bytes: reserved, type=2 for cursor, count=1)
 *   - ICONDIRENTRY (16 bytes: w, h*2, palette, hotspotX, hotspotY, size, offset=22)
 *   - BITMAPINFOHEADER (40 bytes)
 *   - XOR mask (bgra pixels, bottom-up)
 *   - AND mask (1 bit per pixel, row-aligned to 4 bytes)
 *
 * SVG → .cur pipeline:
 *   nativeImage.createFromDataURL(svgDataUrl) → PNG buffer →
 *   sharp or manual PNG decode → RGBA pixels → .cur binary
 *
 * For simplicity, we use Electron's nativeImage to rasterize SVGs at 32x32,
 * extract raw RGBA pixels, and write the .cur file.
 */

import { nativeImage, type NativeImage } from "electron";
import { execFile, execFileSync } from "child_process";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import {
  renderArrow, renderPointer,
  parseHexColor, type CursorTypeName, type RasterizedCursor,
  type CursorRasterOptions as CursorAssetRasterOptions,
  CURSOR_RENDERERS,
} from "./cursorRasterizer";

const CURSOR_REG_PATH = "HKCU\\Control Panel\\Cursors";

const RECOVERY_DIRNAME = "screenrec-recovery";
const CURSOR_SESSION_FILENAME = "cursor-session.json";
const CURSOR_BACKUP_FILENAME = "cursor-backup.json";

interface CursorSchemeSnapshot {
  schemeName: string;
  values: Record<string, string>;
  timestamp: number;
}

interface CursorAsset {
  svg: string;
  width: number;
  height: number;
  hotspotX: number;
  hotspotY: number;
}

interface CursorPackAssets {
  [role: string]: CursorAsset;
}

// Windows registry cursor role names
const CURSOR_ROLE_MAP: Record<string, string> = {
  default: "Arrow",
  pointer: "Hand",
  text: "IBeam",
  crosshair: "Crosshair",
  wait: "Wait",
  move: "SizeAll",
  "resize-ns": "SizeNS",
  "resize-ew": "SizeWE",
  "resize-nesw": "SizeNESW",
  "resize-nwse": "SizeNWSE",
  "not-allowed": "No",
  help: "Help",
  progress: "AppStarting",
  "zoom-in": "Crosshair",
  "zoom-out": "Crosshair",
  grab: "Hand",
  grabbing: "Hand",
  custom: "Arrow",
};

/* ── Registry I/O ─────────────────────────────────────────────────────────── */

function execReg(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "reg.exe",
      args,
      { windowsHide: true, timeout: 10_000, encoding: "utf8" },
      (err, stdout) => {
        if (err) {
          reject(new Error(`reg.exe ${args.join(" ")} failed: ${err.message}`));
          return;
        }
        // Strip UTF-8 BOM if present (some reg.exe versions emit it)
        // eslint-disable-next-line no-control-regex
        const clean = stdout.replace(/^\uFEFF/, "").replace(/^\x00/, "");
        resolve(clean);
      }
    );
  });
}

/**
 * Read the current cursor scheme from the Windows registry.
 * Returns a snapshot of all cursor role → file path mappings.
 */
async function captureScheme(): Promise<CursorSchemeSnapshot> {
  console.log("[CursorTheme] Capturing current cursor scheme from registry...");

  const snapshot: CursorSchemeSnapshot = {
    schemeName: "",
    values: {},
    timestamp: Date.now(),
  };

  try {
    const raw = await execReg(["query", CURSOR_REG_PATH, "/s"]);
    const lines = raw.split(/\r?\n/);

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      // Parse (Default) -> scheme name
      const defaultMatch = trimmed.match(
        /^\s*\(Default\)\s+REG_(?:EXPAND_)?SZ\s+(.*)/
      );
      if (defaultMatch) {
        snapshot.schemeName = defaultMatch[1].trim();
        continue;
      }

      // Parse named values
      const namedMatch = trimmed.match(
        /^\s*(\S+)\s+REG_(?:EXPAND_)?SZ\s+(.*)/
      );
      if (namedMatch) {
        const valueName = namedMatch[1].trim();
        const valueData = namedMatch[2].trim();
        if (valueName && valueData) {
          snapshot.values[valueName] = valueData;
        }
      }
    }

    console.log(
      `[CursorTheme] Captured scheme "${snapshot.schemeName}" with ${Object.keys(snapshot.values).length} cursor values`
    );
    return snapshot;
  } catch (e) {
    console.error("[CursorTheme] Failed to capture scheme:", e);
    throw e;
  }
}

/**
 * Write cursor scheme values to the registry.
 */
async function writeSchemeValues(values: Record<string, string>): Promise<void> {
  for (const [name, filePath] of Object.entries(values)) {
    await execReg([
      "add",
      CURSOR_REG_PATH,
      "/v",
      name,
      "/t",
      "REG_EXPAND_SZ",
      "/d",
      filePath,
      "/f",
    ]);
  }

  console.log(
    `[CursorTheme] Wrote ${Object.entries(values).length} registry values`
  );
}

/**
 * PowerShell one-liner that calls SystemParametersInfo(SPI_SETCURSORS) so
 * Windows reloads every cursor role from the registry. Shared by the async and
 * sync notify/restore paths so the two cannot drift.
 */
const SPI_SETCURSORS_PS =
  'Add-Type -Name Win32 -Namespace CursorTheme -MemberDefinition \'[DllImport("user32.dll")]public static extern bool SystemParametersInfo(uint uAction, uint uParam, IntPtr lpvParam, uint fuWinIni);\'; ' +
  "$SPI_SETCURSORS = 0x0057; " +
  "$SPIF_SENDCHANGE = 0x0002; " +
  "[CursorTheme.Win32]::SystemParametersInfo($SPI_SETCURSORS, 0, [IntPtr]::Zero, $SPIF_SENDCHANGE)";

/**
 * Notify Windows to reload the cursor scheme.
 * Uses SystemParametersInfo(SPI_SETCURSORS) via a small PowerShell snippet.
 *
 * Rejects if the PowerShell call fails, so callers can detect and handle
 * failures rather than silently accepting a non-updated cursor.
 */
function notifyWindowsCursorChange(): Promise<void> {
  return new Promise((resolve, reject) => {
    const psCmd = SPI_SETCURSORS_PS;

    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psCmd],
      { windowsHide: true, timeout: 10_000 },
      (err, stdout, stderr) => {
        if (err) {
          const msg = stderr?.trim() || err.message;
          console.error(`[CursorTheme] Failed to notify Windows of cursor change: ${msg}`);
          reject(new Error(`Windows cursor refresh failed: ${msg}`));
          return;
        }
        console.log("[CursorTheme] Windows notified of cursor change");
        resolve();
      }
    );
  });
}

/* ── .cur File Generation ─────────────────────────────────────────────────── */

function rgbaToCur(
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
  hotspotX: number,
  hotspotY: number
): Buffer {
  // .cur uses .ico format with type=2 instead of type=1 in the header
  const numPixels = width * height;
  const xorSize = numPixels * 4; // 32-bit BGRA
  const andRowBytes = Math.ceil(width / 8);
  const andSize = andRowBytes * height;
  const dataOffset = 6 + 16; // ICONDIR(6) + ICONDIRENTRY(16): bitmap starts right after
  const fileSize = dataOffset + 40 + xorSize + andSize;

  const buf = Buffer.alloc(fileSize);
  let off = 0;

  // ICONDIR
  buf.writeUInt16LE(0, off); off += 2; // reserved
  buf.writeUInt16LE(2, off); off += 2; // type 2 = cursor
  buf.writeUInt16LE(1, off); off += 2; // count = 1 image

  // ICONDIRENTRY
  const h = height >= 256 ? 0 : height; // 0 means 256
  buf.writeUInt8(h, off); off += 1; // width
  buf.writeUInt8(h, off); off += 1; // height (same as width for square cursors, but .cur allows rectangle)
  buf.writeUInt8(0, off); off += 1; // palette colors
  buf.writeUInt8(0, off); off += 1; // reserved
  buf.writeUInt16LE(hotspotX, off); off += 2; // hotspot X
  buf.writeUInt16LE(hotspotY, off); off += 2; // hotspot Y
  buf.writeUInt32LE(xorSize + andSize, off); off += 4; // data size
  buf.writeUInt32LE(dataOffset, off); off += 4; // data offset

  // BITMAPINFOHEADER
  buf.writeUInt32LE(40, off); off += 4; // biSize
  buf.writeInt32LE(width, off); off += 4; // biWidth
  buf.writeInt32LE(height * 2, off); off += 4; // biHeight (doubled for XOR+AND)
  buf.writeUInt16LE(1, off); off += 2; // biPlanes
  buf.writeUInt16LE(32, off); off += 2; // biBitCount
  buf.writeUInt32LE(0, off); off += 4; // biCompression (BI_RGB)
  buf.writeUInt32LE(xorSize, off); off += 4; // biSizeImage
  buf.writeInt32LE(0, off); off += 4; // biXPelsPerMeter
  buf.writeInt32LE(0, off); off += 4; // biYPelsPerMeter
  buf.writeUInt32LE(0, off); off += 4; // biClrUsed
  buf.writeUInt32LE(0, off); off += 4; // biClrImportant

  // XOR mask (bottom-up BGRA → top-down RGBA conversion)
  for (let row = height - 1; row >= 0; row--) {
    const srcRowStart = row * width * 4;
    for (let col = 0; col < width; col++) {
      const srcIdx = srcRowStart + col * 4;
      const dstIdx = off + (height - 1 - row) * width * 4 + col * 4;
      buf[dstIdx] = rgba[srcIdx + 2];     // B ← R
      buf[dstIdx + 1] = rgba[srcIdx + 1]; // G ← G
      buf[dstIdx + 2] = rgba[srcIdx];     // R ← B
      buf[dstIdx + 3] = rgba[srcIdx + 3]; // A
    }
  }
  off += xorSize;

  // AND mask (1 = transparent, 0 = opaque for pixels with alpha>128)
  for (let row = height - 1; row >= 0; row--) {
    let andByte = 0;
    let bitPos = 0;
    for (let col = 0; col < width; col++) {
      const srcIdx = row * width * 4 + col * 4;
      const alpha = rgba[srcIdx + 3];
      if (alpha <= 128) {
        andByte |= 1 << (7 - bitPos);
      }
      bitPos++;
      if (bitPos === 8 || col === width - 1) {
        buf[off] = andByte;
        off++;
        andByte = 0;
        bitPos = 0;
      }
    }
  }

  return buf;
}

/**
 * Extract fill and stroke colors from an SVG string.
 * Handles both hex (#FFEB3B) and named colors.
 */
/**
 * Pull the two dominant colours out of a cursor SVG.
 *
 * Two shapes of SVG reach here and they disagree about which attribute carries
 * the ink:
 *  - `cursorPack.ts`'s `arrowCursor` / `pointerCursor` emit both `fill=` and
 *    `stroke=` on the same element.
 *  - `textCursor` and most imported artwork emit **only** `fill=`, even though
 *    the value interpolated into it is the shape's stroke colour.
 *
 * Every renderer in `cursorRasterizer.ts` draws from `strokeR/G/B/A`, so an SVG
 * with no `stroke=` used to fall back to `#000000` — which is why every pack's
 * I-beam rendered black, and `creator`'s white I-beam was invisible on a light
 * background.
 *
 * `fill="none"` / `fill="transparent"` are placeholders, not ink, so they are
 * skipped when looking for a fill worth promoting to stroke.
 */
function extractSvgColors(svg: string): { fill: string; stroke: string; hasShadow: boolean } {
  const fillMatches = svg.match(/fill="([^"]*)"/g) ?? [];
  const strokeMatches = svg.match(/stroke="([^"]*)"/g) ?? [];

  const unquote = (match: string): string => match.slice(match.indexOf('"') + 1, -1);

  const strokeAttr = strokeMatches.length > 0 ? unquote(strokeMatches[0]!) : null;

  const fills = fillMatches.map(unquote);
  // First fill that is actually a colour — `none` is how the crosshair and
  // hourglass helpers mark their ring outlines.
  const firstSolidFill = fills.find((f) => f !== "none" && f !== "transparent") ?? null;

  return {
    fill: firstSolidFill ?? "#FFFFFF",
    stroke: strokeAttr ?? firstSolidFill ?? "#000000",
    hasShadow: svg.includes("filter") || svg.includes("feDropShadow"),
  };
}

/**
 * Resolve a role to its shape via `CURSOR_RENDERERS`, the single dispatch
 * table in `cursorRasterizer.ts`.
 *
 * `zoom-in` / `zoom-out` need a sign argument and so are handled by the caller.
 * Anything genuinely unknown degrades to the arrow — but it is logged, because a
 * silent arrow for a role the pack actually supplied is indistinguishable from
 * "the pack did not apply".
 */
function renderByRole(
  role: string,
  opts: CursorAssetRasterOptions,
  shadow: boolean
): RasterizedCursor {
  const renderers = CURSOR_RENDERERS as Record<
    string,
    ((o: CursorAssetRasterOptions, s?: boolean) => RasterizedCursor) | undefined
  >;
  const render = renderers[role];
  if (!render) {
    console.warn(`[CursorTheme] No renderer for role "${role}" — falling back to the arrow shape`);
    return renderArrow(opts, shadow);
  }
  return render(opts, shadow);
}

/**
 * Edge length, in pixels, of every generated `.cur`.
 *
 * Deliberately fixed at 32 — the size of Windows' own arrow. Windows applies
 * its own DPI and pointer-size scaling to a `.cur`, so pre-scaling here would
 * double up and make the installed cursor oversized at high DPI. The Cursor
 * workspace's size control drives the *composited* cursor (the one baked into
 * the recording via `cursorSize`), not this one.
 */
const CUR_SIZE_PX = 32;

/**
 * Rasterize a cursor asset to a .cur file buffer.
 *
 * Two paths:
 *   1. Image-based SVGs (containing <image href="data:image/png;base64,...">) →
 *      extracted PNG data URL → nativeImage resize → raw bitmap → .cur
 *   2. Vector/path-based SVGs → extract fill/stroke colors → hardcoded shape renderer
 *
 * When a pack ships embedded artwork and path 1 fails, this silently substitutes
 * the generic shape for that role, which looks like "my cursor pack did not
 * apply". `substituted` lets callers count and report that instead.
 *
 * @param role - cursor type name (default, pointer, text, crosshair, wait, move, etc.)
 * @param asset - cursor asset with SVG string
 */
/**
 * Rasterize a cursor asset to a .cur file buffer.
 *
 * Two paths:
 *   1. Image-based SVGs (containing <image href="data:image/png;base64,...">) →
 *      extracted PNG data URL → nativeImage resize → raw bitmap → .cur
 *   2. Vector/path-based SVGs → extract fill/stroke colors → hardcoded shape renderer
 *
 * When a pack ships embedded artwork and path 1 fails, this silently substitutes
 * the generic shape for that role, which looks like "my cursor pack did not
 * apply". `substituted` lets callers count and report that instead.
 *
 * @param role - cursor type name (default, pointer, text, crosshair, wait, move, etc.)
 * @param asset - cursor asset with SVG string
 */
/**
 * Rasterize a cursor asset to a .cur file buffer.
 *
 * Two paths:
 *   1. Image-based SVGs (containing <image href="data:image/png;base64,...">) →
 *      extracted PNG data URL → nativeImage resize → raw bitmap → .cur
 *   2. Vector/path-based SVGs → extract fill/stroke colors → hardcoded shape renderer
 *
 * When a pack ships embedded artwork and path 1 fails, this silently substitutes
 * the generic shape for that role, which looks like "my cursor pack did not
 * apply". `substituted` lets callers count and report that instead.
 *
 * @param role - cursor type name (default, pointer, text, crosshair, wait, move, etc.)
 * @param asset - cursor asset with SVG string
 */
function assetToCur(role: string, asset: CursorAsset): { buf: Buffer; substituted: boolean } {
const targetSize = CUR_SIZE_PX;

    // ── Path 1: Image-based (raster) cursor ──
  const imageDataUrl = extractImageDataUrl(asset.svg);
  if (imageDataUrl) {
    try {
      const raster = rasterizeImageCursor(
        imageDataUrl,
        targetSize,
        asset.hotspotX ?? 0,
        asset.hotspotY ?? 0
      );
      return {
        buf: rgbaToCur(targetSize, targetSize, raster.pixels, raster.hotspotPxX, raster.hotspotPxY),
        substituted: false,
      };
    } catch (e) {
      console.warn("Image cursor rasterization failed, falling back to shape renderer:", e);
      // Fall through to shape renderer, but remember that we degraded.
    }
  }

  // ── Path 2: Vector/path-based cursor ──
  const colors = extractSvgColors(asset.svg);
  const fill = parseHexColor(colors.fill);
  const stroke = parseHexColor(colors.stroke);

  const defaultHotspot = (role === "default" || role === "pointer" || role === "help" || role === "progress" || role === "custom") ? 0 : 0.5;
  const hotspotX = asset.hotspotX ?? defaultHotspot;
  const hotspotY = asset.hotspotY ?? defaultHotspot;

  const opts = {
    width: targetSize,
    height: targetSize,
    fillR: fill.r, fillG: fill.g, fillB: fill.b, fillA: fill.a,
    strokeR: stroke.r, strokeG: stroke.g, strokeB: stroke.b, strokeA: stroke.a,
    strokeWidth: 1.2 * (targetSize / 24),
    hotspotX,
    hotspotY,
  };

  let raster: RasterizedCursor;
  switch (role as CursorTypeName) {
    // Only the arrow and the pointer honour the SVG's own drop shadow; the rest
    // draw from their geometry.
    case "default":
    case "custom":
      raster = renderArrow(opts, colors.hasShadow);
      break;
    case "pointer":
      raster = renderPointer(opts, colors.hasShadow);
      break;
    default:
      // Every other role — text, crosshair, wait, move, the resizes, the
      // not-allowed disc, help, progress, the magnifiers, grab/grabbing —
      // resolves through the single dispatch table. The previous switch listed
      // seven of these as `case` arms that all fell through to `renderArrow`,
      // which is why those roles installed as a plain arrow.
      raster = renderByRole(role, opts, colors.hasShadow);
      break;
  }

  return {
    buf: rgbaToCur(targetSize, targetSize, raster.pixels, raster.hotspotPxX, raster.hotspotPxY),
    substituted: imageDataUrl !== null,
  };
}

/**
 * Extract a PNG data URL from an image-based SVG.
 * Looks for <image href="data:image/png;base64,..."> inside the SVG.
 */
function extractImageDataUrl(svg: string): string | null {
  const match = svg.match(/<image\s[^>]*href=["'](data:image\/[^"']+)["']/);
  return match ? match[1] : null;
}

/**
 * Rasterize a PNG image to a 32×32 cursor pixel grid using Electron's nativeImage.
 */
/**
 * Rasterize a PNG image to a 32×32 cursor pixel grid using Electron's nativeImage.
 *
 * `hotspotX/Y` are 0..1 fractions of the artwork (see the unit note in
 * cursorNormalizer.ts) and are mapped through the same scale and centring
 * offset as the pixels.
 *
 * Throws when the image cannot be decoded. A decode failure previously fell
 * through the arithmetic as `0/0 → NaN`, so both copy loops were skipped and the
 * caller happily wrote a structurally valid but fully transparent `.cur` — the
 * user saw an invisible cursor and the IPC still reported `ok: true`.
 */
function rasterizeImageCursor(
  dataUrl: string,
  targetSize: number,
  hotspotX: number,
  hotspotY: number
): RasterizedCursor {
  // Decode PNG via Electron nativeImage
  const img = nativeImage.createFromDataURL(dataUrl);
  if (img.isEmpty()) {
    throw new Error("nativeImage could not decode the embedded PNG (isEmpty)");
  }
  const origW = img.getSize().width;
  const origH = img.getSize().height;
  if (origW <= 0 || origH <= 0) {
    throw new Error(`decoded PNG has a zero dimension (${origW}x${origH})`);
  }

  // Scale to fit target canvas, preserving aspect ratio
  const scale = Math.min(targetSize / origW, targetSize / origH);
  const newW = Math.max(1, Math.round(origW * scale));
  const newH = Math.max(1, Math.round(origH * scale));

  const resized = img.resize({ width: newW, height: newH });

  // Create a blank target canvas
  const targetBgra = Buffer.alloc(targetSize * targetSize * 4, 0);

  // Get resized bitmap (BGRA format from Electron)
  const srcBitmap = resized.toBitmap();

  // Center the resized image in the target canvas
  const offsetX = Math.round((targetSize - newW) / 2);
  const offsetY = Math.round((targetSize - newH) / 2);

  for (let row = 0; row < newH; row++) {
    const srcRowStart = row * newW * 4;
    const dstRowStart = ((offsetY + row) * targetSize + offsetX) * 4;
    for (let col = 0; col < newW; col++) {
      const srcIdx = srcRowStart + col * 4;
      const dstIdx = dstRowStart + col * 4;
      targetBgra[dstIdx] = srcBitmap[srcIdx];
      targetBgra[dstIdx + 1] = srcBitmap[srcIdx + 1];
      targetBgra[dstIdx + 2] = srcBitmap[srcIdx + 2];
      targetBgra[dstIdx + 3] = srcBitmap[srcIdx + 3];
    }
  }

  // Convert premultiplied BGRA → straight RGBA.
  //
  // `nativeImage.toBitmap()` hands back premultiplied alpha. Swapping the
  // channels alone leaves `rgb` scaled by `a/255`, so a white edge at 50%
  // coverage stays at 128 and Windows composites it as mid-grey instead of
  // white — a dirty halo around every antialiased curve and diagonal, which is
  // most of a cursor's visible area.
  const rgba = new Uint8ClampedArray(targetSize * targetSize * 4);
  for (let i = 0; i < targetSize * targetSize; i++) {
    const src = i * 4;
    const a = targetBgra[src + 3];
    if (a === 0) {
      // Fully transparent: colour is meaningless, and leaving it non-zero would
      // bleed into neighbours under the AND mask.
      rgba[src] = 0;
      rgba[src + 1] = 0;
      rgba[src + 2] = 0;
      rgba[src + 3] = 0;
      continue;
    }
    if (a === 255) {
      rgba[src] = targetBgra[src + 2];
      rgba[src + 1] = targetBgra[src + 1];
      rgba[src + 2] = targetBgra[src];
      rgba[src + 3] = 255;
      continue;
    }
    // Un-premultiply: straight = premultiplied * 255 / alpha. Round-to-nearest
    // keeps a 50%-covered white at 255 rather than 254.
    const inv = 255 / a;
    rgba[src] = Math.round(targetBgra[src + 2] * inv);
    rgba[src + 1] = Math.round(targetBgra[src + 1] * inv);
    rgba[src + 2] = Math.round(targetBgra[src] * inv);
    rgba[src + 3] = a;
  }

  // Hotspot: `hotspotX/Y` is a 0..1 fraction of the artwork, so it has to travel
  // through the same scale and centring offset as the pixels. The previous code
  // divided by `max(assetWidth, assetHeight)` — a different denominator from the
  // `min()` the image used, and it ignored the letterbox offset entirely. For
  // 128×64 artwork in a 32px target that put the hotspot at row 0 while the art
  // started at row 8: a quarter-cursor misalignment.
  //
  // `assetWidth/assetHeight` describe the authored asset; `origW/origH` are what
  // the decoder actually produced. When those disagree (an imported pack that
  // declares 24×24 but embeds a 128×64 PNG) the decoded size is the one the
  // pixels were scaled from, so the hotspot has to agree with it.
  const pxHotspotX = Math.round(offsetX + hotspotX * origW * scale);
  const pxHotspotY = Math.round(offsetY + hotspotY * origH * scale);

  return {
    pixels: rgba,
    hotspotPxX: Math.max(0, Math.min(targetSize - 1, pxHotspotX)),
    hotspotPxY: Math.max(0, Math.min(targetSize - 1, pxHotspotY)),
    width: targetSize,
    height: targetSize,
  };
}

/**
 * Legacy fallback — kept as alias to assetToCur.
 */
function svgToCur(asset: CursorAsset): Buffer {
  // Determine role from the asset context — caller must provide role
  // For the legacy path without role info, attempt basic rendering
  const colors = extractSvgColors(asset.svg);
  const fill = parseHexColor(colors.fill);
  const stroke = parseHexColor(colors.stroke);
  const opts = {
    width: 32, height: 32,
    fillR: fill.r, fillG: fill.g, fillB: fill.b, fillA: fill.a,
    strokeR: stroke.r, strokeG: stroke.g, strokeB: stroke.b, strokeA: stroke.a,
    strokeWidth: 1.2 * (32 / 24),
    hotspotX: asset.hotspotX ?? 0,
    hotspotY: asset.hotspotY ?? 0,
  };
  const raster = renderArrow(opts, colors.hasShadow);
  return rgbaToCur(32, 32, raster.pixels, raster.hotspotPxX, raster.hotspotPxY);
}

/* ── Recovery / Disk Backup ────────────────────────────────────────────────── */

function getRecoveryDir(): string {
  const dir = path.join(
    process.env.TEMP || process.env.TMP || os.tmpdir(),
    RECOVERY_DIRNAME
  );
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getCursorSessionPath(): string {
  return path.join(getRecoveryDir(), CURSOR_SESSION_FILENAME);
}

function getCursorBackupPath(): string {
  return path.join(getRecoveryDir(), CURSOR_BACKUP_FILENAME);
}

interface CursorSessionState {
  recording: boolean;
  theme: string;
  backupExists: boolean;
}

function writeCursorSession(state: CursorSessionState): void {
  try {
    const filePath = getCursorSessionPath();
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), "utf-8");
    console.log("[CursorTheme] [SESSION] Wrote cursor-session.json:", JSON.stringify(state));
  } catch (e) {
    console.warn("[CursorTheme] [SESSION] Failed to write cursor-session.json:", e);
  }
}

function readCursorSession(): CursorSessionState | null {
  try {
    const filePath = getCursorSessionPath();
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw) as CursorSessionState;
    if (!parsed || typeof parsed.recording !== "boolean") return null;
    return parsed;
  } catch {
    return null;
  }
}

function deleteCursorSession(): void {
  try {
    const filePath = getCursorSessionPath();
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      console.log("[CursorTheme] [SESSION] Deleted cursor-session.json");
    }
  } catch (e) {
    console.warn("[CursorTheme] [SESSION] Failed to delete cursor-session.json:", e);
  }
}

function persistBackupToDisk(backup: CursorSchemeSnapshot): void {
  try {
    const filePath = getCursorBackupPath();
    fs.writeFileSync(filePath, JSON.stringify(backup, null, 2), "utf-8");
    console.log(`[CursorTheme] [BACKUP] Persisted ${Object.keys(backup.values).length} cursor values to disk`);
  } catch (e) {
    console.warn("[CursorTheme] [BACKUP] Failed to persist backup to disk:", e);
  }
}

function loadBackupFromDisk(): CursorSchemeSnapshot | null {
  try {
    const filePath = getCursorBackupPath();
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw) as CursorSchemeSnapshot;
    if (!parsed || !parsed.values || typeof parsed.timestamp !== "number") return null;
    console.log(`[CursorTheme] [BACKUP] Loaded ${Object.keys(parsed.values).length} cursor values from disk`);
    return parsed;
  } catch (e) {
    console.warn("[CursorTheme] [BACKUP] Failed to load backup from disk:", e);
    return null;
  }
}

function deleteBackupFromDisk(): void {
  try {
    const filePath = getCursorBackupPath();
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      console.log("[CursorTheme] [BACKUP] Deleted cursor backup from disk");
    }
  } catch (e) {
    console.warn("[CursorTheme] [BACKUP] Failed to delete backup from disk:", e);
  }
}

/* ── Public API ───────────────────────────────────────────────────────────── */

let _backup: CursorSchemeSnapshot | null = null;
let _tempDir: string | null = null;

/**
 * Create (or reuse) the temp directory that holds generated `.cur` files.
 *
 * The name is deliberately *not* timestamped. With `Date.now()` in the name,
 * `fs.existsSync(_tempDir)` almost never matched after the first call, so every
 * re-entry produced a fresh directory and orphans piled up — and the orphan was
 * only removed by a restore that a crash would never reach.
 */
function ensureTempDir(): string {
  if (!_tempDir || !fs.existsSync(_tempDir)) {
    _tempDir = path.join(
      process.env.TEMP || process.env.TMP || os.tmpdir(),
      "screenrec-cursors"
    );
    fs.mkdirSync(_tempDir, { recursive: true });
    console.log("[CursorTheme] Temp cursor directory:", _tempDir);
  }
  return _tempDir;
}

function cleanupTempDir(): void {
  if (_tempDir && fs.existsSync(_tempDir)) {
    try {
      fs.rmSync(_tempDir, { recursive: true, force: true });
      console.log("[CursorTheme] Cleaned up temp cursor directory:", _tempDir);
    } catch (e) {
      console.warn("[CursorTheme] Failed to clean up temp dir:", e);
    }
    _tempDir = null;
  }
}

/**
 * Capture the current Windows cursor scheme as a backup.
 * Persists the backup to both memory and disk for crash recovery.
 */
export async function captureCursorScheme(): Promise<CursorSchemeSnapshot> {
  console.log("[CursorTheme] [CAPTURE] Reading current cursor scheme...");
  _backup = await captureScheme();
  persistBackupToDisk(_backup);
  console.log("[CursorTheme] [CAPTURE] ✅ Backup saved:", JSON.stringify({
    schemeName: _backup.schemeName,
    valueCount: Object.keys(_backup.values).length,
  }));
  return _backup;
}

/**
 * What actually happened when a theme was applied.
 *
 * `applyCursorTheme` used to return `void` and count its failures into locals
 * that were then discarded, so "17 of 17 roles written" and "2 of 17, the rest
 * silently skipped" were both reported to the renderer as `{ ok: true }`. Worse,
 * `writeSchemeValues` then wrote only the roles that succeeded — leaving Windows
 * with a *mix* of Screenrec cursors and the user's original scheme, which looks
 * exactly like "the cursor pack half worked".
 */
export interface CursorApplyReport {
  /** Roles whose `.cur` was generated and whose registry value was written. */
  applied: string[];
  /** Roles that produced no cursor at all. */
  failed: Array<{ role: string; error: string }>;
  /**
   * Roles whose embedded artwork could not be decoded, so the generic shape was
   * written instead. The cursor *is* visible, but it is not the pack's art.
   */
  substituted: string[];
  /** Roles dropped because another role already claimed the same registry value. */
  skippedAliases: Array<{ role: string; keptFor: string }>;
  /** Roles not present in `CURSOR_ROLE_MAP`. */
  unknownRoles: string[];
  /** Registry values written, keyed by Windows role name. */
  writtenValues: Record<string, string>;
}

/**
 * Apply a complete cursor theme to Windows.
 * @param assets - Map of cursor role → cursor asset (svg, size, hotspot)
 */
export async function applyCursorTheme(assets: CursorPackAssets): Promise<CursorApplyReport> {
  console.log("[CursorTheme] [APPLY] Applying cursor theme with", Object.keys(assets).length, "cursor types...");

  const dir = ensureTempDir();
  const newValues: Record<string, string> = {};

  const applied: string[] = [];
  const failed: Array<{ role: string; error: string }> = [];
  const substituted: string[] = [];
  const skippedAliases: Array<{ role: string; keptFor: string }> = [];
  const unknownRoles: string[] = [];
  // Several pack roles are aliases of the same Windows registry value
  // (`pointer`/`grab`/`grabbing` all → "Hand"). Without this, each alias wrote
  // the same `<regName>.cur` path and the last one in iteration order won —
  // which meant the four-way move arrow silently replaced the link cursor.
  const writtenRegNames = new Map<string, string>();

  try {
    for (const [role, asset] of Object.entries(assets)) {
      const regName = CURSOR_ROLE_MAP[role];
      if (!regName) {
        console.warn(`[CursorTheme] [APPLY] ⚠ Unknown cursor role: ${role}, skipping`);
        unknownRoles.push(role);
        continue;
      }

      const alreadyClaimedBy = writtenRegNames.get(regName);
      if (alreadyClaimedBy) {
        console.warn(
          `[CursorTheme] [APPLY] ⚠ Role "${role}" is an alias of "${regName}", already claimed by "${alreadyClaimedBy}" — keeping the first`
        );
        skippedAliases.push({ role, keptFor: alreadyClaimedBy });
        continue;
      }

      try {
        // Check if SVG is valid
        if (!asset?.svg || !asset.svg.includes("<svg")) {
          throw new Error("asset has no <svg> element");
        }

        // Generate .cur file
        const { buf: curBuf, substituted: wasSubstituted } = assetToCur(role, asset);
        if (wasSubstituted) {
          substituted.push(role);
          console.warn(
            `[CursorTheme] [APPLY] ⚠ Role "${role}" ships embedded artwork that could not be decoded — ` +
              "applied the generic shape instead"
          );
        }

        const curPath = path.join(dir, `${regName}.cur`);
        fs.writeFileSync(curPath, curBuf);
        writtenRegNames.set(regName, role);

        // Use absolute path with Windows backslashes for registry
        newValues[regName] = curPath;
        applied.push(role);
        console.log(`[CursorTheme] [APPLY] ✅ Generated: ${regName}.cur (${curBuf.length} bytes)`);
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        console.error(`[CursorTheme] [APPLY] ❌ Failed for role ${role}:`, e);
        failed.push({ role, error });
      }
    }

    const report: CursorApplyReport = {
      applied,
      failed,
      substituted,
      skippedAliases,
      unknownRoles,
      writtenValues: newValues,
    };

    if (applied.length === 0) {
      throw new Error(
        `No valid cursor assets to apply (${failed.length} failed, ${unknownRoles.length} unknown roles)`
      );
    }

    console.log(
      `[CursorTheme] [APPLY] Applied ${applied.length}/${Object.keys(assets).length} roles` +
        (failed.length > 0 ? `, ${failed.length} failed` : "") +
        (substituted.length > 0 ? `, ${substituted.length} substituted with generic shapes` : "") +
        (skippedAliases.length > 0 ? `, ${skippedAliases.length} skipped as aliases` : "")
    );

    // Write to registry
    await writeSchemeValues(newValues);

    // Notify Windows
    await notifyWindowsCursorChange();

    console.log("[CursorTheme] [APPLY] ✅ Theme applied successfully");
    return report;
  } finally {
    // The `.cur` files must outlive this call — Windows keeps reading them from
    // the registry paths we just wrote — so the directory is intentionally NOT
    // cleaned here. It is reclaimed by `cleanupTempDir` on restore, which is the
    // only point at which those paths are guaranteed to be unreferenced.
  }
}

/**
 * Restore the original (backed-up) cursor scheme.
 * Falls back to disk-persisted backup if in-memory backup is lost (crash recovery).
 *
 * If no backup is available, resets to Windows built-in default cursors
 * by writing standard aero cursor paths and broadcasting SPI_SETCURSORS.
 */
export async function restoreCursorScheme(): Promise<void> {
  console.log("[CursorTheme] [RESTORE] Restoring original cursor scheme...");

  const backup = _backup ?? loadBackupFromDisk();

  if (!backup || Object.keys(backup.values).length === 0) {
    console.warn("[CursorTheme] [RESTORE] No backup available — resetting to Windows defaults");
    await resetToWindowsDefaultCursors();
    return;
  }

  try {
    await writeSchemeValues(backup.values);
    await notifyWindowsCursorChange();
    console.log("[CursorTheme] [RESTORE] ✅ Original scheme restored");

    _backup = null;
    deleteBackupFromDisk();
    deleteCursorSession();
    cleanupTempDir();
  } catch (e) {
    console.error("[CursorTheme] [RESTORE] ❌ Restore failed:", e);
    throw e;
  }
}

/**
 * Synchronous variant of `restoreCursorScheme`.
 *
 * The async version shells out to `reg.exe` and PowerShell. That is correct for
 * the normal post-recording restore, but useless on `before-quit` /
 * `uncaughtException`, where the event loop is torn down before any of those
 * children can finish — the user's Windows cursor stayed replaced after exit.
 * `execFileSync` blocks instead, so the write actually lands before teardown.
 *
 * Best-effort per value: one bad path must not abort the rest of the restore.
 */
export function restoreCursorSchemeSync(): boolean {
  const backup = _backup ?? loadBackupFromDisk();

  if (!backup || Object.keys(backup.values).length === 0) {
    console.warn(
      "[CursorTheme] [RESTORE-SYNC] No backup available — leaving cursor scheme untouched"
    );
    return false;
  }

  let wroteAll = true;
  for (const [name, filePath] of Object.entries(backup.values)) {
    try {
      execFileSync(
        "reg.exe",
        ["add", CURSOR_REG_PATH, "/v", name, "/t", "REG_EXPAND_SZ", "/d", filePath, "/f"],
        { windowsHide: true, timeout: 10_000, encoding: "utf8" }
      );
    } catch (e) {
      wroteAll = false;
      console.error(`[CursorTheme] [RESTORE-SYNC] Failed to restore ${name}:`, e);
    }
  }

  if (!wroteAll) {
    console.error(
      "[CursorTheme] [RESTORE-SYNC] ❌ At least one registry value could not be restored — " +
        "keeping the backup on disk for the next launch"
    );
    return false;
  }

  try {
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", SPI_SETCURSORS_PS], {
      windowsHide: true,
      timeout: 10_000,
    });
  } catch (e) {
    // The registry values are written; Windows repaints cursors on the next
    // pointer move regardless, so this is not fatal.
    console.warn("[CursorTheme] [RESTORE-SYNC] SPI_SETCURSORS failed (values are written):", e);
  }

  console.log(
    `[CursorTheme] [RESTORE-SYNC] ✅ Restored "${backup.schemeName}" (${Object.keys(backup.values).length} values)`
  );

  _backup = null;
  deleteBackupFromDisk();
  deleteCursorSession();
  // The async twin does this too; omitting it here meant the *normal* exit path
  // (before-quit / window-all-closed / uncaughtException) left a temp directory
  // holding 17 `.cur` files behind on every single clean quit.
  cleanupTempDir();
  return true;
}

/**
 * Reset cursor scheme to Windows built-in default cursors.
 * Writes standard aero cursor paths to registry and broadcasts SPI_SETCURSORS.
 */
async function resetToWindowsDefaultCursors(): Promise<void> {
  const windir = process.env.SYSTEMROOT || "C:\\Windows";
  const defaults: Record<string, string> = {
    Arrow: `${windir}\\Cursors\\aero_arrow.cur`,
    Help: `${windir}\\Cursors\\aero_helpsel.cur`,
    AppStarting: `${windir}\\Cursors\\aero_working.cur`,
    Wait: `${windir}\\Cursors\\aero_busy.cur`,
    Crosshair: `${windir}\\Cursors\\cross.cur`,
    IBeam: `${windir}\\Cursors\\beam.cur`,
    NWPen: `${windir}\\Cursors\\pen.cur`,
    No: `${windir}\\Cursors\\aero_unavail.cur`,
    SizeNS: `${windir}\\Cursors\\aero_penvs.cur`,
    SizeWE: `${windir}\\Cursors\\aero_penh.cur`,
    SizeNWSE: `${windir}\\Cursors\\aero_pennwse.cur`,
    SizeNESW: `${windir}\\Cursors\\aero_penne.cur`,
    SizeAll: `${windir}\\Cursors\\move.cur`,
    UpArrow: `${windir}\\Cursors\\aero_up.cur`,
    Hand: `${windir}\\Cursors\\aero_link.cur`,
    Pin: `${windir}\\Cursors\\pin.cur`,
    Person: `${windir}\\Cursors\\person.cur`,
  };

  console.log("[CursorTheme] [RESET] Writing Windows default cursor paths to registry");

  // Write default registry values
  await writeSchemeValues(defaults);

  // Broadcast cursor change
  await notifyWindowsCursorChange();

  // Also try the more direct SPI_SETCURSORS approach as extra assurance
  const { execFile } = await import("child_process");
  await new Promise<void>((resolve) => {
    const psCode =
      'Add-Type -Name R -Namespace X -MemberDefinition \'[DllImport("user32.dll")]public static extern bool SystemParametersInfo(uint a,uint b,IntPtr c,uint d);\';' +
      '$SPI_SETCURSORS=0x0057; $SPIF_SENDCHANGE=0x0002;' +
      '$r=[X.R]::SystemParametersInfo($SPI_SETCURSORS,0,[IntPtr]::Zero,$SPIF_SENDCHANGE);';
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psCode],
      { windowsHide: true, timeout: 10_000 },
      () => resolve()
    );
  });

  _backup = null;
  deleteBackupFromDisk();
  deleteCursorSession();
  cleanupTempDir();
  console.log("[CursorTheme] [RESET] ✅ Windows default cursors restored");
}

/**
 * Apply a single cursor for instant preview.
 *
 * Throws on failure. The previous version caught everything, logged, and
 * returned normally, so the IPC layer reported `ok: true` for a preview that
 * never reached Windows — the gallery would show a pack as selected while the
 * cursor on screen never changed.
 */
export async function applySingleCursor(
  role: string,
  asset: CursorAsset
): Promise<void> {
  console.log(`[CursorTheme] [PREVIEW] Applying single cursor: ${role}`);

  const regName = CURSOR_ROLE_MAP[role];
  if (!regName) {
    throw new Error(`Unknown cursor role: ${role}`);
  }

  const dir = ensureTempDir();
  const { buf: curBuf, substituted } = assetToCur(role, asset);
  if (substituted) {
    console.warn(
      `[CursorTheme] [PREVIEW] ⚠ Role "${role}" ships embedded artwork that could not be decoded — ` +
        "applied the generic shape instead"
    );
  }
  const curPath = path.join(dir, `${regName}.cur`);
  fs.writeFileSync(curPath, curBuf);

  await execReg([
    "add",
    CURSOR_REG_PATH,
    "/v",
    regName,
    "/t",
    "REG_EXPAND_SZ",
    "/d",
    curPath,
    "/f",
  ]);

  // Propagates: a failed SPI_SETCURSORS means Windows has not reloaded the
  // scheme, so the preview did not take effect.
  await notifyWindowsCursorChange();

  console.log(`[CursorTheme] [PREVIEW] ✅ Applied ${regName}.cur (${curBuf.length} bytes)`);
}

/**
 * Check if we have a valid backup (for crash recovery).
 */
export function hasBackup(): boolean {
  if (_backup !== null && Object.keys(_backup.values).length > 0) return true;
  const diskBackup = loadBackupFromDisk();
  return diskBackup !== null && Object.keys(diskBackup.values).length > 0;
}

/**
 * Get the current backup (in-memory only).
 */
export function getBackup(): CursorSchemeSnapshot | null {
  return _backup;
}

/**
 * Write the cursor session recovery file.
 * This tracks the active recording state so crash recovery can run on startup.
 */
export function writeCursorSessionState(state: CursorSessionState): void {
  writeCursorSession(state);
}

/**
 * Read the cursor session recovery file.
 * Used on startup to detect unrecovered sessions.
 */
export function readCursorSessionState(): CursorSessionState | null {
  return readCursorSession();
}

/**
 * Delete the cursor session recovery file after successful restore.
 */
export function deleteCursorSessionState(): void {
  deleteCursorSession();
}

/**
 * Validate that all required cursor roles are present in the assets.
 * Returns { valid: boolean, missing: string[] }.
 */
export function validateThemeAssets(assets: Record<string, unknown>): { valid: boolean; missing: string[] } {
  const requiredRoles = ["default", "pointer", "text", "crosshair", "wait", "move", "resize-ns", "resize-ew"];
  const missing: string[] = [];

  for (const role of requiredRoles) {
    const regName = CURSOR_ROLE_MAP[role];
    if (!regName) {
      missing.push(role);
      continue;
    }
    const asset = assets[role] as Record<string, unknown> | undefined;
    if (!asset || !asset.svg || typeof asset.svg !== "string" || !(asset.svg as string).includes("<svg")) {
      missing.push(role);
    }
  }

  return { valid: missing.length === 0, missing };
}

/**
 * Attempt to recover from a crashed session on app startup.
 * Should be called BEFORE any UI loads.
 * Returns true if recovery was performed.
 */
export async function recoverFromCrashStartup(): Promise<boolean> {
  console.log("[CursorTheme] [STARTUP-RECOVERY] Checking for unfinished cursor session...");

  const session = readCursorSession();
  // The disk backup is the authoritative "we may have replaced the user's
  // cursor" signal: it is written by `captureCursorScheme` as soon as a theme
  // is previewed and is removed only on a successful restore. Gating solely on
  // `session.recording` missed the common case — the user clicked a pack,
  // then the app crashed — and left Windows showing a Screenrec cursor.
  const diskBackup = loadBackupFromDisk();
  const hasDiskBackup = diskBackup !== null && Object.keys(diskBackup.values).length > 0;

  if (!session && !hasDiskBackup) {
    console.log("[CursorTheme] [STARTUP-RECOVERY] No unfinished session detected");
    return false;
  }
  if (!session?.recording && hasDiskBackup) {
    console.log(
      "[CursorTheme] [STARTUP-RECOVERY] No active recording but a cursor backup exists on disk " +
        "(crash during preview?) — restoring"
    );
  }

  console.log(
    `[CursorTheme] [STARTUP-RECOVERY] Unfinished session found (theme: ${session?.theme ?? "unknown"}), restoring...`
  );

  const backup = diskBackup ?? (_backup as CursorSchemeSnapshot | null);
  if (backup && Object.keys(backup.values).length > 0) {
    try {
      await writeSchemeValues(backup.values);
      await notifyWindowsCursorChange();
      console.log("[CursorTheme] [STARTUP-RECOVERY] ✅ Backup-based restore succeeded");
      deleteBackupFromDisk();
      deleteCursorSession();
      cleanupTempDir();
      return true;
    } catch (e) {
      console.error("[CursorTheme] [STARTUP-RECOVERY] Backup restore failed:", e);
    }
  }

  // Fallback: no usable backup, so write the Windows stock scheme. This must be
  // `resetToWindowsDefaultCursors`, not the POC service's `restoreWindowsDefaults`
  // — that one only ever rewrites `Arrow` (from its own, always-null backup) and
  // then calls SPI_SETCURSORS, which *reloads the registry*, re-applying the
  // Screenrec temp paths it was meant to undo.
  console.log("[CursorTheme] [STARTUP-RECOVERY] No usable backup — resetting to Windows stock cursors...");
  try {
    await resetToWindowsDefaultCursors();
    console.log("[CursorTheme] [STARTUP-RECOVERY] ✅ Windows default scheme restored");
    deleteBackupFromDisk();
    deleteCursorSession();
    cleanupTempDir();
    return true;
  } catch (e) {
    console.error("[CursorTheme] [STARTUP-RECOVERY] ❌ All restore attempts failed:", e);
    return false;
  }
}
