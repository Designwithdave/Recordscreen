/**
 * captureSettingsStore
 *
 * The one owner of capture settings. Previously these lived as `useState` in
 * `ScreenRecorder` and were mirrored by hand in two other components, which is
 * how the same "Frame Rate" control ended up offering different options in
 * different places.
 *
 * Every mutation re-derives the preset (see `updateCaptureSettings`) and
 * persists, so there is exactly one write path.
 */

import { create } from "zustand";
import {
  DEFAULT_CAPTURE_SETTINGS,
  applyPreset,
  updateCaptureSettings,
  type CaptureSettings,
  type QualityPresetId,
} from "@/lib/captureSettings";
import {
  loadCaptureSettings,
  saveCaptureSettings,
  clearCaptureSettings,
} from "@/lib/captureSettingsPersistence";

interface CaptureSettingsStoreState {
  settings: CaptureSettings;

  /** Replaces one field and re-derives the preset. */
  update: <K extends keyof CaptureSettings>(key: K, value: CaptureSettings[K]) => void;
  /** Applies a preset wholesale, keeping audio settings as-is. */
  applyPreset: (preset: QualityPresetId) => void;
  persist: () => void;
  hydrate: () => void;
  reset: () => void;
}

export const useCaptureSettingsStore = create<CaptureSettingsStoreState>((set, get) => ({
  settings: { ...DEFAULT_CAPTURE_SETTINGS },

  update: (key, value) => {
    set((state) => ({
      settings: updateCaptureSettings(state.settings, key, value),
    }));
    get().persist();
  },

  applyPreset: (preset) => {
    set((state) => ({
      settings: applyPreset(state.settings, preset),
    }));
    get().persist();
  },

  persist: () => {
    saveCaptureSettings(get().settings);
  },

  hydrate: () => {
    set({ settings: loadCaptureSettings() });
  },

  reset: () => {
    clearCaptureSettings();
    set({ settings: { ...DEFAULT_CAPTURE_SETTINGS } });
  },
}));