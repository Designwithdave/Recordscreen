import { describe, expect, it } from "vitest";
import {
  applyWordFixes,
  CAPTION_LANGUAGES,
  isValidModelRepo,
  languageNoteFor,
  parseWordFixes,
  resolveSpeechOptions,
} from "./captionLanguages";
import { captionModelRepo } from "./captionEngine";
import { DEFAULT_CAPTION_SETTINGS, speechRequestFromSettings } from "./captionSettings";

describe("Nigerian caption languages", () => {
  it("lists Nigerian English, Pidgin, Yoruba, Hausa and Igbo", () => {
    const nigeria = CAPTION_LANGUAGES.filter((l) => l.group === "nigeria").map((l) => l.code);
    expect(nigeria).toEqual(["en-NG", "pcm", "yo", "ha", "ig"]);
  });

  it("maps each to what Whisper understands", () => {
    expect(resolveSpeechOptions("en-NG", "transcribe", false)).toEqual({ language: "en", task: "transcribe" });
    expect(resolveSpeechOptions("pcm", "transcribe", false)).toEqual({ language: "en", task: "transcribe" });
    expect(resolveSpeechOptions("yo", "transcribe", false)).toEqual({ language: "yo", task: "transcribe" });
    expect(resolveSpeechOptions("ha", "translate", false)).toEqual({ language: "ha", task: "translate" });
    // Whisper has no Igbo: don't force a wrong language.
    expect(resolveSpeechOptions("ig", "transcribe", false)).toEqual({ task: "transcribe" });
    expect(resolveSpeechOptions("", "translate", false)).toEqual({ task: "translate" });
  });

  it("never forces a language token on a custom model", () => {
    expect(resolveSpeechOptions("yo", "transcribe", true)).toEqual({ task: "transcribe" });
    expect(resolveSpeechOptions("ig", "translate", true)).toEqual({ task: "translate" });
  });

  it("keeps old stored codes working", () => {
    expect(resolveSpeechOptions("it", "transcribe", false)).toEqual({ language: "it", task: "transcribe" });
    expect(resolveSpeechOptions("xx-YY", "transcribe", false)).toEqual({ task: "transcribe" });
  });
});

describe("language tips", () => {
  it("shows the right tip for the chosen model", () => {
    expect(languageNoteFor("yo", "fast")?.text).toMatch(/Best/);
    expect(languageNoteFor("yo", "best")).toBeNull();
    expect(languageNoteFor("yo", "custom")).toBeNull();
    expect(languageNoteFor("ig", "accurate")).toMatchObject({ warning: true });
    expect(languageNoteFor("ig", "custom")).toBeNull();
    expect(languageNoteFor("en", "fast")).toBeNull();
  });
});

describe("model choice", () => {
  it("resolves repos, falling back to Best for an empty custom model", () => {
    expect(captionModelRepo("best")).toBe("onnx-community/whisper-small");
    expect(captionModelRepo("custom", "me/whisper-small-yoruba")).toBe("me/whisper-small-yoruba");
    expect(captionModelRepo("custom", "")).toBe("onnx-community/whisper-small");
  });

  it("validates Hugging Face repo names", () => {
    expect(isValidModelRepo("me/whisper-small-yoruba")).toBe(true);
    expect(isValidModelRepo("me")).toBe(false);
    expect(isValidModelRepo("me/../x")).toBe(false);
    expect(isValidModelRepo("https://huggingface.co/me/x")).toBe(false);
  });

  it("builds the request from settings; live always uses Fast", () => {
    const settings = {
      ...DEFAULT_CAPTION_SETTINGS,
      model: "custom" as const,
      customModelRepo: "me/igbo-asr",
      language: "ig",
      task: "translate" as const,
      wordFixes: "ogre => oga",
    };
    expect(speechRequestFromSettings(settings)).toEqual({
      model: "custom",
      customRepo: "me/igbo-asr",
      task: "translate",
      wordFixes: [{ from: "ogre", to: "oga" }],
    });
    expect(speechRequestFromSettings(settings, { forLive: true })).toMatchObject({ model: "fast", task: "translate" });
    expect(speechRequestFromSettings({ ...settings, customModelRepo: "" })).toMatchObject({ model: "best" });
    expect(speechRequestFromSettings({ ...DEFAULT_CAPTION_SETTINGS, model: "best", language: "yo" })).toMatchObject({
      model: "best",
      language: "yo",
      task: "transcribe",
    });
  });
});

describe("word fixes", () => {
  it("parses wrong => right lines", () => {
    expect(parseWordFixes("# names\nogre => oga\nwhat in -> wetin\nNaija=Naija\n\nbad line")).toEqual([
      { from: "ogre", to: "oga" },
      { from: "what in", to: "wetin" },
      { from: "Naija", to: "Naija" },
    ]);
  });

  it("replaces whole words and phrases, any case, keeping a capital start", () => {
    const fixes = parseWordFixes("ogre => oga\nwhat in => wetin\nlay goss => Lagos\num =>");
    expect(applyWordFixes("Ogre, what in you dey do for lay goss?", fixes)).toBe("Oga, wetin you dey do for Lagos?");
    // Not inside other words.
    expect(applyWordFixes("The ogres were angry", fixes)).toBe("The ogres were angry");
    // Empty replacement removes the word.
    expect(applyWordFixes("So um we start", fixes)).toBe("So we start");
  });

  it("handles accented Yoruba text", () => {
    const fixes = parseWordFixes("e kaaro => Ẹ káàárọ̀");
    expect(applyWordFixes("e kaaro everyone", fixes)).toBe("Ẹ káàárọ̀ everyone");
  });
});
