import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import * as readline from "node:readline";

export const RECORDED_CURSOR_TYPES = [
  "default",
  "text",
  "wait",
  "crosshair",
  "resize-nwse",
  "resize-nesw",
  "resize-ew",
  "resize-ns",
  "move",
  "not-allowed",
  "pointer",
  "progress",
  "help",
  "custom",
] as const;

export type RecordedCursorType = (typeof RECORDED_CURSOR_TYPES)[number];

type CursorTypeProcess = ChildProcessByStdio<null, Readable, Readable>;
type CursorTypeHandler = (cursorType: RecordedCursorType) => void;

let processHandle: CursorTypeProcess | null = null;

/**
 * Poll the active Windows cursor handle and emit semantic cursor changes.
 *
 * The position tracker already samples at 60Hz. This helper only writes to
 * stdout when the cursor role changes, so stationary shape changes (for
 * example, moving from an arrow to an I-beam without moving the pointer) are
 * preserved without adding mouse-hook work to the desktop input path.
 */
export function startWindowsCursorTypeTracking(
  onChange: CursorTypeHandler,
): (() => void) | null {
  if (process.platform !== "win32") return null;
  stopWindowsCursorTypeTracking();

  const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class ScreenRecCursorType {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int x; public int y; }

  [StructLayout(LayoutKind.Sequential)]
  public struct CURSORINFO {
    public int cbSize;
    public int flags;
    public IntPtr hCursor;
    public POINT ptScreenPos;
  }

  [DllImport("user32.dll", SetLastError=true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool GetCursorInfo(ref CURSORINFO info);

  [DllImport("user32.dll", EntryPoint="LoadCursorW", SetLastError=true)]
  public static extern IntPtr LoadCursor(IntPtr instance, IntPtr cursorName);

  private static bool Is(IntPtr active, int resourceId) {
    return active == LoadCursor(IntPtr.Zero, new IntPtr(resourceId));
  }

  public static string ReadType() {
    CURSORINFO info = new CURSORINFO();
    info.cbSize = Marshal.SizeOf(typeof(CURSORINFO));
    if (!GetCursorInfo(ref info) || info.hCursor == IntPtr.Zero) return "default";

    if (Is(info.hCursor, 32513)) return "text";       // IDC_IBEAM
    if (Is(info.hCursor, 32514)) return "wait";       // IDC_WAIT
    if (Is(info.hCursor, 32515)) return "crosshair";  // IDC_CROSS
    if (Is(info.hCursor, 32642)) return "resize-nwse";// IDC_SIZENWSE
    if (Is(info.hCursor, 32643)) return "resize-nesw";// IDC_SIZENESW
    if (Is(info.hCursor, 32644)) return "resize-ew";  // IDC_SIZEWE
    if (Is(info.hCursor, 32645)) return "resize-ns";  // IDC_SIZENS
    if (Is(info.hCursor, 32646)) return "move";       // IDC_SIZEALL
    if (Is(info.hCursor, 32648)) return "not-allowed";// IDC_NO
    if (Is(info.hCursor, 32649)) return "pointer";    // IDC_HAND
    if (Is(info.hCursor, 32650)) return "progress";   // IDC_APPSTARTING
    if (Is(info.hCursor, 32651)) return "help";       // IDC_HELP
    if (Is(info.hCursor, 32512) || Is(info.hCursor, 32516)) return "default";
    return "custom";
  }
}
"@

$previous = ''
while ($true) {
  $cursorType = [ScreenRecCursorType]::ReadType()
  if ($cursorType -ne $previous) {
    [Console]::Out.WriteLine('{"cursorType":"' + $cursorType + '"}')
    [Console]::Out.Flush()
    $previous = $cursorType
  }
  Start-Sleep -Milliseconds 16
}
`;

  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  processHandle = child;

  const lines = readline.createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    try {
      const value = JSON.parse(line) as { cursorType?: unknown };
      if (
        typeof value.cursorType === "string" &&
        RECORDED_CURSOR_TYPES.includes(value.cursorType as RecordedCursorType)
      ) {
        onChange(value.cursorType as RecordedCursorType);
      }
    } catch {
      // The position stream remains available if the helper cannot report a type.
    }
  });

  child.on("error", () => {
    if (processHandle === child) processHandle = null;
  });
  child.on("exit", () => {
    lines.close();
    if (processHandle === child) processHandle = null;
  });

  return stopWindowsCursorTypeTracking;
}

export function stopWindowsCursorTypeTracking(): void {
  const child = processHandle;
  processHandle = null;
  if (!child) return;
  child.kill();
}
