/**
 * Recording Cursor Manager — Full Implementation
 *
 * Lifecycle:
 *   1. previewCursor(packId)  — instant preview when user clicks a theme
 *   2. captureCurrentCursor()  — backup current Windows cursor scheme
 *   3. applyTheme(packId)     — apply selected theme before recording
 *   4. restoreOriginalCursor() — restore after recording / on cancel
 *   5. recoverFromCrash()     — restore on next launch if crashed
 *
 * All operations log to console with [CursorManager] prefix for auditability.
 */

import type { CursorPack } from "./cursorPack";
import { getCursorPack, validateCursorPack } from "./cursorPack";
import { nativeBridge, isElectron } from "./nativeBridge";
import {
  writeCrashRecoveryFile,
  clearCrashRecoveryFile,
  detectUnfinishedSession,
  restoreFromCrashRecovery,
  type CrashRecoveryData,
} from "./crashRecovery";

export type CursorManagerState = "idle" | "capturing" | "captured" | "applying" | "applied" | "restoring" | "error";

export interface OriginalCursorSnapshot {
  packId: string | null;
  schemeName: string;
  values: Record<string, string>;
  timestamp: number;
}

export interface CursorManagerEvents {
  onThemeApplied?: (packId: string) => void;
  onThemeRestored?: () => void;
  onError?: (error: Error) => void;
  onStateChange?: (state: CursorManagerState) => void;
  onLog?: (level: "info" | "warn" | "error", message: string, data?: unknown) => void;
}

const LOG_PREFIX = "[CursorManager]";

export class CursorManager {
  private _state: CursorManagerState = "idle";
  private _snapshot: OriginalCursorSnapshot | null = null;
  private _currentPackId: string | null = null;
  private _events: CursorManagerEvents;
  /**
   * True once this manager has actually written to the Windows cursor scheme.
   *
   * `restoreOriginalCursor()` used to call the native restore unconditionally,
   * and the native side responds to "no backup" by writing the stock aero paths
   * over all 17 roles. In the default `system` source mode nothing was ever
   * applied, so simply recording and stopping silently discarded a user's
   * third-party scheme (Cursors.org etc.). Restores are now gated on this flag.
   */
  private _systemCursorMutated = false;

  constructor(events: CursorManagerEvents = {}) {
    this._events = events;
  }

  get state(): CursorManagerState {
    return this._state;
  }

  get currentPackId(): string | null {
    return this._currentPackId;
  }

  get snapshot(): OriginalCursorSnapshot | null {
    return this._snapshot;
  }

  /** True once a theme or preview has been written to the Windows scheme. */
  get hasMutatedSystemCursor(): boolean {
    return this._systemCursorMutated;
  }

  // ── Logging ──────────────────────────────────────────────────────────────

  private log(level: "info" | "warn" | "error", message: string, data?: unknown): void {
    const prefix = `${LOG_PREFIX} [${level.toUpperCase()}]`;
    switch (level) {
      case "info":
        console.log(prefix, message, data ?? "");
        break;
      case "warn":
        console.warn(prefix, message, data ?? "");
        break;
      case "error":
        console.error(prefix, message, data ?? "");
        break;
    }
    this._events.onLog?.(level, message, data);
  }

  private setState(state: CursorManagerState): void {
    const prev = this._state;
    this._state = state;
    this.log("info", `State: ${prev} → ${state}`);
    this._events.onStateChange?.(state);
  }

  // ── Instant Preview ──────────────────────────────────────────────────────

