/**
 * Windows Cursor Service — REAL Win32 P/Invoke Proof-of-Concept
 *
 * Purpose: Prove Screenrec can change the actual Windows system cursor
 * using real Win32 APIs (LoadCursorFromFile, CopyCursor, SetSystemCursor).
 *
 * Previous approach (registry + SPI_SETCURSORS) did not reliably change
 * the on-screen cursor. This version uses direct Win32 handle manipulation.
 *
 * APIs used:
 *   LoadCursorFromFile  — loads .cur into memory → HCURSOR handle
 *   CopyCursor          — duplicates handle (SetSystemCursor destroys input)
 *   SetSystemCursor     — replaces system cursor (OCR_NORMAL = 32512)
 *   DestroyCursor       — releases cursor resource
 *   GetLastError        — captures Win32 error codes
 *   SystemParametersInfo — broadcasts cursor refresh
 *
 * No registry writes needed. Cursor change is immediate and session-only.
 */

import { execFile } from "child_process";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";

// ---------------------------------------------------------------------------
// .cur file generator (simple red arrow, 32×32)
// ---------------------------------------------------------------------------

function generateTestCursor(): Buffer {
  const w = 32;
  const h = 32;
  const numPixels = w * h;
  const xorSize = numPixels * 4;
  const andRowBytes = Math.ceil(w / 8);
  const andSize = andRowBytes * h;
  // dataOffset = ICONDIR(6) + ICONDIRENTRY(16) — the bitmap data
  // (BITMAPINFOHEADER + XOR + AND) starts right after the directory entry
  const dataOffset = 6 + 16;
  const fileSize = dataOffset + 40 + xorSize + andSize;
  const buf = Buffer.alloc(fileSize);
  let off = 0;

  buf.writeUInt16LE(0, off); off += 2;
  buf.writeUInt16LE(2, off); off += 2;
  buf.writeUInt16LE(1, off); off += 2;

  buf.writeUInt8(w, off); off += 1;
  buf.writeUInt8(h, off); off += 1;
  buf.writeUInt8(0, off); off += 1;
  buf.writeUInt8(0, off); off += 1;
  buf.writeUInt16LE(3, off); off += 2;
  buf.writeUInt16LE(1, off); off += 2;
  buf.writeUInt32LE(xorSize + andSize, off); off += 4;
  buf.writeUInt32LE(dataOffset, off); off += 4;

  buf.writeUInt32LE(40, off); off += 4;
  buf.writeInt32LE(w, off); off += 4;
  buf.writeInt32LE(h * 2, off); off += 4;
  buf.writeUInt16LE(1, off); off += 2;
  buf.writeUInt16LE(32, off); off += 2;
  buf.writeUInt32LE(0, off); off += 4;
  buf.writeUInt32LE(xorSize, off); off += 4;
  buf.writeInt32LE(0, off); off += 4;
  buf.writeInt32LE(0, off); off += 4;
  buf.writeUInt32LE(0, off); off += 4;
  buf.writeUInt32LE(0, off); off += 4;

  const xorStart = off;
  for (let row = h - 1; row >= 0; row--) {
    for (let col = 0; col < w; col++) {
      const dstRow = h - 1 - row;
      const dstIdx = xorStart + dstRow * w * 4 + col * 4;
      const inside = isArrowPixel(col, row);
      buf[dstIdx]     = inside ? 0x00 : 0x00;
      buf[dstIdx + 1] = inside ? 0x00 : 0x00;
      buf[dstIdx + 2] = inside ? 0xFF : 0x00;
      buf[dstIdx + 3] = inside ? 0xFF : 0x00;
    }
  }
  off += xorSize;

  for (let row = h - 1; row >= 0; row--) {
    let andByte = 0;
    let bitPos = 0;
    for (let col = 0; col < w; col++) {
      if (!isArrowPixel(col, row)) {
        andByte |= (1 << (7 - bitPos));
      }
      bitPos++;
      if (bitPos === 8 || col === w - 1) {
        buf[off] = andByte;
        off++;
        andByte = 0;
        bitPos = 0;
      }
    }
  }

  return buf;
}

