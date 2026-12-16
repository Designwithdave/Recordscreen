/**
 * Captions — speech-model file downloads (Electron main process).
 *
 * The renderer runs Whisper locally (transformers.js). Its CSP blocks remote
 * requests, so model files are fetched here instead: each file is downloaded
 * once from huggingface.co into `<userData>/caption-models/` and served from
 * disk afterwards, so captions work offline after the first use.
 *
 * Channels:
 *   captions:fetchModelFile (url, headOnly) → { status, size?, data?, error? }
 *   captions:model-progress (push)          → { url, loaded, total }
 */

import { app, ipcMain, net, type WebContents } from "electron";
import * as fs from "fs";
import * as path from "path";

type FetchResult = { status: number; size?: number; data?: ArrayBuffer; error?: string };

const ALLOWED_HOSTS = new Set(["huggingface.co"]);
// Built-in models live under onnx-community; users can also add a custom
// model (e.g. a Yoruba or Igbo fine-tune) from any Hugging Face account.
// Only model files (config/tokenizer JSON, ONNX weights) may be fetched.
const ALLOWED_REPOS =
  /^\/[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*\/resolve\/[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+\.(?:json|onnx|onnx_data|txt)$/;

let registered = false;
const inflight = new Map<string, Promise<FetchResult>>();

function modelsRoot(): string {
  return path.join(app.getPath("userData"), "caption-models");
}

/** Map an allowed URL to a path inside the cache dir, or null if not allowed. */
export function resolveModelCachePath(rawUrl: string, root = modelsRoot()): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !ALLOWED_HOSTS.has(url.hostname)) return null;
  const pathname = decodeURIComponent(url.pathname);
  if (!ALLOWED_REPOS.test(pathname) || pathname.includes("..")) return null;
  const target = path.resolve(root, `.${pathname}`);
  if (!target.startsWith(path.resolve(root) + path.sep)) return null;
  return target;
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

async function headRemote(url: string): Promise<FetchResult> {
  const response = await net.fetch(url, { headers: { Range: "bytes=0-0" } });
  const contentRange = response.headers.get("content-range");
  const match = contentRange?.match(/\/(\d+)$/);
  const size = match ? Number(match[1]) : Number(response.headers.get("content-length") ?? NaN);
  try {
    await response.body?.cancel();
  } catch {
    // ignore
  }
  if (response.status === 206 || response.status === 200) {
    return { status: 200, size: Number.isFinite(size) ? size : undefined };
  }
  return { status: response.status };
}

async function downloadToCache(url: string, target: string, sender: WebContents): Promise<FetchResult> {
  const response = await net.fetch(url);
  if (response.status !== 200 || !response.body) {
    return { status: response.status };
  }
  const total = Number(response.headers.get("content-length") ?? 0) || 0;
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.part`;
  const out = fs.createWriteStream(tmp);
  const reader = response.body.getReader();
  let loaded = 0;
  let lastReport = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      loaded += value.byteLength;
      if (!out.write(Buffer.from(value))) {
        await new Promise<void>((resolve) => out.once("drain", resolve));
      }
      const now = Date.now();
      if (now - lastReport > 150 && !sender.isDestroyed()) {
        lastReport = now;
        sender.send("captions:model-progress", { url, loaded, total });
      }
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
    if (total && loaded !== total) throw new Error(`Incomplete download (${loaded}/${total} bytes)`);
    await fs.promises.rename(tmp, target);
  } catch (error) {
    out.destroy();
    await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
  if (!sender.isDestroyed()) sender.send("captions:model-progress", { url, loaded, total: total || loaded });
  const data = await fs.promises.readFile(target);
  return { status: 200, size: data.byteLength, data: toArrayBuffer(data) };
}

async function fetchModelFile(url: string, headOnly: boolean, sender: WebContents): Promise<FetchResult> {
  const target = resolveModelCachePath(url);
  if (!target) return { status: 403, error: "Model URL not allowed" };

  const stat = await fs.promises.stat(target).catch(() => null);
  if (stat?.isFile()) {
    if (headOnly) return { status: 200, size: stat.size };
    const data = await fs.promises.readFile(target);
    return { status: 200, size: data.byteLength, data: toArrayBuffer(data) };
  }
  if (headOnly) return headRemote(url);

  // Several requests for the same file (e.g. live + generate) share one download.
  const existing = inflight.get(target);
  if (existing) return existing;
  const job = downloadToCache(url, target, sender).finally(() => inflight.delete(target));
  inflight.set(target, job);
  return job;
}

export function registerCaptionHandlers(): void {
  if (registered) return;
  registered = true;
  ipcMain.handle("captions:fetchModelFile", async (event, url: unknown, headOnly: unknown) => {
    if (typeof url !== "string") return { status: 400, error: "Invalid URL" };
    try {
      return await fetchModelFile(url, headOnly === true, event.sender);
    } catch (error) {
      return { status: 0, error: error instanceof Error ? error.message : String(error) };
    }
  });
}