  /**
   * Instantly preview a cursor theme by applying just the arrow + pointer
   * cursor, without waiting for a recording.
   *
   * Takes its own snapshot first. A preview writes to the same Windows registry
   * a recording does, so it needs the same backup + crash-recovery marker —
   * without them, crashing after clicking a pack left the user's cursor
   * replaced with nothing to restore from on the next launch.
   */
  async previewCursor(packId: string): Promise<void> {
    this.log("info", `previewCursor: ${packId}`);

    const pack = getCursorPack(packId);
    if (!pack) {
      this.log("error", `previewCursor failed: pack not found "${packId}"`);
      throw new Error(`Cursor pack not found: ${packId}`);
    }

    this._currentPackId = packId;

    if (!isElectron()) {
      this.log("warn", "previewCursor: not in Electron, skipping native cursor change");
      return;
    }

    // Idempotent: reuses the existing snapshot rather than capturing the theme
    // we may have already previewed.
    await this.captureCurrentCursor();

    const defaultCursor = pack.cursors.default;
    if (!defaultCursor || !defaultCursor.svg) {
      this.log("error", `previewCursor: no default cursor asset in pack "${packId}"`);
      return;
    }

    const pointerCursor = pack.cursors.pointer;

    this.log("info", `previewCursor: uploading cursors for "${pack.name}"`);

    try {
      const result = await nativeBridge.applySingleCursor("default", {
        svg: defaultCursor.svg,
        width: defaultCursor.width,
        height: defaultCursor.height,
        hotspotX: defaultCursor.hotspotX,
        hotspotY: defaultCursor.hotspotY,
      });

      if (result.ok) {
        this._systemCursorMutated = true;
        this.log("info", `previewCursor: ✅ applied "${pack.name}" default cursor`);
      } else {
        this.log("error", `previewCursor: ❌ failed "${pack.name}" default — ${result.error}`);
      }

      if (pointerCursor?.svg) {
        const ptrResult = await nativeBridge.applySingleCursor("pointer", {
          svg: pointerCursor.svg,
          width: pointerCursor.width,
          height: pointerCursor.height,
          hotspotX: pointerCursor.hotspotX,
          hotspotY: pointerCursor.hotspotY,
        });

        if (ptrResult.ok) {
          this._systemCursorMutated = true;
          this.log("info", `previewCursor: ✅ applied "${pack.name}" pointer cursor`);
        } else {
          this.log("error", `previewCursor: ❌ failed "${pack.name}" pointer — ${ptrResult.error}`);
        }
      }
    } catch (e) {
      this.log("error", `previewCursor: exception`, e);
    }
  }

  /**
   * Apply a full cursor theme — all cursor types.
   * Caller should have already captured the current scheme.
   */
  async applyFullTheme(packId: string): Promise<void> {
    this.log("info", `applyFullTheme: ${packId}`);
    this.setState("applying");

    const pack = getCursorPack(packId);
    if (!pack) {
      this.setState("error");
      throw new Error(`Cursor pack not found: ${packId}`);
    }

    this._currentPackId = packId;

    if (!isElectron()) {
      this.log("warn", "applyFullTheme: not in Electron, cursor will be composited at export only");
      this.setState("applied");
      this._events.onThemeApplied?.(packId);
      return;
    }

    // Convert pack cursors to the asset format expected by native bridge
    const assets: Record<string, { svg: string; width: number; height: number; hotspotX: number; hotspotY: number }> = {};
    let validCount = 0;

    for (const [type, cursor] of Object.entries(pack.cursors)) {
      if (!cursor || !cursor.svg) {
        this.log("warn", `applyFullTheme: skipping ${type} — no SVG`);
        continue;
      }
      if (!cursor.svg.includes("<svg")) {
        this.log("warn", `applyFullTheme: skipping ${type} — invalid SVG`);
        continue;
      }
      assets[type] = {
        svg: cursor.svg,
        width: cursor.width,
        height: cursor.height,
        hotspotX: cursor.hotspotX,
        hotspotY: cursor.hotspotY,
      };
      validCount++;
    }

    this.log("info", `applyFullTheme: ${validCount} valid cursor types, sending to native`);

    try {
      const result = await nativeBridge.applyCursorTheme(assets);

      if (!result.ok) {
        this.log("error", `applyFullTheme: ❌ failed — ${result.error}`);
        this.setState("error");
        throw new Error(result.error ?? "Failed to apply cursor theme");
      }

      // The main process applies role by role, so `ok` covers "the registry write
      // and the Windows reload worked" — not "every role got the pack's art".
      // Previously `validCount` (assets *sent*) was logged as if it were the
      // number of cursors actually installed, so a half-applied pack reported
      // full success.
      const report = result.report;
      if (report) {
        if (report.failed.length > 0) {
          this.log(
            "warn",
            `applyFullTheme: ⚠ ${report.failed.length} role(s) failed — ` +
              report.failed.map((f) => `${f.role} (${f.error})`).join("; ")
          );
        }
        if (report.substituted.length > 0) {
          this.log(
            "warn",
            `applyFullTheme: ⚠ ${report.substituted.length} role(s) fell back to a generic shape: ` +
              report.substituted.join(", ")
          );
        }
        if (report.skippedAliases.length > 0) {
          this.log(
            "info",
            `applyFullTheme: ${report.skippedAliases.length} alias role(s) skipped (same Windows cursor as another role)`
          );
        }
      }

      this._systemCursorMutated = true;
      this.setState("applied");
      this._events.onThemeApplied?.(packId);

      if (result.degraded) {
        this.log("warn", `applyFullTheme: applied to "${pack.name}" with fallbacks — check the log for which roles`);
      } else {
        this.log("info", `applyFullTheme: ✅ "${pack.name}" applied to every role`);
      }
    } catch (e) {
      this.setState("error");
      const err = e instanceof Error ? e : new Error(String(e));
      this.log("error", `applyFullTheme: exception`, err.message);
      this._events.onError?.(err);
      throw err;
    }
  }

