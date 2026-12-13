import { describe, expect, it } from "vitest";
import {
  chunksToCues,
  clipCuesToRange,
  getActiveCue,
  isNonSpeech,
  normalizeCues,
  splitIntoCues,
  toSrt,
  toVtt,
  wrapCaptionLines,
  type CaptionCue,
} from "./captions";

const cue = (start: number, end: number, text: string): CaptionCue => ({ id: `${start}`, start, end, text });

describe("captions", () => {
  it("drops Whisper non-speech markers", () => {
    expect(isNonSpeech("[BLANK_AUDIO]")).toBe(true);
    expect(isNonSpeech(" (music) ")).toBe(true);
    expect(isNonSpeech("♪ ♪")).toBe(true);
    expect(isNonSpeech("Hello there")).toBe(false);
    expect(splitIntoCues("[BLANK_AUDIO]", 0, 2, "live")).toEqual([]);
  });

  it("splits long speech into readable cues that cover the span", () => {
    const text =
      "Today I am going to show you how to set up the project. First open the settings panel and pick a theme. Then press record and talk through the change.";
    const cues = splitIntoCues(text, 10, 22, "generated");
    expect(cues.length).toBeGreaterThan(1);
    for (const c of cues) expect(c.text.length).toBeLessThanOrEqual(84);
    expect(cues[0].start).toBe(10);
    expect(cues[cues.length - 1].end).toBe(22);
    for (let i = 1; i < cues.length; i++) expect(cues[i].start).toBeCloseTo(cues[i - 1].end);
    expect(cues.map((c) => c.text).join(" ")).toBe(text);
  });

  it("maps Whisper chunks onto the video clock and closes an open final chunk", () => {
    const cues = chunksToCues(
      [
        { text: " Hello world.", timestamp: [0, 1.5] },
        { text: " Second part", timestamp: [1.5, null] },
      ],
      5,
      4,
      "generated",
    );
    expect(cues).toHaveLength(2);
    expect(cues[0]).toMatchObject({ start: 5, end: 6.5, text: "Hello world." });
    expect(cues[1]).toMatchObject({ start: 6.5, end: 9, text: "Second part" });
  });

  it("normalizes: sorts, trims overlaps, clamps to duration", () => {
    const cues = normalizeCues([cue(3, 5, "b"), cue(0, 4, "a"), cue(9, 12, "c"), cue(1, 2, "  ")], 10);
    expect(cues.map((c) => c.text)).toEqual(["a", "b", "c"]);
    expect(cues[0].end).toBe(3);
    expect(cues[2].end).toBe(10);
  });

  it("finds the active cue by binary search", () => {
    const cues = normalizeCues([cue(0, 1, "a"), cue(2, 3, "b"), cue(3, 4, "c")]);
    expect(getActiveCue(cues, 0.5)?.text).toBe("a");
    expect(getActiveCue(cues, 1.5)).toBeNull();
    expect(getActiveCue(cues, 3)?.text).toBe("c");
    expect(getActiveCue(cues, 4)).toBeNull();
    expect(getActiveCue([], 1)).toBeNull();
  });

  it("writes SRT and VTT relative to the trimmed clip", () => {
    const cues = [cue(1, 2.5, "one"), cue(4, 6, "two"), cue(65.25, 3725.5, "three")];
    expect(toSrt(cues.slice(0, 2), 1.5, 5)).toBe(
      "1\n00:00:00,000 --> 00:00:01,000\none\n\n2\n00:00:02,500 --> 00:00:03,500\ntwo\n",
    );
    expect(toVtt([cues[2]])).toBe("WEBVTT\n\n00:01:05.250 --> 01:02:05.500\nthree\n");
    expect(clipCuesToRange(cues, 10, 20)).toEqual([]);
  });

  it("word-wraps to a width", () => {
    const ctx = { measureText: (t: string) => ({ width: t.length * 10 }) as TextMetrics };
    expect(wrapCaptionLines(ctx, "aaa bbb ccc ddd", 75)).toEqual(["aaa bbb", "ccc ddd"]);
  });
});

describe("splitPcmAtPauses", async () => {
  const { splitPcmAtPauses, WHISPER_SAMPLE_RATE } = await import("./captionAudio");
  it("cuts long audio at the quietest point before the limit and covers every sample", () => {
    const rate = WHISPER_SAMPLE_RATE;
    const pcm = new Float32Array(rate * 70).map((_, i) => Math.sin(i / 5) * 0.3);
    // a silent gap at 25.0–25.5 s
    pcm.fill(0, rate * 25, Math.floor(rate * 25.5));
    const windows = splitPcmAtPauses(pcm, 28);
    expect(windows[0].start).toBe(0);
    expect(windows[0].pcm.length / rate).toBeGreaterThan(25);
    expect(windows[0].pcm.length / rate).toBeLessThan(25.6);
    for (const w of windows) expect(w.pcm.length / rate).toBeLessThanOrEqual(28);
    expect(windows.reduce((sum, w) => sum + w.pcm.length, 0)).toBe(pcm.length);
    expect(splitPcmAtPauses(new Float32Array(rate * 5))).toHaveLength(1);
  });
});
