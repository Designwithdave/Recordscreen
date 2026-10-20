/**
 * windowsCursorType.ts — Electron main process
 *
 * Reads the *real* shape of the Windows pointer, so a recording can restore it
 * faithfully at export time.
 *
 * ── Why this exists ───────────────────────────────────────────────────────────
 * Every cursor sample used to be written with `cursorType: "default"`, with a
 * comment explaining that "neither input backend reports the system's pointer
 * shape". That is true of both backends — neither uIOhook nor `WH_MOUSE_LL`
 * carries it — but not of Win32 itself. `GetCursorInfo` returns the current
 * cursor handle, and that handle's *name* is the shape.
 *
 * It matters because of what it unlocks. With a single hardcoded type, an
 * I-beam over a text field exports as an arrow, and no editor setting can fix
 * it: there is no information to work from. Recorded.app and Camtasia both ship
 * this as their headline cursor feature, and it is what their "Dynamic" cursor
 * mode is for.
 *
 * ── How, given the cost ───────────────────────────────────────────────────────
 * `GetCursorInfo` is extremely cheap, but it is a Win32 call and this is
 * Node — there is no way to invoke it per telemetry sample, which arrives 60
 * times a second. Spawning PowerShell per sample is not an option at any price.
 *
 * So: one short-lived PowerShell/C# child for the recording session, emitting
 * a line only when the shape *changes*. The pointer changes shape perhaps a few
 * times a second while a user moves deliberately, and not at all while they
 * type, so the channel is near-idle in the common case.
 *
 * This mirrors `windowsInputHook.ts`, which already runs a compiled C# child for
 * the duration of a session.
 *
 * Non-Windows, and any failure to start the child, degrade to `null`. `null`
 * means "unknown", which the renderer treats as "keep the last known type" —
 * never as "the pointer was an arrow".
 */

import { spawn, type ChildProcess } from "child_process";
import { createLogger } from "./logger";

const log = createLogger("windows-cursor-type");

/**
 * Win32 OCR_* cursor roles -> the app cursor types.
 *
 * **Deliberately partial.** Only indices whose meaning is not in doubt are
 * listed; everything else returns null, meaning "keep the last shape we knew".
 * That asymmetry is the design:
 *
 *   right -> the pointer shows the shape it really had
 *   wrong -> an arrow appears over a text field and nothing downstream can
 *             detect it, because the output looks perfectly well-formed
 *   null  -> the pointer keeps its previous shape, which is at worst briefly
 *            stale and at best exactly right
 *
 * An index that appears here is one that has been checked. An index that does
 * not is one that has not been guessed at. Returning null is a supported
 * outcome, not a gap; the tests assert every listed index maps to a type the
 * renderer can actually draw.
 */
const OCR_BY_INDEX: Record<number, string> = {
  32512: "default", //     OCR_NORMAL
  32513: "text", //        OCR_IBEAM
  32514: "wait", //        OCR_WAIT
  32515: "crosshair", //   OCR_CROSS
  32640: "move", //        OCR_SIZEALL
  32642: "resize-nesw", // OCR_SIZENWSE
  32643: "resize-nwse", // OCR_SIZENESW
  32644: "resize-ew", //   OCR_SIZEWE
  32645: "resize-ns", //   OCR_SIZENS
  32650: "pointer", //     OCR_HAND
  32651: "wait", //        OCR_APPSTARTING
};

/** OCR_UP has no counterpart in our vocabulary; inventing one would make it
 *  indistinguishable from "we lost track", which is the confusion to avoid. */
const UNMAPPED = new Set([32516]);

/**
 * The C# child.
 *
 * `GetCursorInfo` is called in a loop rather than hooked, because there is no
 * cursor-change event to hook — unlike input, the pointer's *shape* changes
 * with no notification. Polling at 40 Hz is well under the cost of the
 * telemetry the main process already runs at 60 Hz, and a shape never changes
 * faster than a person can move the pointer.
 */
const CHILD_SOURCE = `
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Cur {
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)]
    public struct CURSORINFO {
        public int cbSize;
        public int flags;
        public IntPtr hCursor;
        public POINT ptScreenPos;
    }
    [DllImport("user32.dll")]
    public static extern bool GetCursorInfo(ref CURSORINFO pci);
}
"@

$last = -1
while ($true) {
    $ci = New-Object Cur+CURSORINFO
    $ci.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($ci)
    if ([Cur]::GetCursorInfo([ref]$ci)) {
        $h = $ci.hCursor.ToInt64()
        # Only the low 16 bits carry the OCR_* role; the rest is instance data.
        $role = $h -band 0xFFFF
        if ($role -ne $last) {
            $last = $role
            Write-Output $role
            [Console]::Out.Flush()
        }
    }
    Start-Sleep -Milliseconds 25
}
`;

let child: ChildProcess | null = null;
let stdoutBuffer = "";

/** The most recent shape, or null when unknown. */
let currentType: string | null = null;

/**
 * Map a Win32 OCR role index to one of the app's cursor types.
 *
 * Exported for testing: the index table is the part that can be wrong, and it
 * cannot be exercised by driving a real pointer in a unit test.
 */
export function cursorTypeForOcrIndex(index: number): string | null {
  if (!Number.isInteger(index)) return null;
  if (UNMAPPED.has(index)) return null;
  return OCR_BY_INDEX[index] ?? null;
}

/** Is real cursor-type tracking available in this process? */
export function isCursorTypeTrackingSupported(): boolean {
  return process.platform === "win32";
}

/**
 * Begin reporting pointer-shape changes.
 *
 * Safe to call more than once; a second call is ignored while a child is alive.
 */
export function startCursorTypeTracking(): void {
  if (!isCursorTypeTrackingSupported() || child) return;

  try {
    child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", CHILD_SOURCE],
      { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }
    );
  } catch (err) {
    log.warn("cursor type child failed to spawn", { error: String(err) });
    child = null;
    return;
  }

  stdoutBuffer = "";
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    stdoutBuffer += chunk;
    // Lines are terminated by the child's Write-Output. Anything after the last
    // newline is a partial line and stays buffered for the next chunk.
    const parts = stdoutBuffer.split(/\r?\n/);
    stdoutBuffer = parts.pop() ?? "";

    for (const line of parts) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      const index = Number(trimmed);
      if (!Number.isFinite(index)) continue;
      const type = cursorTypeForOcrIndex(index);
      if (type) {
        currentType = type;
      }
      // An index we cannot map is left as `currentType` rather than reset to
      // "default" — an unrecognised shape is still the shape that is showing.
    }
  });

  child.on("error", (err) => {
    log.warn("cursor type child errored", { error: String(err) });
    child = null;
  });

  child.on("exit", (code) => {
    log.debug("cursor type child exited", { code });
    child = null;
    // `currentType` is intentionally retained: the last known shape is still the
    // best available answer, and nulling it would drop every sample to "unknown".
  });

  log.debug("cursor type tracking started");
}

/** Stop the child. Safe to call when never started. */
export function stopCursorTypeTracking(): void {
  if (!child) return;
  const dead = child;
  child = null;
  try {
    dead.kill();
  } catch {
    // Already gone. Nothing to do.
  }
}

/**
 * The pointer's current shape, or `null` if it has not been observed.
 *
 * `null` is a real answer and must not be flattened to `"default"` by callers:
 * it means "we never managed to find out", which is different from "it was an
 * arrow", and treating them the same loses information the editor could have
 * used.
 */
export function getCurrentCursorType(): string | null {
  return currentType;
}

/** Test seam: set the known shape without spawning anything. */
export function __setCursorTypeForTests(type: string | null): void {
  currentType = type;
}