  // ── Capture Current Cursor ───────────────────────────────────────────────

  async captureCurrentCursor(): Promise<OriginalCursorSnapshot> {
    // Don't re-capture if we already have a snapshot — this would overwrite
    // the original backup with the previewed theme.
    if (this._snapshot) {
      this.log("info", "captureCurrentCursor: already captured, reusing existing snapshot");
      return this._snapshot;
    }

    this.log("info", "captureCurrentCursor: reading current Windows cursor scheme");
    this.setState("capturing");

    try {
      let snapshot: OriginalCursorSnapshot;

      if (isElectron()) {
        const result = await nativeBridge.captureCurrentCursorScheme();

        if (result.ok && result.values) {
          snapshot = {
            packId: null,
            schemeName: result.schemeName ?? "Unknown",
            values: result.values,
            timestamp: Date.now(),
          };
          this.log("info", `captureCurrentCursor: ✅ captured "${snapshot.schemeName}" with ${Object.keys(snapshot.values).length} values`);
        } else {
          this.log("warn", `captureCurrentCursor: ⚠ capture returned error — ${result.error}, using fallback`);
          snapshot = {
            packId: null,
            schemeName: "Unknown",
            values: {},
            timestamp: Date.now(),
          };
        }
      } else {
        this.log("info", "captureCurrentCursor: browser mode — snapshot is a no-op");
        snapshot = {
          packId: null,
          schemeName: "Browser",
          values: {},
          timestamp: Date.now(),
        };
      }

      this._snapshot = snapshot;
      this.setState("captured");
      return snapshot;
    } catch (e) {
      this.setState("error");
      const err = e instanceof Error ? e : new Error(String(e));
      this.log("error", `captureCurrentCursor: ❌ exception — ${err.message}`);
      this._events.onError?.(err);
      throw err;
    }
  }

  // ── Prepare for Recording ────────────────────────────────────────────────

  async prepareForRecording(packId: string): Promise<void> {
    this.log("info", `prepareForRecording: validating theme "${packId}"`);

    // ── Step 1: Validate theme assets ──────────────────────────────────────
    const validation = validateCursorPack(packId);
    if (!validation.valid) {
      const msg = `Theme validation failed for "${packId}": ${validation.errors.join("; ")}`;
      this.log("error", msg);
      throw new Error(msg);
    }
    this.log("info", `prepareForRecording: ✅ theme validated — all required cursors present`);

    this.log("info", `prepareForRecording: backing up + applying theme "${packId}"`);

    await this.captureCurrentCursor();
    await this.applyFullTheme(packId);

    const recoveryData: CrashRecoveryData = {
      recordingActive: true,
      originalTheme: this._snapshot?.schemeName ?? "Unknown",
      appliedPackId: packId,
      timestamp: Date.now(),
    };
    writeCrashRecoveryFile(recoveryData);
    this.log("info", "prepareForRecording: ✅ crash recovery file written (localStorage + disk)");

    // ── Write cursor-session.json for main process crash recovery ──────────
    if (isElectron()) {
      try {
        await nativeBridge.writeCursorSessionState({
          recording: true,
          theme: packId,
          backupExists: true,
        });
        this.log("info", "prepareForRecording: ✅ cursor-session.json written");
      } catch (e) {
        this.log("warn", "prepareForRecording: failed to write cursor-session.json", e);
      }
    }
  }

  // ── Restore ──────────────────────────────────────────────────────────────

