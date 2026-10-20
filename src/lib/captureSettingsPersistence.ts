/**
 * captureSettingsPersistence
 *
 * Capture settings survive restarts. Without this, every launch silently
 * reverts to whatever the defaults were on the day the build shipped, which is
 * the single most common complaint about desktop recorders.
 *
 * Storage failures are swallowed: a full or blocked disk must never prevent a
 * recording from starting.
 */

import {
  DEFAULT_CAPTURE_SETTINGS,
  normalizeCaptureSettings,
  type CaptureSettings,
} from "@/lib/captureSettings";

const STORAGE_KEY = "screenrec-capture-settings";

export function loadCaptureSettings(): CaptureSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CAPTURE_SETTINGS };
    return normalizeCaptureSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CAPTURE_SETTINGS };
  }
}

export function saveCaptureSettings(settings: CaptureSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch (e) {
    console.warn("[CaptureSettingsPersistence] Failed to save capture settings:", e);
  }
}

export function clearCaptureSettings(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (e) {
    console.warn("[CaptureSettingsPersistence] Failed to clear storage:", e);
  }
}