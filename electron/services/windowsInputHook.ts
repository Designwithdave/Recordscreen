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
 *
 * ── Why the hook callback lives in C#, not in the script ───────────────────
 * Windows invokes a low-level mouse hook synchronously on the system input
 * path, once per mouse event, in the process that installed it. Crucially
 * that includes `WM_MOUSEMOVE`, which arrives at the mouse's hardware polling
 * rate (125–8000 Hz), not at the 60Hz this app polls positions at. Nothing
 * downstream of `CallNextHookEx` in the callback is on this thread's critical
 * path for the OS: every millisecond spent in the callback is a millisecond
 * the entire desktop's cursor waits.
 *
 * When the callback is a PowerShell scriptblock, each event pays full
 * runspace entry: delegate parameter binding, `[Marshal]::PtrToStructure`,
 * `ConvertTo-Json`, and a marshalled return — and `CallNextHookEx` is only
 * reached at the very end, so the whole cost is charged to the input queue
 * before the OS can advance the cursor. Measured on this script at 2400
 * mouse-move events per trial, 5 interleaved trials, median hook-process CPU:
 *
 *     scriptblock callback   ~117 µs per WM_MOUSEMOVE
 *     compiled C# callback    ~26 µs per WM_MOUSEMOVE   (4.5x less)
 *
 * That per-event figure is paid once per hardware poll, so it scales with the
 * mouse: ~12% of a core at 1000Hz, and saturation well before 8000Hz. The
 * reported cursor path itself is unaffected — it is the desktop's input queue
 * that pays.
 *
 * So the proc below is compiled C#: it compares `wParam` and returns
 * `CallNextHookEx` immediately for anything it does not report, and only
 * marshals the hook struct and writes a line for the three button-down
 * messages and `WM_MOUSEWHEEL`. PowerShell is left to do what it is good at
 * — one-time `Add-Type` compilation and the `GetMessage` pump.
 *
 * The events emitted here are a few dozen per recording session; the position
 * stream that actually needs frame-rate fidelity is owned by the Electron
 * screen poller and never passes through this process.
 */
export function startWindowsInputHook(onEvent: EventHandler): (() => void) | null {
  if (process.platform !== "win32") return null;
  stopWindowsInputHook();

  // Compiled as C# 5 by PowerShell 5.1's CodeDom compiler: no interpolation,
  // no `out var`, no tuples, no expression-bodied members. No `$` appears in
  // this block either, so the double-quoted PowerShell here-string below passes
  // it through without interpolation.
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
  [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hWnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }
  public const int WH_MOUSE_LL = 14;
  public const int WM_LBUTTONDOWN = 0x0201;
  public const int WM_RBUTTONDOWN = 0x0204;
  public const int WM_MBUTTONDOWN = 0x0207;
  public const int WM_MOUSEWHEEL = 0x020A;
  public static HookProc Proc;
  public static IntPtr Handle;

  private static readonly object WriteLock = new object();

  private static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
    // Fast path first. Every message this hook does not report -- notably
    // every WM_MOUSEMOVE at the mouse's polling rate -- must reach
    // CallNextHookEx without touching the struct, the clock, or stdout.
    if (nCode >= 0) {
      int message = wParam.ToInt32();
      bool isButtonDown = message == WM_LBUTTONDOWN || message == WM_RBUTTONDOWN || message == WM_MBUTTONDOWN;
      bool isWheel = message == WM_MOUSEWHEEL;
      if (isButtonDown || isWheel) {
        MSLLHOOKSTRUCT data = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
        long stamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        string line;
        if (isButtonDown) {
          line = "{\"type\":\"click\",\"x\":" + data.pt.x + ",\"y\":" + data.pt.y + ",\"timestamp\":" + stamp + "}";
        } else {
          // WM_MOUSE_WHEEL carries the signed wheel delta in the high word of
          // mouseData, as an unsigned 16-bit value biased at 32768.
          int raw = unchecked((int)(data.mouseData >> 16));
          if (raw >= 32768) { raw -= 65536; }
          line = "{\"type\":\"scroll\",\"x\":" + data.pt.x + ",\"y\":" + data.pt.y + ",\"delta\":" + raw + ",\"timestamp\":" + stamp + "}";
        }
        lock (WriteLock) {
          Console.Out.WriteLine(line);
          Console.Out.Flush();
        }
      }
    }
    return CallNextHookEx(Handle, nCode, wParam, lParam);
  }

  public static void Install() {
    Proc = new HookProc(HookCallback);
    Handle = SetWindowsHookEx(WH_MOUSE_LL, Proc, IntPtr.Zero, 0);
  }
}
"@

[ScreenRecMouseHook]::Install()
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