  async restoreOriginalCursor(): Promise<void> {
    // Nothing was ever written to the Windows scheme (the default `system`
    // source mode). Calling through anyway made the native side reset all 17
    // roles to the stock aero cursors, discarding a third-party scheme the
    // user had installed and never touched.
    if (!this._systemCursorMutated) {
      this.log("info", "restoreOriginalCursor: no theme was applied — leaving the system cursor untouched");
      this._currentPackId = null;
      this.setState("idle");
      this._events.onThemeRestored?.();
      return;
    }

    this.log("info", `restoreOriginalCursor: state=${this._state}, hasSnapshot=${!!this._snapshot}`);
    this.setState("restoring");

    try {
      if (isElectron()) {
        if (this._snapshot && Object.keys(this._snapshot.values).length > 0) {
          this.log("info", `restoreOriginalCursor: restoring "${this._snapshot.schemeName}" via native bridge`);
        } else {
          this.log("info", "restoreOriginalCursor: no snapshot — telling Electron to reset to Windows defaults");
        }
        const result = await nativeBridge.restoreOriginalCursorScheme();

        if (result.ok) {
          this.log("info", "restoreOriginalCursor: ✅ restored via native bridge");
        } else {
          // Keep every recovery marker: the only record that a replacement is
          // outstanding lives in those files, and the next launch is the last
          // chance to retry. Clearing them on failure is what left users stuck
          // with a replaced cursor and no way back.
          this.log("error", `restoreOriginalCursor: ❌ restore failed — ${result.error}. Recovery markers kept for retry.`);
          this.setState("error");
          const err = new Error(result.error ?? "Failed to restore cursor scheme");
          this._events.onError?.(err);
          throw err;
        }
      } else {
        this.log("info", "restoreOriginalCursor: browser mode — no native cursor to restore");
      }

      clearCrashRecoveryFile();

      // Delete cursor-session.json after successful restore
      if (isElectron()) {
        try {
          await nativeBridge.deleteCursorSessionState();
          this.log("info", "restoreOriginalCursor: ✅ cursor-session.json deleted");
        } catch {
          // Best-effort
        }
      }

      this._snapshot = null;
      this._currentPackId = null;
      this._systemCursorMutated = false;
      this.setState("idle");
      this._events.onThemeRestored?.();
    } catch (e) {
      this.setState("error");
      const err = e instanceof Error ? e : new Error(String(e));
      this.log("error", `restoreOriginalCursor: ❌ exception — ${err.message}`);
      this._events.onError?.(err);
      throw err;
    }
  }

  async forceRestore(): Promise<void> {
    this.log("info", "forceRestore: restoring regardless of state");
    try {
      await this.restoreOriginalCursor();
    } catch {
      // Leave the markers in place so startup recovery can retry. Only reset the
      // in-memory bookkeeping.
      this.log("warn", "forceRestore: restore failed — recovery markers kept for startup retry");
      this._state = "idle";
      this._snapshot = null;
      this._currentPackId = null;
      this._systemCursorMutated = false;
    }
  }

  // ── Crash Recovery ───────────────────────────────────────────────────────

  static async recoverFromCrash(): Promise<boolean> {
    console.log(`${LOG_PREFIX} [CRASH-RECOVERY] Checking for unfinished session...`);

    if (!detectUnfinishedSession()) {
      console.log(`${LOG_PREFIX} [CRASH-RECOVERY] No unfinished session detected`);
      return false;
    }

    console.log(`${LOG_PREFIX} [CRASH-RECOVERY] Unfinished session found — restoring cursor`);

    try {
      if (isElectron()) {
        const result = await nativeBridge.restoreOriginalCursorScheme();
        if (result.ok) {
          console.log(`${LOG_PREFIX} [CRASH-RECOVERY] ✅ Cursor restored`);
          try { await nativeBridge.deleteCursorSessionState(); } catch { /* best-effort */ }
        } else {
          // Do not clear: the session file is what makes the main process retry
          // this restore on its next startup.
          console.warn(
            `${LOG_PREFIX} [CRASH-RECOVERY] ⚠ Restore failed: ${result.error} — recovery markers kept for the next launch`
          );
          return false;
        }
      }
      restoreFromCrashRecovery();
      console.log(`${LOG_PREFIX} [CRASH-RECOVERY] Recovery file cleared`);
      return true;
    } catch (e) {
      console.error(`${LOG_PREFIX} [CRASH-RECOVERY] ❌ Failed:`, e);
      clearCrashRecoveryFile();
      if (isElectron()) {
        try { await nativeBridge.deleteCursorSessionState(); } catch { /* best-effort */ }
      }
      return false;
    }
  }
}

let _globalCursorManager: CursorManager | null = null;

export function getCursorManager(): CursorManager {
  if (!_globalCursorManager) {
    _globalCursorManager = new CursorManager();
  }
  return _globalCursorManager;
}

export function createCursorManager(events?: CursorManagerEvents): CursorManager {
  _globalCursorManager = new CursorManager(events);
  return _globalCursorManager;
}