function isArrowPixel(x: number, y: number): boolean {
  if (x >= 2 && x <= 5 && y >= 8 && y <= 24) return true;
  return pointInTriangle(x, y, 5, 2, 28, 15, 5, 28);
}

function pointInTriangle(
  px: number, py: number, ax: number, ay: number,
  bx: number, by: number, cx: number, cy: number
): boolean {
  const d1 = sign(px, py, ax, ay, bx, by);
  const d2 = sign(px, py, bx, by, cx, cy);
  const d3 = sign(px, py, cx, cy, ax, ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

function sign(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): number {
  return (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3);
}

// ---------------------------------------------------------------------------
// PowerShell P/Invoke bridge — single source for all Win32 calls
// ---------------------------------------------------------------------------

const OCR_NORMAL = 32512; // standard arrow cursor

interface Win32CursorResult {
  ok: boolean;
  error?: string;
  category?: string;
  diagnostics: {
    cursorFile: string;
    fileExists: boolean;
    fileSize: number;
    loadCursorHandle: string;
    loadCursorSuccess: boolean;
    loadLastError: number;
    copyCursorHandle: string;
    copyCursorSuccess: boolean;
    copyLastError: number;
    setSystemCursorSuccess: boolean;
    setSystemCursorLastError: number;
    refreshSuccess: boolean;
    refreshLastError: number;
  };
}

/**
 * Execute a PowerShell script that calls Win32 cursor APIs via P/Invoke.
 * The script outputs a JSON line with diagnostic results.
 */
function invokeWin32CursorPs(psCode: string): Promise<Win32CursorResult> {
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psCode],
      { windowsHide: true, timeout: 15_000, encoding: "utf8" },
      (err, stdout, stderr) => {
        const output = (stdout || "").trim();
        const errorOutput = (stderr || "").trim();

        // Try to extract JSON from stdout (skip any debug noise)
        const jsonMatch = output.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          try {
            const parsed = JSON.parse(jsonMatch[0]) as Win32CursorResult;
            resolve(parsed);
            return;
          } catch { /* fall through */ }
        }

        if (err) {
          reject(new Error(
            `PowerShell exit code ${(err as any).code}: ${errorOutput || err.message}`
          ));
          return;
        }

        reject(new Error(`PowerShell produced no valid JSON. Output: ${output || "(empty)"}`));
      }
    );
  });
}

// ---------------------------------------------------------------------------
// Service state
// ---------------------------------------------------------------------------

interface Backup {
  arrowPath: string;
}

let _backup: Backup | null = null;
let _cursorDir: string | null = null;

function getCursorDir(): string {
  if (!_cursorDir || !fs.existsSync(_cursorDir)) {
    _cursorDir = path.join(os.tmpdir(), "screenrec-poc-cursors");
    fs.mkdirSync(_cursorDir, { recursive: true });
  }
  return _cursorDir;
}

/**
 * Expand Windows environment variables in a path string.
 * %SystemRoot% → C:\Windows
 */
function expandEnvVars(filePath: string): string {
  if (!filePath) return filePath;
  return filePath.replace(/%([^%]+)%/g, (_match, name) => {
    return process.env[name] || `%${name}%`;
  });
}

// ---------------------------------------------------------------------------
// Registry helper
// ---------------------------------------------------------------------------

function execReg(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("reg.exe", args, { windowsHide: true, timeout: 10_000, encoding: "utf8" }, (err, stdout) => {
      if (err) { reject(new Error(`reg.exe ${args.join(" ")} failed: ${err.message}`)); return; }
      // eslint-disable-next-line no-control-regex
      resolve((stdout || "").replace(/^\uFEFF/, "").replace(/^\x00/, ""));
    });
  });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function testBackupCursor(): Promise<Backup> {
  console.log("[CursorPOC] [BACKUP] Reading original Arrow cursor path from registry...");

  // Read original path from registry
  const raw = await new Promise<string>((resolve, reject) => {
    execFile("reg.exe", ["query", "HKCU\\Control Panel\\Cursors", "/v", "Arrow"],
      { windowsHide: true, timeout: 10_000, encoding: "utf8" },
      (err, stdout) => {
        if (err) { reject(err); return; }
        // eslint-disable-next-line no-control-regex
        resolve(stdout.replace(/^\uFEFF/, "").replace(/^\x00/, ""));
      }
    );
  });

  const match = raw.match(/Arrow\s+REG_(?:EXPAND_)?SZ\s+(.+)/i);
  const rawPath = match ? match[1].trim() : "";
  const resolvedPath = expandEnvVars(rawPath);

  _backup = { arrowPath: resolvedPath };
  console.log(`[CursorPOC] [BACKUP] Original Arrow: ${rawPath} → ${resolvedPath}`);
  return _backup;
}

