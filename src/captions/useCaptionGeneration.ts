/**
 * "Generate captions" — transcribe a finished recording's audio into cues.
 *
 * The audio is decoded once, split at pauses into ≤28 s windows, and each
 * window is transcribed in turn so the UI can show real progress and cues
 * appear as they are ready. Near-silent windows are skipped (Whisper tends
 * to invent text for silence).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { decodeToWhisperPcm, NoAudioTrackError, rms, splitPcmAtPauses } from "@/lib/captionAudio";
import { chunksToCues, normalizeCues, type CaptionCue } from "@/lib/captions";
import { captionEngine } from "./captionEngine";
import { applyWordFixes } from "./captionLanguages";
import { getCaptionSettings, speechRequestFromSettings } from "./captionSettings";

export type CaptionGenerationState =
  | { phase: "idle" }
  | { phase: "decoding" }
  | { phase: "loading-model"; progress: number | null }
  | { phase: "transcribing"; progress: number }
  | { phase: "error"; message: string };

const SILENT_WINDOW_RMS = 0.006;

export function describeGenerationState(state: CaptionGenerationState): string | null {
  switch (state.phase) {
    case "decoding":
      return "Reading audio…";
    case "loading-model":
      return state.progress !== null
        ? `Downloading speech model… ${Math.round(state.progress * 100)}%`
        : "Loading speech model…";
    case "transcribing":
      return `Transcribing… ${Math.round(state.progress * 100)}%`;
    default:
      return null;
  }
}

export function useCaptionGeneration({
  source,
  onCues,
}: {
  /** The recording: a Blob, or a URL the renderer can fetch. */
  source: Blob | string | null | undefined;
  /** Called with the full, growing cue list as windows finish. */
  onCues: (cues: CaptionCue[]) => void;
}) {
  const [state, setState] = useState<CaptionGenerationState>({ phase: "idle" });
  const runRef = useRef(0);
  const onCuesRef = useRef(onCues);
  onCuesRef.current = onCues;

  // Mirror model-download progress while loading.
  useEffect(
    () =>
      captionEngine.subscribe((status) => {
        if (status.state === "loading") {
          setState((current) =>
            current.phase === "loading-model" ? { phase: "loading-model", progress: status.progress } : current,
          );
        }
      }),
    [],
  );

  const cancel = useCallback(() => {
    runRef.current += 1;
    setState({ phase: "idle" });
  }, []);

  const generate = useCallback(async () => {
    if (!source) {
      setState({ phase: "error", message: "There is no recording to transcribe yet." });
      return;
    }
    const run = ++runRef.current;
    const isCurrent = () => runRef.current === run;
    const { model, customRepo, language, task, wordFixes } = speechRequestFromSettings(getCaptionSettings());
    try {
      setState({ phase: "decoding" });
      const pcm = await decodeToWhisperPcm(source);
      if (!isCurrent()) return;

      setState({ phase: "loading-model", progress: null });
      await captionEngine.load(model, customRepo);
      if (!isCurrent()) return;

      const windows = splitPcmAtPauses(pcm);
      const totalSamples = pcm.length || 1;
      let doneSamples = 0;
      let cues: CaptionCue[] = [];
      setState({ phase: "transcribing", progress: 0 });

      for (const window of windows) {
        if (rms(window.pcm) >= SILENT_WINDOW_RMS) {
          const result = await captionEngine.transcribe(window.pcm, { model, customRepo, timestamps: true, language, task });
          if (!isCurrent()) return;
          const seconds = window.pcm.length / 16000;
          const chunks = result.chunks.length > 0 ? result.chunks : [{ text: result.text, timestamp: [0, seconds] as [number, number] }];
          const fixed = wordFixes.length > 0 ? chunks.map((chunk) => ({ ...chunk, text: applyWordFixes(chunk.text, wordFixes) })) : chunks;
          cues = normalizeCues([...cues, ...chunksToCues(fixed, window.start, seconds, "generated")]);
          onCuesRef.current(cues);
        }
        doneSamples += window.pcm.length;
        setState({ phase: "transcribing", progress: doneSamples / totalSamples });
      }

      if (!isCurrent()) return;
      if (cues.length === 0) {
        setState({ phase: "error", message: "No speech was found in this recording." });
        return;
      }
      setState({ phase: "idle" });
    } catch (error) {
      if (!isCurrent()) return;
      const message =
        error instanceof NoAudioTrackError
          ? error.message
          : error instanceof Error
            ? error.message
            : "Caption generation failed.";
      setState({ phase: "error", message });
    }
  }, [source]);

  const isBusy = state.phase === "decoding" || state.phase === "loading-model" || state.phase === "transcribing";
  return { state, isBusy, generate, cancel, statusLabel: describeGenerationState(state) };
}
