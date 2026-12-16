/// <reference lib="webworker" />
/**
 * Whisper speech-to-text, running off the UI thread.
 *
 * Model files are not fetched from here directly. In the Electron app the
 * page's CSP blocks remote requests, so every request is posted to the host
 * page, which forwards it to the main process (`captions:fetchModelFile`).
 * The main process downloads each file once and keeps it on disk. In a plain
 * browser (dev / browser_fallback) the worker uses fetch and the browser cache.
 *
 * Protocol: see TranscriberRequest / TranscriberResponse in
 * src/captions/transcriberProtocol.ts.
 */
import {
  env,
  pipeline,
  type AutomaticSpeechRecognitionPipeline,
} from "@huggingface/transformers";
import ortWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url";
import ortMjsUrl from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url";
import type {
  HostFetchResult,
  TranscriberRequest,
  TranscriberResponse,
} from "./transcriberProtocol";

declare const self: DedicatedWorkerGlobalScope;

const post = (message: TranscriberResponse, transfer: Transferable[] = []) =>
  self.postMessage(message, transfer);

// ── Host-routed fetch ─────────────────────────────────────────────────────

let fetchCounter = 0;
const pendingFetches = new Map<number, (result: HostFetchResult) => void>();

function hostFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const headOnly = /^bytes=0-0$/.test(headers.get("Range") ?? "");
  const id = ++fetchCounter;
  return new Promise<HostFetchResult>((resolve) => {
    pendingFetches.set(id, resolve);
    post({ type: "fetch", id, url, headOnly });
  }).then((result) => {
    if (result.error) throw new TypeError(result.error);
    const responseHeaders = new Headers();
    if (result.size !== undefined) {
      responseHeaders.set("content-length", String(headOnly ? 1 : result.size));
      if (headOnly) responseHeaders.set("content-range", `bytes 0-0/${result.size}`);
    }
    const status = result.status === 200 && headOnly ? 206 : result.status;
    const body = status >= 200 && status < 300 ? (headOnly ? new Uint8Array(1) : result.data ?? null) : null;
    return new Response(body, { status, headers: responseHeaders });
  });
}

// ── Pipeline ──────────────────────────────────────────────────────────────

let transcriber: AutomaticSpeechRecognitionPipeline | null = null;
let loadedModel: string | null = null;
let loading: Promise<AutomaticSpeechRecognitionPipeline> | null = null;

function configure(useHostFetch: boolean) {
  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  if (useHostFetch) {
    env.useBrowserCache = false;
    env.fetch = hostFetch as typeof fetch;
  }
  const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number } };
  if (onnx.wasm) {
    // Bundled with the app; the default points at a CDN the CSP would block.
    onnx.wasm.wasmPaths = { wasm: ortWasmUrl, mjs: ortMjsUrl };
    // Multithreading needs SharedArrayBuffer (cross-origin isolation). Leave
    // one core for the recorder / UI.
    const cores = self.navigator?.hardwareConcurrency ?? 2;
    onnx.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, cores - 1)) : 1;
  }
}

async function load(model: string): Promise<AutomaticSpeechRecognitionPipeline> {
  if (transcriber && loadedModel === model) return transcriber;
  if (loading && loadedModel === model) return loading;
  if (transcriber) {
    await transcriber.dispose().catch(() => undefined);
    transcriber = null;
  }
  loadedModel = model;
  loading = (pipeline("automatic-speech-recognition", model, {
    device: "wasm",
    dtype: { encoder_model: "q8", decoder_model_merged: "q8" },
    progress_callback: (info: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (info.status === "progress" && info.file) {
        post({ type: "progress", file: info.file, loaded: info.loaded ?? 0, total: info.total ?? 0 });
      }
    },
  }) as Promise<AutomaticSpeechRecognitionPipeline>).then((p) => {
    transcriber = p;
    return p;
  });
  try {
    return await loading;
  } catch (error) {
    loadedModel = null;
    throw error;
  } finally {
    loading = null;
  }
}

type AsrChunk = { text: string; timestamp: [number, number | null] };
type AsrOutput = { text: string; chunks?: AsrChunk[] };

// Requests are handled one at a time; Whisper on WASM is CPU-bound anyway.
let queue: Promise<void> = Promise.resolve();

self.onmessage = (event: MessageEvent<TranscriberRequest>) => {
  const message = event.data;
  if (message.type === "fetch-result") {
    const resolve = pendingFetches.get(message.id);
    pendingFetches.delete(message.id);
    resolve?.(message.result);
    return;
  }

  queue = queue.then(async () => {
    try {
      if (message.type === "init") {
        configure(message.useHostFetch);
        post({ type: "init-done" });
        return;
      }
      if (message.type === "load") {
        await load(message.model);
        post({ type: "loaded", id: message.id, model: message.model });
        return;
      }
      if (message.type === "transcribe") {
        const asr = await load(message.model);
        const base = {
          return_timestamps: message.timestamps,
          // 30 s windows with overlap let Whisper handle long recordings.
          chunk_length_s: message.timestamps ? 30 : undefined,
          stride_length_s: message.timestamps ? 5 : undefined,
        };
        let output: AsrOutput | AsrOutput[];
        try {
          output = (await asr(message.audio, {
            ...base,
            ...(message.language ? { language: message.language } : {}),
            // "translate" gives English captions from Yoruba, Hausa, etc.
            task: message.task ?? "transcribe",
          })) as AsrOutput | AsrOutput[];
        } catch (error) {
          // English-only custom models (fine-tuned from *.en) refuse any
          // language or task; they can only transcribe English, so run plain.
          if (!(error instanceof Error && /English-only model/i.test(error.message))) throw error;
          output = (await asr(message.audio, base)) as AsrOutput | AsrOutput[];
        }
        const result = Array.isArray(output) ? output[0] : output;
        post({
          type: "result",
          id: message.id,
          text: result?.text ?? "",
          chunks: result?.chunks ?? [],
        });
      }
    } catch (error) {
      post({
        type: "error",
        id: "id" in message ? message.id : undefined,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });
};