export async function testApplyCursor(): Promise<Win32CursorResult> {
  console.log("[CursorPOC] [APPLY] Generating test cursor and applying via Win32 SetSystemCursor...");

  if (!_backup) {
    await testBackupCursor();
  }

  const curBuf = generateTestCursor();
  const curPath = path.join(getCursorDir(), "test_arrow.cur");
  fs.writeFileSync(curPath, curBuf);
  console.log(`[CursorPOC] [APPLY] Wrote test cursor: ${curPath} (${curBuf.length} bytes)`);

  const result = await applyCursorViaWin32(curPath);
  console.log("[CursorPOC] [APPLY] Win32 result:", JSON.stringify({
    ok: result.ok,
    loadHandle: result.diagnostics.loadCursorHandle,
    setSysCur: result.diagnostics.setSystemCursorSuccess,
    refresh: result.diagnostics.refreshSuccess,
  }));
  return result;
}

/**
 * Apply a known-good Windows cursor from C:\Windows\Cursors.
 * Uses the EXACT same Win32 code path as the generated cursor.
 * If this works but the generated cursor doesn't → the .cur file is bad.
 * If this also fails → the Win32 binding layer itself is broken.
 */
export async function testKnownGoodCursor(windowsCursorPath?: string): Promise<Win32CursorResult> {
  const cursorPath = windowsCursorPath ||
    path.join(process.env.SystemRoot || "C:\\Windows", "Cursors", "aero_arrow.cur");

  console.log(`[CursorPOC] [KNOWN-GOOD] Applying: ${cursorPath}`);

  if (!_backup) {
    await testBackupCursor();
  }

  const result = await applyCursorViaWin32(cursorPath);
  console.log("[CursorPOC] [KNOWN-GOOD] Win32 result:", JSON.stringify({
    ok: result.ok,
    loadHandle: result.diagnostics.loadCursorHandle,
    setSysCur: result.diagnostics.setSystemCursorSuccess,
  }));

  return result;
}

/**
 * Apply the test cursor to a specific OCR role.
 * Uses the generated test cursor file. Only replaces ONE cursor role.
 * This lets us verify that each OCR role maps correctly.
 *
 * Common OCR role values:
 *   32512 = OCR_NORMAL (Arrow)
 *   32513 = OCR_IBEAM  (Text)
 *   32514 = OCR_WAIT   (Hourglass)
 *   32515 = OCR_CROSS  (Crosshair)
 *   32649 = OCR_HAND   (Link select)
 */
export async function testApplyToRole(ocrRole: number): Promise<Win32CursorResult> {
  console.log(`[CursorPOC] [ROLE-TEST] Applying to OCR role: ${ocrRole}`);

  if (!_backup) {
    await testBackupCursor();
  }

  const curBuf = generateTestCursor();
  const curPath = path.join(getCursorDir(), "test_arrow.cur");
  fs.writeFileSync(curPath, curBuf);

  const result = await applyCursorViaWin32(curPath, ocrRole);
  console.log("[CursorPOC] [ROLE-TEST] Result:", JSON.stringify({
    ok: result.ok,
    role: ocrRole,
    loadHandle: result.diagnostics.loadCursorHandle,
    setSysCur: result.diagnostics.setSystemCursorSuccess,
  }));
  return result;
}

/**
 * Restore the Windows default cursor scheme.
 *
 * Primary mechanism: SystemParametersInfo(SPI_SETCURSORS) reloads the
 * user's registered cursor scheme from the registry. This works even
 * when no backup .cur file is available, because SetSystemCursor does
 * not modify the registry — the original values are still there.
 *
 * If a backup exists, backup values are written to the registry first,
 * then SPI_SETCURSORS is called to reload them.
 *
 * This is the ONLY restore function that should be called.
 * It does not depend on backup .cur file paths.
 */
