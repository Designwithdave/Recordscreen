/**
 * Live captions while recording.
 *
 * Taps the audio of the stream the MediaRecorder is recording, cuts it into
 * chunks at pauses in speech (LiveAudioChunker), and transcribes each chunk
 * with the fast Whisper model as soon as it closes — typically a second or
 * two behind the speaker. Cues are timed on the recording clock (paused time
 * excluded), so they line up with the recorded video in the editor.
 *
 * The cues live in `useLiveCaptionStore`. When the take is handed to the
 * editor, `attachToEditorSession(id)` routes any chunks that finish
 * transcribing after that point straight into the editor session.
 */
import { useEffect, useRef } from "react";
import { create } from "zustand";
import { LiveAudioChunker, type LiveAudioChunk } from "@/lib/captionAudio";
import { chunksToCues, normalizeCues, type CaptionCue } from "@/lib/captions";
import { useEditorSessionStore } from "@/state/editorSession";
import { captionEngine } from "./captionEngine";
import { applyWordFixes } from "./captionLanguages";
import { getCaptionSettings, speechRequestFromSettings } from "./captionSettings";

type LiveCaptionState = {
  /** True while live captions are capturing for the current take. */
  active: boolean;
  /** Latest caption line, for the recording HUD. */
  latestText: string;
  cues: CaptionCue[];
  /** Chunks waiting for / in transcription. */
  pendingChunks: number;
  error: string | null;
  /** Editor session that receives late-arriving cues. */
  targetSessionId: string | null;
};

export const useLiveCaptionStore = create<LiveCaptionState>(() => ({
  active: false,
  latestText: "",
  cues: [],
  pendingChunks: 0,
  error: null,
  targetSessionId: null,
}));

function appendCues(next: CaptionCue[]) {
  if (next.length === 0) return;
  const state = useLiveCaptionStore.getState();
  useLiveCaptionStore.setState({
    cues: normalizeCues([...state.cues, ...next]),
    latestText: next.map((cue) => cue.text).join(" "),
  });
  const target = state.targetSessionId;
  if (!target) return;
  const sessions = useEditorSessionStore.getState();
  const session = sessions.sessions[target];
  if (!session) return;
  // Also add them to `captions`, so they're kept if this recording's editor
  // tab isn't open right now (a mounted editor merges them itself).
  sessions.patchSession(target, {
    liveCaptions: normalizeCues([...(session.liveCaptions ?? []), ...next]),
    captions: normalizeCues([...(session.captions ?? []), ...next]),
  });
}

/** Clears cues from the previous take. */
export function resetLiveCaptions() {
  useLiveCaptionStore.setState({
    active: false,
    latestText: "",
    cues: [],
    pendingChunks: 0,
    error: null,
    targetSessionId: null,
  });
}

/**
 * Hand the current take's cues to an editor session and keep routing late
 * results there. Returns the cues captured so far.
 */
export function attachLiveCaptionsToSession(sessionId: string): CaptionCue[] {
  useLiveCaptionStore.setState({ targetSessionId: sessionId });
  return useLiveCaptionStore.getState().cues;
}

async function transcribeChunk(chunk: LiveAudioChunk) {
  useLiveCaptionStore.setState((s) => ({ pendingChunks: s.pendingChunks + 1 }));
  try {
    const { model, language, task, wordFixes } = speechRequestFromSettings(getCaptionSettings(), { forLive: true });
    const result = await captionEngine.transcribe(chunk.pcm, {
      model,
      timestamps: false,
      language,
      task,
    });
    const duration = chunk.pcm.length / 16000;
    const text = wordFixes.length > 0 ? applyWordFixes(result.text, wordFixes) : result.text;
    appendCues(chunksToCues([{ text, timestamp: [0, duration] }], chunk.startTime, duration, "live"));
  } catch (error) {
    useLiveCaptionStore.setState({
      error: error instanceof Error ? error.message : "Live captions failed",
    });
  } finally {
    useLiveCaptionStore.setState((s) => ({ pendingChunks: Math.max(0, s.pendingChunks - 1) }));
  }
}

export interface UseLiveCaptionsOptions {
  enabled: boolean;
  recordingState: string;
  /** The stream the MediaRecorder records (its audio is what gets transcribed). */
  recordingStream: MediaStream | null;
}

export function useLiveCaptions({ enabled, recordingState, recordingStream }: UseLiveCaptionsOptions) {
  const chunkerRef = useRef<LiveAudioChunker | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Warm the model while the user picks a source / counts down, so the first
  // sentence isn't lost to the download.
  useEffect(() => {
    if (!enabled) return;
    if (recordingState === "countdown" || recordingState === "recording") {
      void captionEngine.load("fast").catch((error) => {
        useLiveCaptionStore.setState({
          error: error instanceof Error ? error.message : "Couldn't load the speech model",
        });
      });
    }
  }, [enabled, recordingState]);

  useEffect(() => {
    const isTakeRunning = recordingState === "recording" || recordingState === "paused";
    const hasAudio = !!recordingStream && recordingStream.getAudioTracks().length > 0;

    if (!enabled || !isTakeRunning || !hasAudio) {
      if (chunkerRef.current) {
        chunkerRef.current.stop(); // flushes the last sentence
        chunkerRef.current = null;
        streamRef.current = null;
        useLiveCaptionStore.setState({ active: false });
      }
      return;
    }

    if (!chunkerRef.current) {
      // A new take (not a resume after pause) starts a fresh caption track.
      resetLiveCaptions();
      chunkerRef.current = new LiveAudioChunker({
        onChunk: (chunk) => {
          if (chunk.hasSpeech) void transcribeChunk(chunk);
        },
      });
      useLiveCaptionStore.setState({ active: true, error: null });
    }
    if (streamRef.current !== recordingStream) {
      chunkerRef.current.start(recordingStream!);
      streamRef.current = recordingStream;
    }
    chunkerRef.current.setRecording(recordingState === "recording");
  }, [enabled, recordingState, recordingStream]);

  useEffect(
    () => () => {
      chunkerRef.current?.stop();
      chunkerRef.current = null;
    },
    [],
  );
}
