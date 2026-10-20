/**
 * Display-media request handler — Electron main process
 *
 * ── Why this file exists ─────────────────────────────────────────────────────
 * Chromium's `cursor` constraint — the only thing that can keep the Windows
 * pointer out of the captured pixels — belongs to the **Screen Capture API**
 * (`getDisplayMedia`). The legacy `getUserMedia({ video: { mandatory:
 * { chromeMediaSource: "desktop" } } })` path does not honour it.
 *
 * The renderer used that legacy path exclusively, with `cursor: "never"`
 * dutifully attached to every request. So the constraint was sent, ignored, and
 * `screen.webm` kept the real OS cursor. Meanwhile `cursorBurnedIn` was recorded
 * from *intent* (`!suppressSystemCursor`) rather than from what was actually
 * captured, so the export correctly believed the footage was clean and drew the
 * studio cursor straight on top of the baked-in Windows one. Two cursors, and no
 * setting that could fix it.
 *
 * `getDisplayMedia` only works in a renderer once the main process registers a
 * `setDisplayMediaRequestHandler` — that is the whole reason this file exists.
 *
 * ── Keeping the app's own source picker ───────────────────────────────────────
 * Electron's handler is the *only* place a display-media request is granted, so
 * registering it does not mean adopting the system picker. The app already has a
 * picker (`desktopCapturer.getSources` → `SourcePickerModal`), and it stays:
 * the renderer tells main which source it picked, then calls `getDisplayMedia`,
 * and the handler grants exactly that source. `useSystemPicker` is deliberately
 * left `false` — on Windows it would replace that UI with one we do not control.
 */

import { desktopCapturer, ipcMain, screen, session } from "electron";
import { execFileSync } from "child_process";
import { createLogger } from "../services/logger";

const log = createLogger("display-media");

/**
 * The source the renderer picked, awaiting the `getDisplayMedia` call that
 * follows it.
 *
 * A single slot, and that is deliberate: the renderer sets it and then awaits
 * `getDisplayMedia` immediately, so by the time a second caller writes the slot
 * the first request has already been granted and consumed.
 */
let pendingSourceId: string | null = null;

let handlersRegistered = false;

/**
 * Whether the handler is actually installed.
 *
 * Read by the renderer through `preload` to build `CaptureCapabilities`, which
 * used to claim cursor suppression purely because the process was Electron. That
 * assertion is the thing this file exists to make true, so it is now measured
 * rather than assumed.
 */
export function isDisplayMediaHandlerRegistered(): boolean {
  return handlersRegistered;
}

async function resolveSource(
  sourceId: string | null,
): Promise<Electron.DesktopCapturerSource | null> {
  // Async in Electron 41 — `getSources` returns a promise, unlike the older
  // synchronous shape this pattern is usually copied from.
  const sources = await desktopCapturer.getSources({ types: ["screen", "window"] });
  if (sources.length === 0) return null;

  if (sourceId) {
    const match = sources.find((source) => source.id === sourceId);
    if (match) return match;
    log.warn("pending source id no longer present, falling back", { sourceId });
  }

  // Fall back to the primary display rather than an arbitrary source: silently
  // recording the wrong screen is worse than an explicit failure.
  const primary = screen.getPrimaryDisplay();
  const byDisplayId = sources.find(
    (source) => (source as { display_id?: string }).display_id === String(primary.id),
  );
  if (byDisplayId) return byDisplayId;

  const firstScreen = sources.find((source) => source.id.startsWith("screen:"));
  return firstScreen ?? sources[0] ?? null;
}

/**
 * Install the handler on the default session.
 *
 * Idempotent. Returns whether the handler is registered, so the caller can report
 * a failed install rather than letting the renderer discover it later as a
 * capture that will not suppress its cursor.
 */
