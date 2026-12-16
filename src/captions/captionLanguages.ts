/**
 * Caption languages, including Nigerian ones, and how each maps onto what the
 * speech model understands.
 *
 * Whisper (the built-in models) knows Yoruba and Hausa, and handles Nigerian
 * English as English. It has no Igbo or Nigerian Pidgin:
 *   - Pidgin is English-based, so it's decoded as English (spelling comes out
 *     anglicised: "wetin" may become "what in"). A Pidgin-tuned custom model
 *     does much better.
 *   - Igbo needs a custom model; Whisper would guess another language.
 * With a custom model we never force a language token: a fine-tuned model
 * keeps the language it was trained with in its generation_config, and
 * transformers.js uses that when none is passed (else English). It also
 * rejects codes Whisper doesn't know, such as "ig".
 *
 * Note: transformers.js does not detect the spoken language. With no
 * language set, built-in models assume English, so "Default" is labelled so.
 */

export type CaptionTask = "transcribe" | "translate";

export interface CaptionLanguage {
  /** Stored in settings. "" = auto-detect. */
  code: string;
  label: string;
  /** Code passed to Whisper; null = let the model decide. */
  whisperCode: string | null;
  /** Shown under the picker. */
  note?: string;
  /** Built-in models can't do this language well; suggest a custom model. */
  needsCustomModel?: boolean;
  /** The note only asks for Best quality; hide it once Best is picked. */
  suggestsBest?: boolean;
  group: "nigeria" | "other";
}

export const CAPTION_LANGUAGES: CaptionLanguage[] = [
  { code: "", label: "Default (English)", whisperCode: null, group: "other" },
  {
    code: "en-NG",
    label: "Nigerian English",
    whisperCode: "en",
    note: "Best with Best or Accurate quality. Add names and slang under Word fixes.",
    group: "nigeria",
  },
  {
    code: "pcm",
    label: "Nigerian Pidgin",
    whisperCode: "en",
    note: "Built-in models write Pidgin as English. A Pidgin custom model spells it properly.",
    group: "nigeria",
  },
  {
    code: "yo",
    label: "Yoruba",
    whisperCode: "yo",
    note: "Use Best quality; Fast and Accurate are weak on Yoruba.",
    suggestsBest: true,
    group: "nigeria",
  },
  {
    code: "ha",
    label: "Hausa",
    whisperCode: "ha",
    note: "Use Best quality; Fast and Accurate are weak on Hausa.",
    suggestsBest: true,
    group: "nigeria",
  },
  {
    code: "ig",
    label: "Igbo",
    whisperCode: null,
    note: "Built-in models don't know Igbo and would write it as English. Choose Custom model and add an Igbo model.",
    needsCustomModel: true,
    group: "nigeria",
  },
  { code: "en", label: "English", whisperCode: "en", group: "other" },
  { code: "fr", label: "French", whisperCode: "fr", group: "other" },
  { code: "af", label: "Afrikaans", whisperCode: "af", group: "other" },
  { code: "pt", label: "Portuguese", whisperCode: "pt", group: "other" },
  { code: "es", label: "Spanish", whisperCode: "es", group: "other" },
  { code: "de", label: "German", whisperCode: "de", group: "other" },
  { code: "sw", label: "Swahili", whisperCode: "sw", group: "other" },
];

export function findCaptionLanguage(code: string): CaptionLanguage | undefined {
  return CAPTION_LANGUAGES.find((lang) => lang.code === code);
}

/** Tip to show under the language picker for the chosen model, if any. */
export function languageNoteFor(code: string, model: string): { text: string; warning: boolean } | null {
  const lang = findCaptionLanguage(code);
  if (!lang?.note || model === "custom") return null;
  if (lang.suggestsBest && model === "best") return null;
  return { text: lang.note, warning: Boolean(lang.needsCustomModel) };
}

/**
 * Language and task to send to the speech model.
 * - Custom models: no language token (see top of file); translate is still
 *   passed, and a model that can't translate just transcribes.
 * - Unknown stored codes (older settings) pass through if they look like a
 *   Whisper code, else auto-detect.
 */
export function resolveSpeechOptions(
  code: string,
  task: CaptionTask,
  usingCustomModel: boolean,
): { language?: string; task: CaptionTask } {
  if (usingCustomModel) return { task };
  const known = findCaptionLanguage(code);
  const whisperCode = known ? known.whisperCode : /^[a-z]{2,3}$/.test(code) ? code : null;
  return whisperCode ? { language: whisperCode, task } : { task };
}

/** A Hugging Face repo id like "owner/whisper-small-yoruba". */
export function isValidModelRepo(repo: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(repo.trim()) && !repo.includes("..");
}

// ── Word fixes ─────────────────────────────────────────────────────────────

export interface WordFix {
  from: string;
  to: string;
}

/**
 * Parse "wrong => right" lines (also "->" or "="). Blank lines and lines
 * starting with # are ignored.
 */
export function parseWordFixes(text: string): WordFix[] {
  const fixes: WordFix[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^(.+?)\s*(?:=>|->|=)\s*(.*)$/);
    if (!match) continue;
    const from = match[1].trim();
    const to = match[2].trim();
    if (from) fixes.push({ from, to });
  }
  return fixes;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Apply word fixes as whole words/phrases, ignoring case. If the matched text
 * starts with a capital and the fix is lower-case, the first letter is kept
 * capitalised (sentence starts).
 */
export function applyWordFixes(text: string, fixes: WordFix[]): string {
  let out = text;
  for (const { from, to } of fixes) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(from)}(?![\\p{L}\\p{N}])`, "giu");
    out = out.replace(pattern, (match) => {
      if (!to) return "";
      const startsUpper = match[0] !== match[0].toLowerCase();
      const toStartsLower = to[0] === to[0].toLowerCase() && to[0] !== to[0].toUpperCase();
      return startsUpper && toStartsLower ? to[0].toUpperCase() + to.slice(1) : to;
    });
  }
  return out.replace(/ {2,}/g, " ").trim();
}
