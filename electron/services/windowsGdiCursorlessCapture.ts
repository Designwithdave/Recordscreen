import type { BrowserWindow } from "electron";
import { spawn, type ChildProcess } from "child_process";
import * as path from "path";
import { createLogger } from "./logger";

const log = createLogger("windows-gdi-capture");
const FIRST_FRAME_TIMEOUT_MS = 2000;
const STOP_TIMEOUT_MS = 1000;
const MAX_FRAME_BYTES = 16 * 1024 * 1024;

interface GdiCaptureOptions {
  window: BrowserWindow;
  bounds: { x: number; y: number; width: number; height: number };
  width: number;
  height: number;
  frameRate: number;
}

interface ActiveGdiCapture extends GdiCaptureOptions {
  process: ChildProcess;
  id: number;
  ready: boolean;
  bufferedFrame: Buffer | null;
  errorOutput: string;
}

export interface GdiCaptureStart {
  bounds: GdiCaptureOptions["bounds"];
  width: number;
  height: number;
  captureId: number;
}

let activeCapture: ActiveGdiCapture | null = null;
let nextCaptureId = 100_000;

function createCaptureScript(options: GdiCaptureOptions): string {
  return String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$x = __X__
$y = __Y__
$width = __WIDTH__
$height = __HEIGHT__
$fps = __FPS__
$bitmap = [System.Drawing.Bitmap]::new($width, $height)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$size = [System.Drawing.Size]::new($width, $height)
$memory = [System.IO.MemoryStream]::new()
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
$parameters = [System.Drawing.Imaging.EncoderParameters]::new(1)
$parameters.Param[0] = [System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality, [long]82)
$output = [Console]::OpenStandardOutput()
$clock = [System.Diagnostics.Stopwatch]::StartNew()
$frameIndex = 0
try {
  while ($true) {
    $graphics.CopyFromScreen($x, $y, 0, 0, $size, [System.Drawing.CopyPixelOperation]::SourceCopy)
    $memory.SetLength(0)
    $bitmap.Save($memory, $codec, $parameters)
    $frame = $memory.ToArray()
    $header = [BitConverter]::GetBytes([int]$frame.Length)
    $output.Write($header, 0, $header.Length)
    $output.Write($frame, 0, $frame.Length)
    $output.Flush()
    $frameIndex++
    $wait = [int](($frameIndex * 1000 / $fps) - $clock.ElapsedMilliseconds)
    if ($wait -gt 0) { [System.Threading.Thread]::Sleep($wait) }
  }
} catch {
  [Console]::Error.WriteLine($_.Exception.ToString())
  exit 1
} finally {
  $output.Dispose()
  $memory.Dispose()
  $parameters.Dispose()
  $graphics.Dispose()
  $bitmap.Dispose()
}
`.replace("__X__", String(options.bounds.x))
    .replace("__Y__", String(options.bounds.y))
    .replace("__WIDTH__", String(options.width))
    .replace("__HEIGHT__", String(options.height))
    .replace("__FPS__", String(options.frameRate));
}

function sendFrame(capture: ActiveGdiCapture, jpeg: Buffer): void {
  if (activeCapture !== capture || !capture.ready || capture.window.isDestroyed()) return;
  capture.window.webContents.send("recorder:native-capture-frame", {
    width: capture.width,
    height: capture.height,
    jpeg,
  });
}

function appendOutput(current: string, chunk: Buffer): string {
  const next = current + chunk.toString("utf8");
  return next.length > 4000 ? next.slice(-4000) : next;
}

function attachFrameReader(capture: ActiveGdiCapture, onFirstFrame: (frame: Buffer) => void): void {
  const stdout = capture.process.stdout;
  if (!stdout) throw new Error("Windows GDI capture did not expose its frame output pipe");

  let pending = Buffer.alloc(0);
  let expectedFrameLength: number | null = null;
  let firstFrameSeen = false;
  stdout.on("data", (chunk: Buffer) => {
    pending = pending.length === 0 ? Buffer.from(chunk) : Buffer.concat([pending, chunk]);

    while (pending.length >= 4) {
      if (expectedFrameLength === null) {
        expectedFrameLength = pending.readUInt32LE(0);
        pending = pending.subarray(4);
        if (expectedFrameLength <= 0 || expectedFrameLength > MAX_FRAME_BYTES) {
          log.warn("Dropping invalid Windows GDI frame length", { bytes: expectedFrameLength });
          expectedFrameLength = null;
          pending = Buffer.alloc(0);
          break;
        }
      }

      if (pending.length < expectedFrameLength) break;
      const frame = Buffer.from(pending.subarray(0, expectedFrameLength));
      pending = pending.subarray(expectedFrameLength);
      expectedFrameLength = null;
      if (!firstFrameSeen) {
        firstFrameSeen = true;
        onFirstFrame(frame);
      } else if (capture.ready) {
        sendFrame(capture, frame);
      } else {
        // Keep only the newest frame while the renderer installs its IPC listener.
        capture.bufferedFrame = frame;
      }
    }

    if (pending.length > MAX_FRAME_BYTES) {
      log.warn("Dropping an oversized incomplete Windows GDI frame", { bytes: pending.length });
      pending = Buffer.alloc(0);
      expectedFrameLength = null;
    }
  });

  capture.process.stderr?.on("data", (chunk: Buffer) => {
    capture.errorOutput = appendOutput(capture.errorOutput, chunk);
  });
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

async function stopCapture(capture: ActiveGdiCapture): Promise<void> {
  if (capture.process.exitCode !== null || capture.process.signalCode !== null) return;
  const closed = new Promise<void>((resolve) => capture.process.once("close", () => resolve()));
  capture.process.kill();
  try {
    await withTimeout(closed, STOP_TIMEOUT_MS, "Windows GDI capture stop");
  } catch (error) {
    log.debug("Windows GDI capture did not stop promptly", error);
  }
}

export async function startWindowsGdiCursorlessCapture(
  options: GdiCaptureOptions,
): Promise<GdiCaptureStart> {
  await stopWindowsGdiCursorlessCapture();

  const powershellPath = path.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const encodedScript = Buffer.from(createCaptureScript(options), "utf16le").toString("base64");
  const child = spawn(
    powershellPath,
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-EncodedCommand",
      encodedScript,
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  const capture: ActiveGdiCapture = {
    ...options,
    process: child,
    id: ++nextCaptureId,
    ready: false,
    bufferedFrame: null,
    errorOutput: "",
  };
  activeCapture = capture;

  const firstFramePromise = new Promise<Buffer>((resolve, reject) => {
    attachFrameReader(capture, resolve);
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (activeCapture === capture && !capture.ready) {
        reject(new Error(
          `Windows GDI screen capture exited before its first frame (code=${code}, signal=${signal}): ${capture.errorOutput}`,
        ));
      } else if (activeCapture === capture) {
        log.warn("Windows GDI capture exited", { code, signal, stderr: capture.errorOutput });
        activeCapture = null;
      }
    });
  });

  try {
    const firstFrame = await withTimeout(firstFramePromise, FIRST_FRAME_TIMEOUT_MS, "Windows GDI first frame");
    setTimeout(() => {
      if (activeCapture !== capture) return;
      capture.ready = true;
      sendFrame(capture, firstFrame);
      if (capture.bufferedFrame) {
        sendFrame(capture, capture.bufferedFrame);
        capture.bufferedFrame = null;
      }
    }, 50);

    log.info("Windows GDI capture started without the system cursor", {
      width: options.width,
      height: options.height,
      frameRate: options.frameRate,
      captureId: capture.id,
      captureMethod: "BitBlt without cursor composition",
    });
    return {
      bounds: { ...options.bounds },
      width: options.width,
      height: options.height,
      captureId: capture.id,
    };
  } catch (error) {
    if (activeCapture === capture) activeCapture = null;
    await stopCapture(capture);
    throw error;
  }
}

export async function stopWindowsGdiCursorlessCapture(captureId?: number): Promise<void> {
  const capture = activeCapture;
  if (!capture || (captureId !== undefined && capture.id !== captureId)) return;
  activeCapture = null;
  capture.ready = false;
  await stopCapture(capture);
}
