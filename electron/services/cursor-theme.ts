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
import { execFile } from "child_process";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import {
  renderArrow, renderPointer, renderText, renderCrosshair,
  renderWait, renderMove, renderResizeNS, renderResizeEW,
  parseHexColor, type CursorTypeName, type RasterizedCursor,
} from "./cursorRasterizer";
import { restoreWindowsDefaults } from "./windowsCursorService";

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
 * Notify Windows to reload the cursor scheme.
 * Uses SystemParametersInfo(SPI_SETCURSORS) via a small PowerShell snippet.
 *
 * Rejects if the PowerShell call fails, so callers can detect and handle
 * failures rather than silently accepting a non-updated cursor.
 */
function notifyWindowsCursorChange(): Promise<void> {
  return new Promise((resolve, reject) => {
    const psCmd =
      'Add-Type -Name Win32 -Namespace CursorTheme -MemberDefinition \'[DllImport("user32.dll")]public static extern bool SystemParametersInfo(uint uAction, uint uParam, IntPtr lpvParam, uint fuWinIni);\'; ' +
      "$SPI_SETCURSORS = 0x0057; " +
      "$SPIF_SENDCHANGE = 0x0002; " +
      "[CursorTheme.Win32]::SystemParametersInfo($SPI_SETCURSORS, 0, [IntPtr]::Zero, $SPIF_SENDCHANGE)";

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
function extractSvgColors(svg: string): { fill: string; stroke: string; hasShadow: boolean } {
  const fillMatch = svg.match(/fill="([^"]+)"/);
  const strokeMatch = svg.match(/stroke="([^"]+)"/);
  const hasShadow = svg.includes("filter") || svg.includes("feDropShadow");
  return {
    fill: fillMatch ? fillMatch[1] : "#FFFFFF",
    stroke: strokeMatch ? strokeMatch[1] : "#000000",
    hasShadow,
  };
}

/**
 * Rasterize a cursor asset to a .cur file buffer.
 *
 * Two paths:
 *   1. Image-based SVGs (containing <image href="data:image/png;base64,...">) →
 *      extracted PNG data URL → nativeImage resize to 32×32 → raw bitmap → .cur
 *   2. Vector/path-based SVGs → extract fill/stroke colors → hardcoded shape renderer
 *
 * @param role - cursor type name (default, pointer, text, crosshair, wait, move, etc.)
 * @param asset - cursor asset with SVG string
 */
function assetToCur(role: string, asset: CursorAsset): Buffer {
  const targetSize = 32;

  // ── Path 1: Image-based (raster) cursor ──
  const imageDataUrl = extractImageDataUrl(asset.svg);
  if (imageDataUrl) {
    try {
      const assetW = asset.width || targetSize;
      const assetH = asset.height || targetSize;
      const raster = rasterizeImageCursor(imageDataUrl, targetSize, asset.hotspotX ?? 0, asset.hotspotY ?? 0, assetW, assetH);
      return rgbaToCur(targetSize, targetSize, raster.pixels, raster.hotspotPxX, raster.hotspotPxY);
    } catch (e) {
      console.warn("Image cursor rasterization failed, falling back to shape renderer:", e);
      // Fall through to shape renderer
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
    case "default":  raster = renderArrow(opts, colors.hasShadow); break;
    case "pointer":  raster = renderPointer(opts, colors.hasShadow); break;
    case "text":     raster = renderText(opts); break;
    case "crosshair":raster = renderCrosshair(opts); break;
    case "wait":     raster = renderWait(opts); break;
    case "move":     raster = renderMove(opts); break;
    case "resize-ns":raster = renderResizeNS(opts); break;
    case "resize-ew":raster = renderResizeEW(opts); break;
    case "resize-nesw":
    case "resize-nwse": raster = renderResizeEW(opts); break;
    case "not-allowed":
    case "help":
    case "progress":
    case "zoom-in":
    case "zoom-out":
    case "grab":
    case "grabbing":
    case "custom":
    default:         raster = renderArrow(opts, colors.hasShadow); break;
  }

  const scaledHotspotX = raster.hotspotPxX;
  const scaledHotspotY = raster.hotspotPxY;

  return rgbaToCur(targetSize, targetSize, raster.pixels, scaledHotspotX, scaledHotspotY);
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
function rasterizeImageCursor(
  dataUrl: string,
  targetSize: number,
  hotspotX: number,
  hotspotY: number,
  assetWidth: number,
  assetHeight: number
): RasterizedCursor {
  // Decode PNG via Electron nativeImage
  const img = nativeImage.createFromDataURL(dataUrl);
  const origW = img.getSize().width;
  const origH = img.getSize().height;

  // Scale to fit target canvas, preserving aspect ratio
  const scale = Math.min(targetSize / origW, targetSize / origH);
  const newW = Math.round(origW * scale);
  const newH = Math.round(origH * scale);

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

  // Convert BGRA → RGBA Uint8ClampedArray
  const rgba = new Uint8ClampedArray(targetSize * targetSize * 4);
  for (let i = 0; i < targetSize * targetSize; i++) {
    const bgraIdx = i * 4;
    rgba[bgraIdx] = targetBgra[bgraIdx + 2];
    rgba[bgraIdx + 1] = targetBgra[bgraIdx + 1];
    rgba[bgraIdx + 2] = targetBgra[bgraIdx];
    rgba[bgraIdx + 3] = targetBgra[bgraIdx + 3];
  }

  // Hotspot: map from asset-local coords to target canvas coords
  const assetToCanvasScale = targetSize / Math.max(assetWidth, assetHeight, 1);
  const pxHotspotX = Math.round(hotspotX * assetToCanvasScale);
  const pxHotspotY = Math.round(hotspotY * assetToCanvasScale);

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

function ensureTempDir(): string {
  if (!_tempDir || !fs.existsSync(_tempDir)) {
    _tempDir = path.join(
      process.env.TEMP || process.env.TMP || os.tmpdir(),
      "screenrec-cursors-" + Date.now()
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
 * Apply a complete cursor theme to Windows.
 * @param assets - Map of cursor role → cursor asset (svg, size, hotspot)
 */
export async function applyCursorTheme(assets: CursorPackAssets): Promise<void> {
  console.log("[CursorTheme] [APPLY] Applying cursor theme with", Object.keys(assets).length, "cursor types...");

  const dir = ensureTempDir();
  const newValues: Record<string, string> = {};

  let generatedCount = 0;
  let failedCount = 0;

  for (const [role, asset] of Object.entries(assets)) {
    const regName = CURSOR_ROLE_MAP[role];
    if (!regName) {
      console.warn(`[CursorTheme] [APPLY] ⚠ Unknown cursor role: ${role}, skipping`);
      continue;
    }

    try {
      // Check if SVG is valid
      if (!asset.svg || !asset.svg.includes("<svg")) {
        console.warn(`[CursorTheme] [APPLY] ⚠ Invalid SVG for role: ${role}, skipping`);
        failedCount++;
        continue;
      }

      // Generate .cur file
      const curBuf = assetToCur(role, asset);
      const curPath = path.join(dir, `${regName}.cur`);
      fs.writeFileSync(curPath, curBuf);

      // Use absolute path with Windows backslashes for registry
      newValues[regName] = curPath;
      generatedCount++;
      console.log(`[CursorTheme] [APPLY] ✅ Generated: ${regName}.cur (${curBuf.length} bytes)`);
    } catch (e) {
      console.error(`[CursorTheme] [APPLY] ❌ Failed for role ${role}:`, e);
      failedCount++;
    }
  }

  console.log(
    `[CursorTheme] [APPLY] Generated ${generatedCount} cursor files, ${failedCount} failures`
  );

  if (generatedCount === 0) {
    throw new Error("No valid cursor assets to apply");
  }

  // Write to registry
  await writeSchemeValues(newValues);

  // Notify Windows
  await notifyWindowsCursorChange();

  console.log("[CursorTheme] [APPLY] ✅ Theme applied successfully");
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
 * Does NOT backup the full scheme — caller must have already captured.
 */
export async function applySingleCursor(
  role: string,
  asset: CursorAsset
): Promise<void> {
  console.log(`[CursorTheme] [PREVIEW] Applying single cursor: ${role}`);

  const regName = CURSOR_ROLE_MAP[role];
  if (!regName) {
    console.warn(`[CursorTheme] [PREVIEW] ⚠ Unknown role: ${role}`);
    return;
  }

  try {
    const dir = ensureTempDir();
    const curBuf = assetToCur(role, asset);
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

    await notifyWindowsCursorChange();

    console.log(`[CursorTheme] [PREVIEW] ✅ Applied ${regName}.cur (${curBuf.length} bytes)`);
  } catch (e) {
    console.error(`[CursorTheme] [PREVIEW] ❌ Failed:`, e);
  }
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
  if (!session || !session.recording) {
    console.log("[CursorTheme] [STARTUP-RECOVERY] No unfinished session detected");
    return false;
  }

  console.log(`[CursorTheme] [STARTUP-RECOVERY] Unfinished session found (theme: ${session.theme}), restoring...`);

  const backup = loadBackupFromDisk();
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

  // Fallback: force Windows to reload its default cursor scheme
  console.log("[CursorTheme] [STARTUP-RECOVERY] Falling back to SPI_SETCURSORS...");
  try {
    await restoreWindowsDefaults();
    console.log("[CursorTheme] [STARTUP-RECOVERY] ✅ Default scheme restored via SPI_SETCURSORS");
    deleteBackupFromDisk();
    deleteCursorSession();
    cleanupTempDir();
    return true;
  } catch (e) {
    console.error("[CursorTheme] [STARTUP-RECOVERY] ❌ All restore attempts failed:", e);
    return false;
  }
}
