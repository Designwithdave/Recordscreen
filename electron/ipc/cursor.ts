/**
 * Cursor IPC Handlers — Electron main process
 *
 * Handles:
 *   cursor:getPosition          → one-shot current cursor screen position
 *   cursor:getMonitorDpi        → DPI scale factor for the monitor under the cursor
 *   cursor:capture-scheme       → capture current Windows cursor scheme
 *   cursor:apply-theme          → apply a cursor theme (assets) to Windows
 *   cursor:restore-scheme       → restore the original cursor scheme
 *   cursor:apply-single-cursor  → apply a single cursor for instant preview
 */

import { ipcMain, screen } from "electron";
import {
  captureCursorScheme,
  applyCursorTheme,
  restoreCursorScheme,
  applySingleCursor,
  hasBackup,
  writeCursorSessionState,
  readCursorSessionState,
  deleteCursorSessionState,
  validateThemeAssets,
  recoverFromCrashStartup,
} from "../services/cursor-theme";
import {
  testApplyCursor,
  testRestoreCursor,
  testBackupCursor,
  testKnownGoodCursor,
  testApplyToRole,
  hasBackup as hasTestBackup,
} from "../services/windowsCursorService";

export function registerCursorHandlers(): void {
  ipcMain.handle("cursor:getPosition", async () => {
    const pt = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(pt);
    const bounds = display.bounds;
    return {
      x: pt.x - bounds.x,
      y: pt.y - bounds.y,
      screenX: pt.x,
      screenY: pt.y,
      displayId: String(display.id),
    };
  });

  ipcMain.handle("cursor:getMonitorDpi", async () => {
    const pt = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(pt);
    return {
      scaleFactor: display.scaleFactor,
      displayId: String(display.id),
    };
  });

  // ── Cursor Theme API ─────────────────────────────────────────────────────

  ipcMain.handle("cursor:capture-scheme", async () => {
    try {
      const snapshot = await captureCursorScheme();
      return { ok: true, data: snapshot };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Failed to capture cursor scheme",
      };
    }
  });

  ipcMain.handle(
    "cursor:apply-theme",
    async (_event, assets: Record<string, { svg: string; width: number; height: number; hotspotX: number; hotspotY: number }>) => {
      try {
        if (!assets || Object.keys(assets).length === 0) {
          return { ok: false, error: "No cursor assets provided" };
        }
        await applyCursorTheme(assets);
        return { ok: true };
      } catch (e) {
        return {
          ok: false,
          error: e instanceof Error ? e.message : "Failed to apply cursor theme",
        };
      }
    }
  );

  ipcMain.handle("cursor:restore-scheme", async () => {
    try {
      await restoreCursorScheme();
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Failed to restore cursor scheme",
      };
    }
  });

  ipcMain.handle(
    "cursor:apply-single-cursor",
    async (_event, role: string, asset: { svg: string; width: number; height: number; hotspotX: number; hotspotY: number }) => {
      try {
        await applySingleCursor(role, asset);
        return { ok: true };
      } catch (e) {
        return {
          ok: false,
          error: e instanceof Error ? e.message : "Failed to apply single cursor",
        };
      }
    }
  );

  ipcMain.handle("cursor:has-backup", async () => {
    return { exists: hasBackup() };
  });

  // ── Cursor Session (Crash Recovery) ─────────────────────────────────────

  ipcMain.handle(
    "cursor:write-session",
    async (_event, state: { recording: boolean; theme: string; backupExists: boolean }) => {
      try {
        writeCursorSessionState(state);
        return { ok: true };
      } catch (e) {
        return {
          ok: false,
          error: e instanceof Error ? e.message : "Failed to write cursor session",
        };
      }
    }
  );

  ipcMain.handle("cursor:read-session", async () => {
    try {
      const state = readCursorSessionState();
      return { ok: true, data: state };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Failed to read cursor session",
      };
    }
  });

  ipcMain.handle("cursor:delete-session", async () => {
    try {
      deleteCursorSessionState();
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Failed to delete cursor session",
      };
    }
  });

  ipcMain.handle("cursor:validate-theme", async (_event, assets: Record<string, unknown>) => {
    const result = validateThemeAssets(assets);
    return { ok: true, valid: result.valid, missing: result.missing };
  });

  ipcMain.handle("cursor:recover-startup", async () => {
    try {
      const recovered = await recoverFromCrashStartup();
      return { ok: true, recovered };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Failed to recover from crash",
      };
    }
  });

  // ── POC: Minimal cursor test (no themes, no packs) ─────────────────────

  ipcMain.handle("cursor:test-apply", async () => {
    try {
      console.log("[CursorPOC] [IPC] cursor:test-apply received");
      const result = await testApplyCursor();
      return result; // full Win32 diagnostics
    } catch (e) {
      console.error("[CursorPOC] [IPC] Apply failed:", e);
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Unknown error",
        category: "IPC_EXCEPTION",
        diagnostics: {},
      };
    }
  });

  ipcMain.handle("cursor:test-restore", async () => {
    try {
      console.log("[CursorPOC] [IPC] cursor:test-restore received");
      const result = await testRestoreCursor();
      return result; // full Win32 diagnostics
    } catch (e) {
      console.error("[CursorPOC] [IPC] Restore failed:", e);
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Unknown error",
        category: "IPC_EXCEPTION",
        diagnostics: {},
      };
    }
  });

  ipcMain.handle("cursor:test-backup", async () => {
    try {
      console.log("[CursorPOC] [IPC] cursor:test-backup received");
      const backup = await testBackupCursor();
      return { ok: true, arrowPath: backup.arrowPath };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Unknown error" };
    }
  });

  ipcMain.handle("cursor:test-has-backup", async () => {
    return { exists: hasTestBackup() };
  });

  ipcMain.handle("cursor:test-known-good", async () => {
    try {
      console.log("[CursorPOC] [IPC] cursor:test-known-good received");
      const result = await testKnownGoodCursor();
      return result;
    } catch (e) {
      console.error("[CursorPOC] [IPC] Known-good apply failed:", e);
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Unknown error",
        category: "IPC_EXCEPTION",
        diagnostics: {},
      };
    }
  });

  ipcMain.handle("cursor:test-apply-role", async (_event, ocrRole: number) => {
    try {
      console.log(`[CursorPOC] [IPC] cursor:test-apply-role received for OCR role: ${ocrRole}`);
      const result = await testApplyToRole(ocrRole);
      return result;
    } catch (e) {
      console.error("[CursorPOC] [IPC] Role apply failed:", e);
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Unknown error",
        category: "IPC_EXCEPTION",
        diagnostics: {},
      };
    }
  });
}
