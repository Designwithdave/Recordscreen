/**
 * Caption preferences shared by the recorder and the editor, persisted in
 * localStorage. Read with `useCaptionSettings()`; write with
 * `updateCaptionSettings()`.
 */
import { useEffect, useSyncExternalStore, useState } from "react";
import { captionEngine, type CaptionEngineStatus, type CaptionModelId } from "./captionEngine";

export interface CaptionSettings {
  /** Transcribe the microphone while recording. */
  liveCaptions: boolean;
  /** Model used for "Generate captions" (live always uses the fast model). */
  model: CaptionModelId;
  /** ISO 639-1 code (e.g. "en", "af"); empty = auto-detect. */
  language: string;
}

const STORAGE_KEY = "screenrec.captionSettings.v1";

export const DEFAULT_CAPTION_SETTINGS: CaptionSettings = {
  liveCaptions: false,
  model: "accurate",
  language: "",
};

function read(): CaptionSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CAPTION_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<CaptionSettings>;
    return {
      liveCaptions: typeof parsed.liveCaptions === "boolean" ? parsed.liveCaptions : DEFAULT_CAPTION_SETTINGS.liveCaptions,
      model: parsed.model === "fast" || parsed.model === "accurate" ? parsed.model : DEFAULT_CAPTION_SETTINGS.model,
      language: typeof parsed.language === "string" ? parsed.language : "",
    };
  } catch {
    return DEFAULT_CAPTION_SETTINGS;
  }
}

let current: CaptionSettings | null = null;
const listeners = new Set<() => void>();

export function getCaptionSettings(): CaptionSettings {
  if (!current) current = typeof window === "undefined" ? DEFAULT_CAPTION_SETTINGS : read();
  return current;
}

export function updateCaptionSettings(patch: Partial<CaptionSettings>): void {
  current = { ...getCaptionSettings(), ...patch };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Storage can be unavailable; the setting still applies for this session.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      current = read();
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useCaptionSettings(): CaptionSettings {
  return useSyncExternalStore(subscribe, getCaptionSettings, () => DEFAULT_CAPTION_SETTINGS);
}

export function useCaptionEngineStatus(): CaptionEngineStatus {
  const [status, setStatus] = useState(captionEngine.getStatus());
  useEffect(() => captionEngine.subscribe(setStatus), []);
  return status;
}

export const CAPTION_LANGUAGES: { code: string; label: string }[] = [
  { code: "", label: "Auto-detect" },
  { code: "en", label: "English" },
  { code: "af", label: "Afrikaans" },
  { code: "fr", label: "French" },
  { code: "pt", label: "Portuguese" },
  { code: "es", label: "Spanish" },
  { code: "de", label: "German" },
  { code: "sw", label: "Swahili" },
];
