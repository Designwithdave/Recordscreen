import { app, screen, type BrowserWindow } from "electron";
import * as path from "path";
import { pathToFileURL } from "url";
import { createLogger } from "./logger";
import {
  startWindowsGdiCursorlessCapture,
  stopWindowsGdiCursorlessCapture,
} from "./windowsGdiCursorlessCapture";

const log = createLogger("windows-cursorless-capture");
const CAPTURE_START_TIMEOUT_MS = 3000;
const CAPTURE_STOP_TIMEOUT_MS = 1000;

export interface NativeCaptureFrame {
  width: number;
  height: number;
  jpeg: Uint8Array;
}

export interface NativeCaptureStart {
  bounds: { x: number; y: number; width: number; height: number };
  width: number;
  height: number;
  captureId: number;
}

type CaptureModule = typeof import("@screen-capture/node");
type CaptureSession = InstanceType<CaptureModule["ScreenCapture"]>;

interface ActiveCapture {
  session: CaptureSession;
  window: BrowserWindow;
  generation: number;
}

let modulePromise: Promise<CaptureModule> | null = null;
let activeCapture: ActiveCapture | null = null;
let captureGeneration = 0;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

function loadCaptureModule(): Promise<CaptureModule> {
  if (modulePromise) return modulePromise;

  const entry = app.isPackaged
    ? path.join(
        process.resourcesPath,
        "vendor",
        "node_modules",
        "@screen-capture",
        "node",
        "dist",
        "index.mjs",
      )
    : require.resolve("@screen-capture/node");
  const target = app.isPackaged ? pathToFileURL(entry).href : entry;
  const importEsm = new Function("specifier", "return import(specifier)") as (
    specifier: string,
  ) => Promise<CaptureModule>;

  modulePromise = importEsm(target).catch((error) => {
    modulePromise = null;
    throw error;
  });
  return modulePromise;
}

async function stopActiveCapture(expectedGeneration?: number): Promise<void> {
  const previous = activeCapture;
  if (expectedGeneration !== undefined && previous?.generation !== expectedGeneration) return;
  activeCapture = null;
  captureGeneration += 1;
  if (!previous) return;
  try {
    await withTimeout(previous.session.stop(), CAPTURE_STOP_TIMEOUT_MS, "Windows Graphics Capture stop");
  } catch (error) {
    log.debug("Native capture stop reported an error", error);
  }
}

async function pumpFrames(capture: ActiveCapture, firstFrame: Awaited<ReturnType<CaptureSession["nextFrame"]>>): Promise<void> {
  let frame = firstFrame;
  let lastSentAt = 0;

  try {
    while (frame && activeCapture === capture && capture.generation === captureGeneration) {
      const now = Date.now();
      // ScreenRec records at up to 60fps. JPEG keeps the WGC-to-renderer IPC
      // payload bounded while preserving the screen text at the encoder's
      // default quality.
      if (now - lastSentAt >= 16) {
        const jpeg = frame.encode("jpeg" as never);
        if (!capture.window.isDestroyed()) {
          capture.window.webContents.send("recorder:native-capture-frame", {
            width: frame.width,
            height: frame.height,
            jpeg,
          } satisfies NativeCaptureFrame);
        }
        lastSentAt = now;
      }
      frame = await capture.session.nextFrame();
    }
  } catch (error) {
    if (activeCapture === capture) {
      log.error("Windows Graphics Capture frame loop failed", error);
      void stopActiveCapture();
    }
  }
}

/**
 * Start WGC for the selected monitor with native cursor composition disabled.
 * Return null for window capture or when this Windows build cannot guarantee
 * cursor exclusion so the caller can retain the Electron display-capture path.
 */
