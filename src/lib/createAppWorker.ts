/**
 * Start a Web Worker in both dev and the packaged app.
 *
 * The packaged renderer is loaded from file://. Chromium refuses to start a
 * worker whose script is a file:// URL (the page's origin is opaque), so
 * `new Worker(fileUrl)` fails at once with an error event that has no
 * message — every worker in the packaged app was failing this way.
 *
 * Under file:// we start the worker from a small same-origin blob instead.
 * The blob points the worker's `location` at the real script (so bundled code
 * that resolves files relative to it, e.g. the ONNX runtime's wasm, still
 * finds them beside the script) and then loads that script with
 * importScripts(). That requires the production worker bundle to be a classic
 * script, which is why vite.config sets `worker.format: "iife"`.
 *
 * In dev (http://localhost) workers are ES modules served by Vite, so they are
 * started directly as module workers.
 */
export function createAppWorker(scriptUrl: string, options: { name?: string } = {}): Worker {
  const absoluteUrl = new URL(scriptUrl, window.location.href).href;
  if (window.location.protocol !== "file:") {
    return new Worker(absoluteUrl, { type: "module", name: options.name });
  }

  const bootstrap =
    `Object.defineProperty(self,"location",{value:new URL(${JSON.stringify(absoluteUrl)}),configurable:true});` +
    `importScripts(${JSON.stringify(absoluteUrl)});`;
  const blobUrl = URL.createObjectURL(new Blob([bootstrap], { type: "text/javascript" }));
  const worker = new Worker(blobUrl, { name: options.name });
  // The worker fetches the blob asynchronously; release it once it has.
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000);
  return worker;
}
