/**
 * windowsCursorSuppress.ts — Electron main process
 *
 * Hides the *system* cursor so the desktop compositor never draws it, which means
 * it never enters a captured frame.
 *
 * ── Why this mechanism, after two that did not work ───────────────────────────
 *
 * 1. `getDisplayMedia({ cursor: "never" })` — the Screen Capture API constraint.
 *    Chromium does not honour it. Measured, not assumed: `applyConstraints({cursor:
 *    "never"})` leaves `getSettings().cursor` reporting `"always"`, MDN's
 *    compatibility data omits it, and only Firefox implements it. Electron
 *    Capture ships a custom Electron build with a `--hideCursorCapture` flag
 *    precisely because official Electron cannot do this. Dead end.
 *
 * 2. `ShowCursor(FALSE)` / a `WH_MOUSE_LL` hook calling `SetCursor(NULL)`.
 *    Wrong primitive. It affects the cursor of the window under the pointer, or
 *    a display-wide reference counter — neither removes the *system* cursor from
 *    the compositor. Reported as still capturing the pointer, producing two
 *    cursors, in the Microsoft's own WGC sample tracker:
 *    "I mean private ShowSystemCursor() from user32.dll to hide system cursor
 *    completely. Or public MagShowSystemCursor does the same thing. **If I use
 *    ShowCursor() I still see 2 cursors.**"
 *
 * 3. `MagShowSystemCursor(FALSE)` — what we do. Microsoft's own WGC samples and
 *    the ZoomMouse reference implementation use it, and robmikh confirmed on that
 *    thread: "Yes, `MagShowSystemCursor` is working correctly."
 *
 * ── Two details that are load-bearing ─────────────────────────────────────────
 *
 * `MagInitialize()` **must** be called first. Without it the show/hide call
 * silently does nothing — the exact failure reported in that thread, and one that
 * looks like "hiding the cursor doesn't work" rather than a missing prerequisite.
 *
 * The call is explicitly *not* reference counted: "This function does not
 * associate a reference count with the visibility state." So there is no counter
 * to over- or under-shoot, and calling it twice is safe. That is the opposite of
 * `ShowCursor`, where an unbalanced pair leaves the user with no pointer.
 *
 * ── Where the cursor lives instead ───────────────────────────────────────────
 * The cursor is composited by DWM, so hiding it removes it from the frame
 * outright — no inpainting, and no dependence on the capture API at all. The
 * studio cursor is drawn by the app, which is the half OBS also does: exclude at
 * capture, draw your own in post.
 */

const START_TIMEOUT_MS = 5000;

/** How often the child checks that its parent is still alive. */
const PARENT_POLL_MS = 120;

export interface CursorSuppressor {
  /** Resolves once the system cursor is confirmed hidden. */
  readonly started: Promise<void>;
  /** Whether the cursor is believed hidden. Diagnostics only. */
  readonly active: boolean;
  /** Restore the cursor. Safe to call more than once. */
  stop(): void;
}

export function isCursorSuppressionSupported(): boolean {
  return process.platform === "win32";
}

/**
 * The child.
 *
 * Long-lived rather than one-shot per call: the magnification run-time is
 * initialised per process, and there is no way to know from the main process
 * whether the state survived. Holding it in one place also means the restore is
 * guaranteed to run on the way out, including when the way out is a crash.
 *
 * Parent liveness is polled rather than read from stdin. `GetMessage` blocks
 * natively, so a stdin thread never gets scheduled and PowerShell runspaces are
 * not re-entrant — that version reported ready and then exited within 300ms. The
 * PID poll needs no second thread and no shared state at all, and it is what makes
 * a crashed recorder survivable: the child notices, restores the cursor, and the
 * user is not left with no pointer.
 */
