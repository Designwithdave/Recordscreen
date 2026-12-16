/**
 * Caption preferences shared by the recorder and the editor, persisted in
 * localStorage. Read with `useCaptionSettings()`; write with
 * `updateCaptionSettings()`.
 */
import { useEffect, useSyncExternalStore, useState } from "react";
import { captionEngine, type CaptionEngineStatus, type CaptionModelId } from "./captionEngine";
import {
  isValidModelRepo,
  parseWordFixes,
  resolveSpeechOptions,
  type CaptionTask,
  type WordFix,
} from "./captionLanguages";

export { CAPTION_LANGUAGES } from "./captionLanguages";

export interface CaptionSettings {
  /** Transcribe the microphone while recording. */
  liveCaptions: boolean;
  /** Model used for "Generate captions" (live always uses the fast model). */
  model: CaptionModelId;
  /** A CAPTION_LANGUAGES code (e.g. "en", "yo", "en-NG", "pcm"); empty = model default (English). */
  language: string;
  /** "translate" makes English captions from any spoken language. */
  task: CaptionTask;
  /** Hugging Face repo used when model is "custom". */
  customModelRepo: string;
  /** "wrong => right" lines applied to every caption (names, slang). */
  wordFixes: string;
}

const STORAGE_KEY = "screenrec.captionSettings.v1";

export const DEFAULT_CAPTION_SETTINGS: CaptionSettings = {
  liveCaptions: false,
  model: "accurate",
  language: "",
  task: "transcribe",
  customModelRepo: "",
  wordFixes: "",
};

const MODEL_IDS: CaptionModelId[] = ["fast", "accurate", "best", "custom"];

function read(): CaptionSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CAPTION_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<CaptionSettings>;
    return {
      liveCaptions: typeof parsed.liveCaptions === "boolean" ? parsed.liveCaptions : DEFAULT_CAPTION_SETTINGS.liveCaptions,
      model: parsed.model && MODEL_IDS.includes(parsed.model) ? parsed.model : DEFAULT_CAPTION_SETTINGS.model,
      language: typeof parsed.language === "string" ? parsed.language : "",
      task: parsed.task === "translate" ? "translate" : "transcribe",
      customModelRepo:
        typeof parsed.customModelRepo === "string" && isValidModelRepo(parsed.customModelRepo)
          ? parsed.customModelRepo.trim()
          : "",
      wordFixes: typeof parsed.wordFixes === "string" ? parsed.wordFixes : "",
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

/**
 * Everything a transcription call needs, worked out from the settings.
 * `forLive` always uses the Fast model, so live captions keep up with
 * speech on ordinary laptops; language, translate and word fixes still apply.
 */
export function speechRequestFromSettings(
  settings: CaptionSettings,
  { forLive = false }: { forLive?: boolean } = {},
): { model: CaptionModelId; customRepo?: string; language?: string; task: CaptionTask; wordFixes: WordFix[] } {
  const usingCustom = !forLive && settings.model === "custom" && isValidModelRepo(settings.customModelRepo);
  const model: CaptionModelId = forLive ? "fast" : usingCustom ? "custom" : settings.model === "custom" ? "best" : settings.model;
  return {
    model,
    customRepo: usingCustom ? settings.customModelRepo : undefined,
    ...resolveSpeechOptions(settings.language, settings.task, usingCustom),
    wordFixes: parseWordFixes(settings.wordFixes),
  };
}
