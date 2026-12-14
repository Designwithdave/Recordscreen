/**
 * Crash Recovery File I/O — Electron main process
 *
 * Provides disk-persisted crash recovery file operations.
 * Recovery files are stored in the system temp directory so they
 * survive Electron crashes and power failures.
 *
 * Channels:
 *   recovery:write     → async write JSON file to temp dir
 *   recovery:read-sync → synchronous read (used at startup before anything else)
 *   recovery:delete    → async delete recovery file
 */

import { ipcMain } from "electron";
import * as path from "path";
import * as fs from "fs";

function getRecoveryDir(): string {
  const dir = path.join(
    process.env.TEMP || process.env.TMP || require("os").tmpdir(),
    "screenrec-recovery"
  );
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

let recoveryHandlersRegistered = false;

export function registerRecoveryHandlers(): void {
  // See the note in `ipc/cursor.ts` — re-registration on window recreate would
  // otherwise throw and skip every remaining handler in the batch.
  if (recoveryHandlersRegistered) return;
  recoveryHandlersRegistered = true;

  ipcMain.handle(
    "recovery:write",
    async (_event, content: string, filename: string) => {
      try {
        const filePath = path.join(getRecoveryDir(), filename);
        fs.writeFileSync(filePath, content, "utf-8");
        console.log(`[Recovery] Wrote recovery file: ${filePath}`);
        return { ok: true };
      } catch (e) {
        console.error("[Recovery] Write failed:", e);
        return { ok: false };
      }
    }
  );

  // Synchronous read — used on app startup before async handlers are ready
  ipcMain.on("recovery:read-sync", (event, filename: string) => {
    try {
      const filePath = path.join(getRecoveryDir(), filename);
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, "utf-8");
        event.returnValue = content;
      } else {
        event.returnValue = null;
      }
    } catch (e) {
      console.warn("[Recovery] Read sync failed:", e);
      event.returnValue = null;
    }
  });

  ipcMain.handle(
    "recovery:delete",
    async (_event, filename: string) => {
      try {
        const filePath = path.join(getRecoveryDir(), filename);
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
          console.log(`[Recovery] Deleted recovery file: ${filePath}`);
        }
        return { ok: true };
      } catch (e) {
        console.warn("[Recovery] Delete failed:", e);
        return { ok: false };
      }
    }
  );
}
