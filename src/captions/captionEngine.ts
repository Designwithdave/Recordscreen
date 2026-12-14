/**
 * Caption engine — owns the Whisper worker for the whole renderer.
 *
 * One worker (and one loaded model) is shared by live captions during a
 * recording and by "Generate captions" in the editor. Model downloads are
 * routed through the Electron main process when it is available (see
 * electron/ipc/captions.ts) and reported to subscribers as a single
 * 0..1 progress value.
 */
import type { TranscriptChunk } from "@/lib/captions";
import { createAppWorker } from "@/lib/createAppWorker";
import transcriberWorkerUrl from "./transcriber.worker.ts?worker&url";
import type {
  HostFetchResult,
  TranscriberRequest,
  TranscriberResponse,
} from "./transcriberProtocol";

export type CaptionModelId = "fast" | "accurate";

export const CAPTION_MODELS: Record<CaptionModelId, { repo: string; label: string; approxMb: number }> = {
  fast: { repo: "onnx-community/whisper-tiny", label: "Fast", approxMb: 45 },
  accurate: { repo: "onnx-community/whisper-base", label: "Accurate", approxMb: 80 },
};

export type CaptionEngineStatus =
  | { state: "idle" }
  | { state: "loading"; progress: number | null }
  | { state: "ready"; model: CaptionModelId }
  | { state: "error"; message: string };

export interface TranscribeOptions {
  model: CaptionModelId;
  timestamps: boolean;
  language?: string;
}

export interface TranscribeResult {
  text: string;
  chunks: TranscriptChunk[];
}

type Pending = {
  resolve: (value: TranscribeResult | void) => void;
  reject: (error: Error) => void;
};

class CaptionEngine {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private listeners = new Set<(status: CaptionEngineStatus) => void>();
  private status: CaptionEngineStatus = { state: "idle" };
  private fileProgress = new Map<string, { loaded: number; total: number }>();
  private loadedModel: CaptionModelId | null = null;
  private progressHandler = (payload: { url: string; loaded: number; total: number }) => {
    this.trackProgress(payload.url, payload.loaded, payload.total);
  };

  getStatus(): CaptionEngineStatus {
    return this.status;
  }

  subscribe(listener: (status: CaptionEngineStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Download (first time only) and load a model, ready for transcription. */
  async load(model: CaptionModelId): Promise<void> {
    if (this.loadedModel === model && this.status.state === "ready") return;
    this.setStatus({ state: "loading", progress: null });
    try {
      await this.request({ type: "load", id: this.nextId++, model: CAPTION_MODELS[model].repo });
      this.loadedModel = model;
      this.fileProgress.clear();
      this.setStatus({ state: "ready", model });
    } catch (error) {
      const friendly = new Error(describeError(error));
      this.setStatus({ state: "error", message: friendly.message });
      throw friendly;
    }
  }

  async transcribe(audio: Float32Array, options: TranscribeOptions): Promise<TranscribeResult> {
    if (this.loadedModel !== options.model) await this.load(options.model);
    // Copy so the caller's buffer survives the transfer to the worker.
    const copy = audio.slice();
    const result = await this.request(
      {
        type: "transcribe",
        id: this.nextId++,
        model: CAPTION_MODELS[options.model].repo,
        audio: copy,
        timestamps: options.timestamps,
        language: options.language || undefined,
      },
      [copy.buffer],
    );
    return result as TranscribeResult;
  }

  // ── internals ───────────────────────────────────────────────────────────

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = createAppWorker(transcriberWorkerUrl, { name: "captions" });
    worker.onmessage = (event: MessageEvent<TranscriberResponse>) => this.handleMessage(event.data);
    worker.onerror = (event) => {
      event.preventDefault();
      const error = new Error(
        event.message
          ? `Speech recognition stopped unexpectedly: ${event.message}`
          : "Speech recognition couldn't start. Restart ScreenRec and try again."
      );
      this.failAll(error);
      this.setStatus({ state: "error", message: error.message });
      this.worker?.terminate();
      this.worker = null;
      this.loadedModel = null;
    };
    const bridge = typeof window !== "undefined" ? window.electronBridge : undefined;
    const useHostFetch = typeof bridge?.captionFetchModelFile === "function";
    if (useHostFetch) bridge?.onCaptionModelProgress?.(this.progressHandler);
    worker.postMessage({ type: "init", useHostFetch } satisfies TranscriberRequest);
    this.worker = worker;
    return worker;
  }

  private request(message: TranscriberRequest & { id: number }, transfer: Transferable[] = []) {
    const worker = this.ensureWorker();
    return new Promise<TranscribeResult | void>((resolve, reject) => {
      this.pending.set(message.id, { resolve, reject });
      worker.postMessage(message, transfer);
    });
  }

  private handleMessage(message: TranscriberResponse) {
    switch (message.type) {
      case "init-done":
        return;
      case "loaded":
        this.pending.get(message.id)?.resolve();
        this.pending.delete(message.id);
        return;
      case "result":
        this.pending.get(message.id)?.resolve({ text: message.text, chunks: message.chunks });
        this.pending.delete(message.id);
        return;
      case "progress":
        this.trackProgress(message.file, message.loaded, message.total);
        return;
      case "fetch":
        void this.answerFetch(message.id, message.url, message.headOnly);
        return;
      case "error": {
        const error = new Error(message.message);
        if (message.id !== undefined) {
          this.pending.get(message.id)?.reject(error);
          this.pending.delete(message.id);
        } else {
          this.failAll(error);
        }
      }
    }
  }

  private async answerFetch(id: number, url: string, headOnly: boolean) {
    const bridge = window.electronBridge;
    let result: HostFetchResult;
    try {
      result = (await bridge!.captionFetchModelFile!(url, headOnly)) as HostFetchResult;
    } catch (error) {
      result = { status: 0, error: describeError(error) };
    }
    const transfer = result.data ? [result.data] : [];
    this.worker?.postMessage({ type: "fetch-result", id, result } satisfies TranscriberRequest, transfer);
  }

  private trackProgress(file: string, loaded: number, total: number) {
    if (this.status.state !== "loading") return;
    this.fileProgress.set(file, { loaded, total });
    let sumLoaded = 0;
    let sumTotal = 0;
    for (const entry of this.fileProgress.values()) {
      sumLoaded += entry.loaded;
      sumTotal += entry.total;
    }
    this.setStatus({ state: "loading", progress: sumTotal > 0 ? Math.min(1, sumLoaded / sumTotal) : null });
  }

  private failAll(error: Error) {
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
  }

  private setStatus(status: CaptionEngineStatus) {
    this.status = status;
    for (const listener of this.listeners) listener(status);
  }
}

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/fetch|network|Failed to fetch|ENOTFOUND|ERR_INTERNET/i.test(message)) {
    return "Couldn't download the speech model. Check your internet connection and try again.";
  }
  return message;
}

export const captionEngine = new CaptionEngine();
