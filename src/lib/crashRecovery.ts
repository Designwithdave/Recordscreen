/**
 * Crash Recovery System
 *
 * Dual-layer persistence:
 *   1. localStorage (instant, survives renderer crash)
 *   2. Disk file via IPC (survives full Electron crash / power failure)
 *
 * On recording start, a `cursor-recovery.json` is written to disk
 * via the native bridge. On next launch, it is checked BEFORE the
 * main UI loads and the original cursor scheme is restored.
 */

import { nativeBridge, isElectron } from "./nativeBridge";

const RECOVERY_STORAGE_KEY = "screenrec_crash_recovery";
const RECOVERY_FILENAME = "cursor-recovery.json";

export interface CrashRecoveryData {
  recordingActive: boolean;
  originalTheme: string;
  appliedPackId: string;
  timestamp: number;
}

// ── localStorage layer ─────────────────────────────────────────────────────

function localStorageWrite(data: CrashRecoveryData): void {
  try {
    localStorage.setItem(RECOVERY_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // localStorage may be unavailable
  }
}

function localStorageRead(): CrashRecoveryData | null {
  try {
    const raw = localStorage.getItem(RECOVERY_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as CrashRecoveryData;
    if (!data || typeof data.recordingActive !== "boolean") return null;
    return data;
  } catch {
    return null;
  }
}

function localStorageClear(): void {
  try {
    localStorage.removeItem(RECOVERY_STORAGE_KEY);
  } catch {
    // Best-effort
  }
}

// ── Disk layer (via IPC) ───────────────────────────────────────────────────

function diskWrite(data: CrashRecoveryData): void {
  if (!isElectron()) return;
  try {
    nativeBridge.writeCrashRecoveryFile(JSON.stringify(data, null, 2), RECOVERY_FILENAME);
  } catch {
    // IPC may fail silently
  }
}

function diskClear(): void {
  if (!isElectron()) return;
  try {
    nativeBridge.deleteCrashRecoveryFile(RECOVERY_FILENAME);
  } catch {
    // Best-effort
  }
}

// ── Public API ──────────────────────────────────────────────────────────────

export function writeCrashRecoveryFile(data: CrashRecoveryData): void {
  localStorageWrite(data);
  diskWrite(data);
}

export function readCrashRecoveryFile(): CrashRecoveryData | null {
  return localStorageRead();
}

export function clearCrashRecoveryFile(): void {
  localStorageClear();
  diskClear();
}

export function detectUnfinishedSession(): boolean {
  const data = readCrashRecoveryFile();
  if (data && data.recordingActive) return true;

  // Also check disk layer — stored file may outlive localStorage
  if (isElectron()) {
    try {
      const diskData = nativeBridge.readCrashRecoveryFileSync(RECOVERY_FILENAME);
      if (diskData) {
        try {
          const parsed = JSON.parse(diskData) as CrashRecoveryData;
          if (parsed && parsed.recordingActive) {
            // Restore localStorage from disk so subsequent calls work
            localStorageWrite(parsed);
            return true;
          }
        } catch {
          // Invalid JSON, ignore
        }
      }
    } catch {
      // IPC not available
    }
  }

  return false;
}

export function restoreFromCrashRecovery(): void {
  clearCrashRecoveryFile();
}

export function getUnfinishedSessionData(): CrashRecoveryData | null {
  const data = readCrashRecoveryFile();
  if (data?.recordingActive) return data;

  // Try disk as fallback
  if (isElectron()) {
    try {
      const diskData = nativeBridge.readCrashRecoveryFileSync(RECOVERY_FILENAME);
      if (diskData) {
        const parsed = JSON.parse(diskData) as CrashRecoveryData;
        if (parsed?.recordingActive) return parsed;
      }
    } catch {
      // Ignore
    }
  }

  return null;
}
