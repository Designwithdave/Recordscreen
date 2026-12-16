import type { TranscriptChunk } from "@/lib/captions";

/** Answer to a model-file request routed through the host page / main process. */
export interface HostFetchResult {
  status: number;
  /** Full file size in bytes, when known. */
  size?: number;
  data?: ArrayBuffer;
  /** Network-level failure (no HTTP status). */
  error?: string;
}

export type TranscriberRequest =
  | { type: "init"; useHostFetch: boolean }
  | { type: "load"; id: number; model: string }
  | {
      type: "transcribe";
      id: number;
      model: string;
      audio: Float32Array;
      /** Word-group timestamps; needed for long recordings, skipped for short live chunks. */
      timestamps: boolean;
      /** ISO code like "en"; omit to let Whisper detect the language. */
      language?: string;
      /** "translate" = English captions from any language. Default "transcribe". */
      task?: "transcribe" | "translate";
    }
  | { type: "fetch-result"; id: number; result: HostFetchResult };

export type TranscriberResponse =
  | { type: "init-done" }
  | { type: "loaded"; id: number; model: string }
  | { type: "result"; id: number; text: string; chunks: TranscriptChunk[] }
  | { type: "progress"; file: string; loaded: number; total: number }
  | { type: "fetch"; id: number; url: string; headOnly: boolean }
  | { type: "error"; id?: number; message: string };