export function registerDisplayMediaHandler(): boolean {
  const target = session.defaultSession;
  if (!target || typeof target.setDisplayMediaRequestHandler !== "function") {
    log.error("session has no setDisplayMediaRequestHandler — cursor suppression unavailable");
    return false;
  }

  target.setDisplayMediaRequestHandler((request, callback) => {
    void (async () => {
      try {
        const sourceId = pendingSourceId;
        pendingSourceId = null;

        if (!request.videoRequested) {
          // Nothing in this app requests display audio; the audio path is
          // separate (mic, and loopback where supported).
          callback({});
          return;
        }

        const source = await resolveSource(sourceId);
        if (!source) {
          log.error("no capturable source available for display-media request");
          callback({});
          return;
        }

        callback({ video: source });
      } catch (error) {
        log.error("display-media handler threw", { error: String(error) });
        try {
          callback({});
        } catch {
          // Already settled. Nothing further to do.
        }
      }
    })();
  });

  handlersRegistered = true;
  log.info("setDisplayMediaRequestHandler installed on the default session");
  return true;
}

/**
 * Remember which source the renderer picked, for the next display-media request.
 *
 * Exposed over IPC rather than threaded through `getDisplayMedia`'s arguments
 * because the constraint lives on the *request*, not on the call: by the time the
 * handler runs, the renderer can no longer influence which source is granted.
 */
export function registerDisplayMediaHandlers(): void {
  if (handlersRegistered && ipcMain.listenerCount?.("recorder:setPendingDisplaySource")) return;

  ipcMain.handle("recorder:setPendingDisplaySource", (_event, sourceId: unknown) => {
    pendingSourceId = typeof sourceId === "string" && sourceId.length > 0 ? sourceId : null;
  });

  // Lets the probe restore the pointer after moving it, so a diagnostic run does
  // not leave the user's cursor parked in a corner.
  ipcMain.handle("cursor:setScreenPosition", (_event, point: { x?: unknown; y?: unknown }) => {
    const x = Number(point?.x);
    const y = Number(point?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false };
    // `screen` has no setter — Win32 SetCursorPos, via the same one-shot child
    // mechanism `windowsCursorType.ts` uses for GetCursorInfo.
    return moveSystemCursor(x, y);
  });
}

/**
 * The PowerShell payload that moves the pointer.
 *
 * ── Formatting is load-bearing ────────────────────────────────────────────────
 * A PowerShell here-string terminator (`"@`) **must be the first characters on
 * its line**. Indenting it — which is what any ordinary template literal or
 * prettier pass does — makes the whole command a parse error. The call then
 * throws, `execFileSync` fails, and the mouse silently never moves. The probe
 * that consumes this reported "no cursor in the frame" for that reason, which
 * looked exactly like correct behaviour.
 *
 * So: no indentation, and the C# is named `SmokeCursorMover` rather than the
 * `Cur` used by `windowsCursorType.ts`, so a failure here is obviously this
 * file's and not a name collision.
 */
const MOVE_CURSOR_SCRIPT = (x: number, y: number): string => `Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class SmokeCursorMover {
    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);
}
"@
[SmokeCursorMover]::SetCursorPos(${Math.round(x)}, ${Math.round(y)}) | Out-Null
`;

/**
 * Move the OS pointer.
 *
 * Returns a result object rather than throwing: this only runs during a smoke
 * probe, and a probe that threw would be reported as a cursor failure rather
 * than as a broken probe.
 */
function moveSystemCursor(x: number, y: number): { ok: boolean; error?: string } {
  if (process.platform !== "win32") return { ok: false, error: "not Windows" };
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return { ok: false, error: "non-finite target" };
  }

  try {
    // `execFileSync`, not spawn: the probe samples immediately afterwards, so a
    // fire-and-forget child would race the capture it is meant to set up.
    //
    // Coordinates are interpolated rather than passed as arguments because
    // `powershell -Command` appends extra arguments as *text* rather than
    // binding them to `$1`/`$2`, which silently discards them. They are rounded
    // to integers first, so nothing but digits reaches the script.
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        MOVE_CURSOR_SCRIPT(x, y),
      ],
      { windowsHide: true, stdio: "ignore", timeout: 8000 },
    );
    return { ok: true };
  } catch (error) {
    return { ok: false, error: String(error) };
  }
}