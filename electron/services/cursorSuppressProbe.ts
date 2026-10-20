/**
 * Runtime check for the OS-cursor suppressor.
 *
 * Spawns the packaged app's main-process code path in a real Electron process and
 * asserts the hook installs and releases. A hook that silently fails to install is
 * the worst possible outcome: the recording keeps the cursor *and* the user has no
 * pointer, with nothing on screen explaining either.
 */
import { app } from "electron";
import { startCursorSuppression, stopCursorSuppression } from "../services/windowsCursorSuppress";

const results: string[] = [];
let exitCode = 0;

function check(name: string, ok: boolean, detail = ""): void {
  results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) exitCode = 1;
}

app.whenReady().then(async () => {
  try {
    const suppressor = startCursorSuppression();
    check("suppressor constructed", suppressor !== null);
    if (!suppressor) throw new Error("no suppressor");

await suppressor.started;
    check("system cursor hidden (child confirmed)", suppressor.active);

    // The child's READY is only printed after MagShowSystemCursor(FALSE) returned
    // success, so this does not re-ask the question the child already answered —
    // it catches the child exiting straight afterwards, which a readiness check
    // alone would pass.
    await new Promise((r) => setTimeout(r, 300));
    check("still hidden after settling", suppressor.active);

    /*
     * Restartability, and it is the check that matters most in practice.
     *
     * `MagShowSystemCursor` is deliberately not reference counted, so a failed
     * restore cannot leave an unbalanced count. What it *can* leave behind is the
     * magnification run-time and a hidden cursor. If a second hide cannot be
     * confirmed after the first was stopped, the second recording in a session
     * would silently capture with a visible cursor — the exact bug this whole
     * change exists to fix, and one nothing else would report.
     */
    stopCursorSuppression();
    await new Promise((r) => setTimeout(r, 600));
    const second = startCursorSuppression();
    check("can start again after stopping", second !== null);
    if (second) {
      let restarted = true;
      try {
        await second.started;
      } catch {
        restarted = false;
      }
      check("second hide reached ready", restarted && second.active);
      stopCursorSuppression();
      await new Promise((r) => setTimeout(r, 400));
    }

    const third = startCursorSuppression();
    check("can start a third time", third !== null);
    if (third) {
      let ok = true;
      try {
        await third.started;
      } catch {
        ok = false;
      }
      check("third hide reached ready", ok && third.active);
      stopCursorSuppression();
    }
  } catch (error) {
    check("suppression lifecycle", false, String(error));
  }

  console.log(`\n[CURSOR-SUPPRESS-PROBE]\n${results.join("\n")}`);
  app.exit(exitCode);
});