export async function startWindowsCursorlessCapture(
  source: Electron.DesktopCapturerSource,
  mainWindow: BrowserWindow | null,
): Promise<NativeCaptureStart | null> {
  if (process.platform !== "win32" || !mainWindow || mainWindow.isDestroyed()) return null;
  if (!source.id.startsWith("screen:")) return null;
  if (!source.display_id) return null;

  let session: CaptureSession | null = null;
  try {
    const electronDisplays = screen.getAllDisplays();
    const display = electronDisplays.find((candidate) => String(candidate.id) === source.display_id);
    if (!display) {
      log.warn("Selected display is no longer available; using Electron display capture", {
        displayId: source.display_id,
      });
      return null;
    }

    await stopActiveCapture();
    try {
      const scale = display.scaleFactor || 1;
      const gdiCapture = await startWindowsGdiCursorlessCapture({
        window: mainWindow,
        bounds: {
          x: Math.round(display.bounds.x * scale),
          y: Math.round(display.bounds.y * scale),
          width: Math.round(display.bounds.width * scale),
          height: Math.round(display.bounds.height * scale),
        },
        width: Math.round(display.bounds.width * scale),
        height: Math.round(display.bounds.height * scale),
        frameRate: 30,
      });
      return gdiCapture;
    } catch (error) {
      log.warn("FFmpeg GDI cursorless capture could not start; trying Windows Graphics Capture", error);
    }

    log.debug("Loading Windows Graphics Capture module");
    const module = await withTimeout(
      loadCaptureModule(),
      CAPTURE_START_TIMEOUT_MS,
      "Windows Graphics Capture module load",
    );
    const captureSupport = module.captureApiSupport();
    const supported = module.isSupported();
    log.debug("Windows capture API support", {
      supported,
      cursorSettings: captureSupport.cursorSettings,
      borderSettings: captureSupport.borderSettings,
    });
    if (!supported || !captureSupport.cursorSettings) {
      log.warn("WGC cursor exclusion is unavailable; using Electron display capture");
      return null;
    }

    const monitors = module.enumerateMonitors();
    const byHandle = monitors.find((monitor) => String(monitor.handle) === source.display_id);
    const byDimensions = monitors.filter((monitor) =>
      monitor.width === Math.round(display.bounds.width * display.scaleFactor) &&
      monitor.height === Math.round(display.bounds.height * display.scaleFactor)
    );
    const electronIndex = electronDisplays.indexOf(display);
    const monitor = byHandle ?? byDimensions[electronIndex] ?? byDimensions[0] ?? module.primaryMonitor();

    session = new module.ScreenCapture({
      monitorIndex: monitor.index,
      cursorCapture: false,
      // The native Windows capture backend produces BGRA frames. RGBA is
      // supported by the package on macOS and Wayland, but can fail in the
      // Windows frame handler before the first frame reaches the renderer.
      colorFormat: "bgra8" as never,
      ...(captureSupport.borderSettings ? { drawBorder: false } : {}),
    });

    log.debug("Starting Windows Graphics Capture", {
      sourceId: source.id,
      monitorIndex: monitor.index,
      cursorCapture: false,
    });
    const firstFrame = await withTimeout(
      (async () => {
        await session.start();
        return session.nextFrame();
      })(),
      CAPTURE_START_TIMEOUT_MS,
      "Windows Graphics Capture first frame",
    );
    if (!firstFrame) throw new Error("Windows Graphics Capture returned no initial frame");

    const generation = ++captureGeneration;
    const active: ActiveCapture = { session, window: mainWindow, generation };
    activeCapture = active;
    // Let the renderer finish the prepareDisplayCapture IPC call and register
    // its frame listener before the initial frame is emitted. WGC may not emit
    // another frame until the desktop changes, so losing this first frame
    // would leave the initial recording picture blank on a static screen.
    setTimeout(() => void pumpFrames(active, firstFrame), 50);

    log.info("Windows Graphics Capture started with cursor capture disabled", {
      displayId: source.display_id,
      monitorIndex: monitor.index,
      width: firstFrame.width,
      height: firstFrame.height,
      captureId: generation,
      cursorCapture: false,
    });

    return {
      bounds: { ...display.bounds },
      width: firstFrame.width,
      height: firstFrame.height,
      captureId: generation,
    };
  } catch (error) {
    if (session) {
      try {
        await withTimeout(session.stop(), CAPTURE_STOP_TIMEOUT_MS, "Windows Graphics Capture stop");
      } catch (stopError) {
        log.debug("Windows Graphics Capture cleanup did not finish promptly", stopError);
      }
    }
    log.warn("Windows Graphics Capture could not start; using Electron display capture", error);
    return null;
  }
}

export function stopWindowsCursorlessCapture(captureId?: number): Promise<void> {
  return Promise.all([
    stopActiveCapture(captureId),
    stopWindowsGdiCursorlessCapture(captureId),
  ]).then(() => undefined);
}