export function restoreWindowsDefaults(): Promise<boolean> {
  console.log("[CursorPOC] [RESTORE-DEFAULTS] Reloading Windows cursor scheme...");

  return new Promise((resolve) => {
    // If we have a backup, write original Arrow value back to registry first
    async function doRestore() {
      if (_backup && _backup.arrowPath) {
        try {
          await execReg(["add", "HKCU\\Control Panel\\Cursors", "/v", "Arrow", "/t", "REG_EXPAND_SZ", "/d", _backup.arrowPath, "/f"]);
          console.log(`[CursorPOC] [RESTORE-DEFAULTS] Wrote backup Arrow path to registry: ${_backup.arrowPath}`);
        } catch (e) {
          console.warn("[CursorPOC] [RESTORE-DEFAULTS] Failed to write backup path to registry:", e);
        }
      }

      // SPI_SETCURSORS broadcasts a system-wide cursor scheme reload.
      // This restores the default cursors regardless of what SetSystemCursor did.
      const psCode =
        'Add-Type -Name R -Namespace X -MemberDefinition \'[DllImport("user32.dll")]public static extern bool SystemParametersInfo(uint a,uint b,IntPtr c,uint d);\';' +
        '$SPI_SETCURSORS=0x0057; $SPIF_SENDCHANGE=0x0002;' +
        '$r=[X.R]::SystemParametersInfo($SPI_SETCURSORS,0,[IntPtr]::Zero,$SPIF_SENDCHANGE);' +
        'Write-Output $r';

      execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", psCode],
        { windowsHide: true, timeout: 10_000 },
        (err, stdout) => {
          const result = (stdout || "").trim() === "True";
          if (err) {
            console.warn("[CursorPOC] [RESTORE-DEFAULTS] SPI_SETCURSORS PowerShell error:", err.message);
          }
          console.log(`[CursorPOC] [RESTORE-DEFAULTS] SPI_SETCURSORS: ${result ? "SUCCESS" : "FAILED"}`);
          _backup = null;
          resolve(result);
        }
      );
    }

    doRestore().catch(() => resolve(false));
  });
}

/**
 * Previous attempt-based restore — kept as backup-then-fallback.
 */
export async function testRestoreCursor(): Promise<Win32CursorResult> {
  console.log("[CursorPOC] [RESTORE] Attempting restore...");

  // Try backup path first
  if (_backup && _backup.arrowPath && fs.existsSync(_backup.arrowPath)) {
    const result = await applyCursorViaWin32(_backup.arrowPath);
    if (result.ok) {
      console.log("[CursorPOC] [RESTORE] Backup cursor restored via SetSystemCursor");
      _backup = null;
      return result;
    }
    console.warn("[CursorPOC] [RESTORE] Backup restore failed, falling back to SPI_SETCURSORS");
  }

  // Fallback: reload Windows default scheme
  const restored = await restoreWindowsDefaults();
  return {
    ok: restored,
    diagnostics: { cursorFile: "SPI_SETCURSORS", fileExists: true, fileSize: 0, loadCursorHandle: "N/A", loadCursorSuccess: restored, loadLastError: 0, copyCursorHandle: "N/A", copyCursorSuccess: restored, copyLastError: 0, setSystemCursorSuccess: restored, setSystemCursorLastError: 0, refreshSuccess: restored, refreshLastError: 0 },
  };
}

export function hasBackup(): boolean {
  return _backup !== null;
}

// ---------------------------------------------------------------------------
// Core: apply any cursor file via Win32 SetSystemCursor
// ---------------------------------------------------------------------------

