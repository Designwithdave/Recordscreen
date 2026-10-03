import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import * as readline from "node:readline";

export interface WindowsInputEvent {
  type: "click" | "scroll";
  x: number;
  y: number;
  delta?: number;
  /** Unix milliseconds captured inside the low-level hook callback. */
  timestamp?: number;
}

type EventHandler = (event: WindowsInputEvent) => void;

/**
 * The PowerShell hook child.
 *
 * Typed from the actual `stdio` config below: stdin is `"ignore"` (the script
 * never reads it, and an open pipe would only invite a block), so stdout/stderr
 * are `Readable` and stdin is `null` — not the `ChildProcessWithoutNullStreams`
 * shape, which is reserved for all-three-piped spawns.
 */
type MouseHookProcess = ChildProcessByStdio<null, Readable, Readable>;

let processHandle: MouseHookProcess | null = null;

/**
 * Starts a desktop-wide WH_MOUSE_LL hook in a short-lived PowerShell child.
 * The hook reports only discrete events; cursor position remains owned by the
 * Electron screen poller. No registry or system cursor state is modified.
 */
export function startWindowsInputHook(onEvent: EventHandler): (() => void) | null {
  if (process.platform !== "win32") return null;
  stopWindowsInputHook();

  const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class ScreenRecMouseHook {
  public delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x; public int y; }
  [StructLayout(LayoutKind.Sequential)] public struct MSLLHOOKSTRUCT {
    public POINT pt; public uint mouseData; public uint flags; public uint time; public IntPtr dwExtraInfo;
  }
  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint threadId);
  [DllImport("user32.dll", SetLastError=true)] [return: MarshalAs(UnmanagedType.Bool)] public static extern bool UnhookWindowsHookEx(IntPtr hhk);
  [DllImport("user32.dll")] public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint min, uint max);
  [DllImport("user32.dll")] public static extern bool TranslateMessage(ref MSG lpMsg);
  [DllImport("user32.dll")] public static extern IntPtr DispatchMessage(ref MSG lpMsg);
  [DllImport("user32.dll")] public static extern void PostQuitMessage(int code);
  [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hWnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }
  public const int WH_MOUSE_LL = 14;
  public const int WM_LBUTTONDOWN = 0x0201;
  public const int WM_RBUTTONDOWN = 0x0204;
  public const int WM_MBUTTONDOWN = 0x0207;
  public const int WM_MOUSEWHEEL = 0x020A;
  public static HookProc Proc;
  public static IntPtr Handle;
}
"@

$callback = [ScreenRecMouseHook+HookProc] {
  param($code, $wParam, $lParam)
  if ($code -ge 0) {
    $data = [Runtime.InteropServices.Marshal]::PtrToStructure($lParam, [type][ScreenRecMouseHook+MSLLHOOKSTRUCT])
    $message = $wParam.ToInt32()
    if ($message -eq [ScreenRecMouseHook]::WM_LBUTTONDOWN -or $message -eq [ScreenRecMouseHook]::WM_RBUTTONDOWN -or $message -eq [ScreenRecMouseHook]::WM_MBUTTONDOWN) {
      @{type='click'; x=$data.pt.x; y=$data.pt.y; timestamp=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()} | ConvertTo-Json -Compress
      [Console]::Out.Flush()
    } elseif ($message -eq [ScreenRecMouseHook]::WM_MOUSEWHEEL) {
      $raw = [int]($data.mouseData -shr 16)
      if ($raw -ge 32768) { $raw -= 65536 }
      @{type='scroll'; x=$data.pt.x; y=$data.pt.y; delta=$raw; timestamp=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()} | ConvertTo-Json -Compress
      [Console]::Out.Flush()
    }
  }
  return [ScreenRecMouseHook]::CallNextHookEx([ScreenRecMouseHook]::Handle, $code, $wParam, $lParam)
}
[ScreenRecMouseHook]::Proc = $callback
[ScreenRecMouseHook]::Handle = [ScreenRecMouseHook]::SetWindowsHookEx([ScreenRecMouseHook]::WH_MOUSE_LL, $callback, [IntPtr]::Zero, 0)
if ([ScreenRecMouseHook]::Handle -eq [IntPtr]::Zero) { exit 2 }
$msg = New-Object ScreenRecMouseHook+MSG
while ([ScreenRecMouseHook]::GetMessage([ref]$msg, [IntPtr]::Zero, 0, 0) -gt 0) {
  [ScreenRecMouseHook]::TranslateMessage([ref]$msg) | Out-Null
  [ScreenRecMouseHook]::DispatchMessage([ref]$msg) | Out-Null
}
[ScreenRecMouseHook]::UnhookWindowsHookEx([ScreenRecMouseHook]::Handle) | Out-Null
`;

  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  processHandle = child;

  const lines = readline.createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    try {
      const parsed = JSON.parse(line) as WindowsInputEvent;
      if (parsed.type === "click" || parsed.type === "scroll") onEvent(parsed);
    } catch {
      // PowerShell diagnostics are intentionally ignored; hook failure is
      // surfaced by the child exit and the position poller remains usable.
    }
  });
  child.on("error", () => {
    if (processHandle === child) processHandle = null;
  });
  child.on("exit", () => {
    lines.close();
    if (processHandle === child) processHandle = null;
  });

  return stopWindowsInputHook;
}

export function stopWindowsInputHook(): void {
  const child = processHandle;
  processHandle = null;
  if (!child) return;
  child.kill();
}