const CHILD_SOURCE = `
$ErrorActionPreference = "Stop"
$parentPid = [int]$env:SCREENREC_PARENT_PID

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class ScreenRecSystemCursor {
    [DllImport("Magnification.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool MagInitialize();

    [DllImport("Magnification.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool MagUninitialize();

    [DllImport("Magnification.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool MagShowSystemCursor([MarshalAs(UnmanagedType.Bool)] bool fShowCursor);
}
"@

# Without MagInitialize the hide call is a no-op, and the symptom is "the cursor
# still appears in the recording" rather than a visible failure. Checked, not assumed.
if (-not [ScreenRecSystemCursor]::MagInitialize()) {
    Write-Output "MAG-INIT-FAILED"
    exit 2
}

if (-not [ScreenRecSystemCursor]::MagShowSystemCursor($false)) {
    Write-Output "HIDE-FAILED"
    exit 3
}

Write-Output "READY"
[Console]::Out.Flush()

while ($true) {
    try {
        $parent = [System.Diagnostics.Process]::GetProcessById($parentPid)
        if ($parent.HasExited) { break }
    } catch {
        break
    }
    Start-Sleep -Milliseconds ${PARENT_POLL_MS}
}

# Restore before exiting, on every path. Not reference counted, so this is safe
# even if something else already restored it.
[void][ScreenRecSystemCursor]::MagShowSystemCursor($true)
[void][ScreenRecSystemCursor]::MagUninitialize()
Write-Output "STOPPED"
[Console]::Out.Flush()
exit 0
`;

let activeSuppressor: CursorSuppressor | null = null;

/**
 * Hide the system cursor.
 *
 * Returns `null` off Windows rather than throwing: suppressing the cursor is a
 * fidelity improvement, and a platform that cannot do it must still record.
 */
export function startCursorSuppression(): CursorSuppressor | null {
  if (!isCursorSuppressionSupported()) return null;
  // Two recordings must not fight over the state. Returning the live suppressor
  // keeps the pairing honest: whoever stops last stops it once.
  if (activeSuppressor) return activeSuppressor;

  const { spawn } = require("node:child_process") as typeof import("node:child_process");

  let settled = false;
  let resolveStarted: () => void = () => {};
  let rejectStarted: (error: Error) => void = () => {};
  const started = new Promise<void>((resolve, reject) => {
    resolveStarted = resolve;
    rejectStarted = reject;
  });

  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", CHILD_SOURCE],
      {
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
        env: {
          ...process.env,
          SCREENREC_PARENT_PID: String(process.pid),
        },
      },
    );
  } catch {
    return null;
  }

  let active = false;
  let stopped = false;

  const fail = (message: string) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    rejectStarted(new Error(message));
  };

  const timer = setTimeout(
    () => fail("system cursor was not hidden before the timeout"),
    START_TIMEOUT_MS,
  );
  if (typeof timer.unref === "function") timer.unref();

  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    if (chunk.includes("READY")) {
      active = true;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolveStarted();
      }
      return;
    }
    if (chunk.includes("MAG-INIT-FAILED")) {
      fail("magnification runtime could not be initialised");
      return;
    }
    if (chunk.includes("HIDE-FAILED")) {
      fail("MagShowSystemCursor(FALSE) was rejected");
    }
  });

  const finish = () => {
    if (stopped) return;
    stopped = true;
    active = false;
    clearTimeout(timer);
    if (activeSuppressor?.started === started) activeSuppressor = null;
  };

  child.on("error", () => {
    finish();
    fail("cursor suppression child failed to start");
  });
  child.on("exit", () => {
    finish();
    fail("cursor suppression child exited before the cursor was hidden");
  });

  const suppressor: CursorSuppressor = {
    started,
    get active() {
      return active;
    },
    stop() {
      if (stopped) return;
      // Killing is the whole of the restore path that the parent controls; the
      // child restores the cursor itself on the way down, and independently
      // detects a dead parent if this never arrives.
      try {
        child.kill();
      } catch {
        // Already gone.
      }
      finish();
    },
  };

  activeSuppressor = suppressor;
  return suppressor;
}

/**
 * Restore the system cursor.
 *
 * A crashed or force-quit parent is covered by the child's own parent-liveness
 * poll, and `will-quit` plus the process-level error handlers in `main.ts` call
 * this for a clean stop.
 */
export function stopCursorSuppression(): void {
  const suppressor = activeSuppressor;
  activeSuppressor = null;
  suppressor?.stop();
}