function applyCursorViaWin32(cursorPath: string, ocrRole: number = 32512): Promise<Win32CursorResult> {
  const escapedPath = cursorPath.replace(/\\/g, "\\\\");

  const psCode = `
$ErrorActionPreference = "Stop"

Add-Type -Name Win32Cursor -Namespace CursorPOC -MemberDefinition @'
[DllImport("user32.dll", SetLastError=true)]
public static extern IntPtr LoadCursorFromFile(string lpFileName);

[DllImport("user32.dll", SetLastError=true)]
public static extern IntPtr CopyIcon(IntPtr hCursor);

[DllImport("user32.dll", SetLastError=true)]
public static extern bool SetSystemCursor(IntPtr hcur, uint id);

[DllImport("user32.dll", SetLastError=true)]
public static extern bool DestroyCursor(IntPtr hCursor);

[DllImport("user32.dll", SetLastError=true)]
public static extern bool SystemParametersInfo(uint uAction, uint uParam, IntPtr lpvParam, uint fuWinIni);

[DllImport("kernel32.dll", SetLastError=true)]
public static extern uint GetLastError();
'@

$result = @{
  ok = $false
  diagnostics = @{
    cursorFile = "${escapedPath}"
    fileExists = $false
    fileSize = 0
    loadCursorHandle = "NULL"
    loadCursorSuccess = $false
    loadLastError = 0
    copyCursorHandle = "NULL"
    copyCursorSuccess = $false
    copyLastError = 0
    setSystemCursorSuccess = $false
    setSystemCursorLastError = 0
    refreshSuccess = $false
    refreshLastError = 0
  }
}

$filePath = "${escapedPath}"
$result.diagnostics.fileExists = Test-Path $filePath
if (-not $result.diagnostics.fileExists) {
  $result.error = "Cursor file not found: $filePath"
  $result.category = "CURSOR_FILE_NOT_FOUND"
  ConvertTo-Json $result -Compress
  exit
}

$result.diagnostics.fileSize = (Get-Item $filePath).Length

$hCursor = [CursorPOC.Win32Cursor]::LoadCursorFromFile($filePath)
$result.diagnostics.loadCursorHandle = "0x$($hCursor.ToString('X'))"
if ($hCursor -eq [IntPtr]::Zero) {
  $result.diagnostics.loadLastError = [CursorPOC.Win32Cursor]::GetLastError()
  $result.error = "LoadCursorFromFile returned NULL"
  $result.category = "CURSOR_HANDLE_CREATION_FAILED"
  ConvertTo-Json $result -Compress
  exit
}
$result.diagnostics.loadCursorSuccess = $true

$hCopy = [CursorPOC.Win32Cursor]::CopyIcon($hCursor)
$result.diagnostics.copyCursorHandle = "0x$($hCopy.ToString('X'))"
if ($hCopy -eq [IntPtr]::Zero) {
  $result.diagnostics.copyLastError = [CursorPOC.Win32Cursor]::GetLastError()
  $result.error = "CopyIcon returned NULL"
  $result.category = "CURSOR_HANDLE_CREATION_FAILED"
  [CursorPOC.Win32Cursor]::DestroyCursor($hCursor)
  ConvertTo-Json $result -Compress
  exit
}
$result.diagnostics.copyCursorSuccess = $true

$TARGET_OCR = ${ocrRole}
$setResult = [CursorPOC.Win32Cursor]::SetSystemCursor($hCopy, $TARGET_OCR)
$result.diagnostics.setSystemCursorSuccess = $setResult
if (-not $setResult) {
  $result.diagnostics.setSystemCursorLastError = [CursorPOC.Win32Cursor]::GetLastError()
  $result.error = "SetSystemCursor returned FALSE. GetLastError=$($result.diagnostics.setSystemCursorLastError)"
  $result.category = "SET_SYSTEM_CURSOR_FAILED"
  [CursorPOC.Win32Cursor]::DestroyCursor($hCursor)
  ConvertTo-Json $result -Compress
  exit
}

[CursorPOC.Win32Cursor]::DestroyCursor($hCursor)

$SPI_SETCURSORS = 0x0057
$SPIF_SENDCHANGE = 0x0002
$refreshOk = [CursorPOC.Win32Cursor]::SystemParametersInfo($SPI_SETCURSORS, 0, [IntPtr]::Zero, $SPIF_SENDCHANGE)
$result.diagnostics.refreshSuccess = $refreshOk
if (-not $refreshOk) {
  $result.diagnostics.refreshLastError = [CursorPOC.Win32Cursor]::GetLastError()
}

$result.ok = $true
ConvertTo-Json $result -Compress
`;

  return invokeWin32CursorPs(psCode);
}
