/**
 * Recording IPC Handlers — Electron main process
 *
 * Wires the `recorder:*` IPC channels to the services layer.
 *
 * Channels:
 *   recorder:getSources  → list capturable screens/windows
 *   recorder:getMonitors → list monitors with DPI info
 *   recorder:start       → begin a recording session
 *   recorder:pause       → pause cursor telemetry
 *   recorder:resume      → resume cursor telemetry
 *   recorder:stop        → stop session, save cursor dataset
 *   recorder:saveBlob    → save the WebM video blob from the renderer
 */

import { ipcMain, app, desktopCapturer, dialog, shell, screen, session, BrowserWindow } from "electron";
import { notifyChunkFileGrowth } from "../services/chunkFileWatch";
import * as path from "path";
import * as fs from "fs";

import {
  getCaptureSources,
  getMonitors,
  isScreenRecWindowName,
} from "../services/screenRecorder";
import {
  startCursorTracking,
  pauseCursorTracking,
  resumeCursorTracking,
  stopCursorTracking,
  getCaptureBounds,
} from "../services/cursorTracker";
import {
  saveRecording,
  loadCursorDataset,
} from "../services/fileWriter";
import { writeCursorDataset } from "../services/cursorDatasetWriter";
import { createLogger } from "../services/logger";
import {
  startWindowsCursorlessCapture,
  stopWindowsCursorlessCapture,
} from "../services/windowsCursorlessCapture";
import type {
  CaptureSource,
  RecorderStartOptions,
  RecordingArtifacts,
  RecordingSession,
} from "../../shared/types";

const log = createLogger("recording-ipc");

/**
 * Cursor telemetry poll rate, mirrored from cursorTracker.ts.
 *
 * Recorded in cursor.json for downstream consumers; keep the two values in
 * sync.
 */
const TELEMETRY_SAMPLE_RATE_HZ = 120;

// ---------------------------------------------------------------------------
// Session state
// ---------------------------------------------------------------------------

interface ActiveSession {
  sessionId: string;
  startTime: number;
  outputPath: string;
  datasetPath: string;
  captureRegion: { x: number; y: number; width: number; height: number } | null;
  captureTelemetry: boolean;
  captureStarted: boolean;
  /**
   * Encoder settings the renderer resolved. Recorded so `metadata.json` reports
   * what was actually captured instead of a hard-coded guess — the requested
   * frame rate used to be discarded here, so a 30 fps recording was filed as 60.
   */
  requestedFrameRate: number;
  requestedWidth: number;
  requestedHeight: number;
}

let activeSession: ActiveSession | null = null;
let lastArtifacts: (RecordingArtifacts & { stoppedAt: number }) | null = null;

/** Root folder that holds one sub-folder per recording session. */
export function getRecordingsRoot(): string {
  return path.join(
    process.env.HOME ?? process.env.USERPROFILE ?? app.getPath("videos"),
    "recordings"
  );
}

/** Read-only view of the session in progress (used by the MCP server). */
export function getActiveRecordingSession(): {
  sessionId: string;
  startTime: number;
  outputDir: string;
} | null {
  if (!activeSession) return null;
  return {
    sessionId: activeSession.sessionId,
    startTime: activeSession.startTime,
    outputDir: path.dirname(activeSession.outputPath),
  };
}

/** Artifacts from the most recent `recorder:stop` (used by the MCP server). */
export function getLastRecordingArtifacts(): (RecordingArtifacts & { stoppedAt: number }) | null {
  return lastArtifacts;
}
let _mainWindow: BrowserWindow | null = null;
let sourcePickerWindow: BrowserWindow | null = null;
let sourcePickerResolver: ((source: CaptureSource | null) => void) | null = null;
let pendingDisplayCapture: {
  source: Electron.DesktopCapturerSource;
  expiresAt: number;
} | null = null;
const recentCaptureSources = new Map<
  string,
  { source: Electron.DesktopCapturerSource; expiresAt: number }
>();

const SOURCE_LOOKUP_TIMEOUT_MS = 3000;

function cacheCaptureSources(sources: Electron.DesktopCapturerSource[]): void {
  const now = Date.now();
  for (const [sourceId, cached] of recentCaptureSources) {
    if (cached.expiresAt <= now) recentCaptureSources.delete(sourceId);
  }
  const expiresAt = Date.now() + 30_000;
  for (const source of sources) {
    recentCaptureSources.set(source.id, { source, expiresAt });
  }
}

function getCachedCaptureSource(sourceId: string): Electron.DesktopCapturerSource | null {
  const cached = recentCaptureSources.get(sourceId);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    recentCaptureSources.delete(sourceId);
    return null;
  }
  return cached.source;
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

function getRendererBaseUrl(): string {
  if (app.isPackaged) {
    return "app://./";
  }
  return process.env.VITE_DEV_URL ?? "http://localhost:5173";
}

function getPreloadPath(): string {
  const cjsPath = path.join(__dirname, "..", "preload.cjs");
  const jsPath = path.join(__dirname, "..", "preload.js");
  return fs.existsSync(cjsPath) ? cjsPath : jsPath;
}

function getSourcePickerUrl(): string {
  const base = getRendererBaseUrl().replace(/\/?$/, "");
  return `${base}/source-picker`;
}

function closeSourcePickerWindow(): void {
  if (sourcePickerWindow && !sourcePickerWindow.isDestroyed()) {
    sourcePickerWindow.close();
  }
  sourcePickerWindow = null;
}

function resolveSourcePicker(source: CaptureSource | null): void {
  if (sourcePickerResolver) {
    sourcePickerResolver(source);
    sourcePickerResolver = null;
  }
  closeSourcePickerWindow();
}

function createSourcePickerWindow(parent: BrowserWindow): BrowserWindow {
  const win = new BrowserWindow({
    width: 1040,
    height: 780,
    minWidth: 900,
    minHeight: 680,
    backgroundColor: "#0b0b10",
    title: "Choose source",
    frame: false,
    transparent: false,
    modal: true,
    parent,
    resizable: true,
    maximizable: false,
    minimizable: false,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const openPickerUrl = getSourcePickerUrl();
  void win.loadURL(openPickerUrl);
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) {
      win.show();
      win.focus();
    }
  });
  win.on("closed", () => {
    sourcePickerWindow = null;
    if (sourcePickerResolver) {
      sourcePickerResolver(null);
      sourcePickerResolver = null;
    }
  });
  sourcePickerWindow = win;
  return win;
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

/**
 * Register all recording IPC handlers.
 * Call this once from the Electron main process after the window is created.
 */
let recordingHandlersRegistered = false;

export function registerRecordingHandlers(mainWindow: BrowserWindow): void {
  _mainWindow = mainWindow;

  // `ipcMain.handle` throws if a channel is registered twice, and this is
  // re-invoked every time the main window is recreated (`restoreMainWindow`).
  // Re-point at the new window, but only wire the channels once.
  if (recordingHandlersRegistered) return;
  recordingHandlersRegistered = true;

  // Use Electron's supported getDisplayMedia path for native screen capture.
  // The legacy getUserMedia `chromeMediaSource` constraints do not reliably
  // honor the `cursor` policy, so they can bake the Windows pointer into video.
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    const capture = pendingDisplayCapture;
    pendingDisplayCapture = null;
    if (!capture || capture.expiresAt < Date.now()) {
      callback({});
      return;
    }

    callback({ video: capture.source });
  });

  ipcMain.handle("recorder:prepareDisplayCapture", async (_event, sourceId: unknown) => {
    if (typeof sourceId !== "string" || sourceId.length === 0) {
      throw new Error("A valid desktop capture source is required");
    }
    let source = getCachedCaptureSource(sourceId);
    log.debug("Preparing display capture", { sourceId, cachedSource: !!source });
    if (!source) {
      const sources = await withTimeout(
        desktopCapturer.getSources({
          types: ["screen", "window"],
          thumbnailSize: { width: 0, height: 0 },
        }),
        SOURCE_LOOKUP_TIMEOUT_MS,
        "Display source lookup",
      );
      cacheCaptureSources(sources);
      source = sources.find((candidate) => candidate.id === sourceId) ?? null;
    }
    if (!source) throw new Error("The selected capture source is no longer available");
    // Prefer Windows Graphics Capture when the selected source is a monitor.
    // Its cursorCapture:false setting excludes the OS pointer before frames
    // reach the renderer; Chromium's cursor constraint is not reliable on every
    // Electron build and can leave a second pointer baked into the video.
    const windowsCapture = await startWindowsCursorlessCapture(source, mainWindow);
    if (windowsCapture) {
      pendingDisplayCapture = null;
      return {
        captureRegion: windowsCapture.bounds,
        nativeCapture: true,
        width: windowsCapture.width,
        height: windowsCapture.height,
        captureId: windowsCapture.captureId,
      };
    }

    pendingDisplayCapture = { source, expiresAt: Date.now() + 10_000 };
    log.info("Using Electron display capture fallback", { sourceId });

    // Electron screen bounds and cursor positions are both in logical pixels.
    // Return the exact monitor rectangle even when the video track is scaled.
    if (source.id.startsWith("screen") && source.display_id) {
      const display = screen.getAllDisplays().find((candidate) => String(candidate.id) === source.display_id);
      if (display) return { captureRegion: { ...display.bounds }, nativeCapture: false };
    }
    return { captureRegion: null, nativeCapture: false };
  });

  ipcMain.handle("recorder:stopDisplayCapture", async (_event, captureId: unknown) => {
    await stopWindowsCursorlessCapture(
      typeof captureId === "number" && Number.isFinite(captureId) ? captureId : undefined,
    );
  });

  // ── Source / monitor discovery ───────────────────────────────────────────

  ipcMain.handle("recorder:getSources", async () => {
    return getCaptureSources();
  });

  // Capture the recorder viewport for developer screenshots. This is a
  // compositor capture, so it includes canvas/WebGL content that a DOM-only
  // screenshot implementation would miss.
  ipcMain.handle("recorder:capture-page", async () => {
    if (!_mainWindow || _mainWindow.isDestroyed()) return null;
    const image = await _mainWindow.webContents.capturePage();
    return image.isEmpty() ? null : image.toDataURL();
  });

  // ── All sources with thumbnails for picker UI ────────────────────────────

  ipcMain.handle("recorder:getAllSources", async () => {
    const sources = await desktopCapturer.getSources({
      types: ["screen", "window"],
      thumbnailSize: { width: 320, height: 200 },
      fetchWindowIcons: true,
    });
    cacheCaptureSources(sources);
    return sources
      .filter((s) => !isScreenRecWindowName(s.name))
      .map((s) => ({
        id: s.id,
        name: s.name,
        type: s.id.startsWith("screen") ? "screen" : "window",
        thumbnailDataUrl: s.thumbnail.toDataURL(),
        appIconDataUrl: s.appIcon ? s.appIcon.toDataURL() : null,
      }));
  });

  ipcMain.handle("recorder:getMonitors", async () => {
    return getMonitors();
  });

  // ── desktopCapturer — return primary screen source ID for getUserMedia ───

  ipcMain.handle("recorder:getScreenSourceId", async () => {
    const sources = await desktopCapturer.getSources({ types: ["screen"] });
    cacheCaptureSources(sources);
    // Prefer "Entire Screen" or the first screen source
    const primary =
      sources.find((s) => s.name === "Entire Screen" || s.name === "Screen 1") ??
      sources[0];
    log.debug("getScreenSourceId", { sources: sources.map((s) => s.name), selected: primary?.name });
    return primary?.id ?? null;
  });

  /**
   * Region capture: same as getScreenSourceId but the renderer will apply
   * a client-side crop using the bounds it passes back.
   * We capture the full screen; region cropping is done in the renderer/compositor.
   */
  ipcMain.handle("recorder:getScreenSourceIdForRegion", async () => {
    const sources = await desktopCapturer.getSources({ types: ["screen"] });
    cacheCaptureSources(sources);
    const primary =
      sources.find((s) => s.name === "Entire Screen" || s.name === "Screen 1") ??
      sources[0];
    log.debug("getScreenSourceIdForRegion", { selected: primary?.name });
    return primary?.id ?? null;
  });

  // ── Session lifecycle ────────────────────────────────────────────────────

  ipcMain.handle("recorder:pickSource", async (): Promise<CaptureSource | null> => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return null;
    }

    return new Promise((resolve) => {
      sourcePickerResolver = resolve;

      if (sourcePickerWindow && !sourcePickerWindow.isDestroyed()) {
        sourcePickerWindow.focus();
        return;
      }

      createSourcePickerWindow(mainWindow);
    });
  });

  ipcMain.handle(
    "recorder:confirmSourcePickerSelection",
    async (_event, source: CaptureSource | null): Promise<void> => {
      resolveSourcePicker(source);
    }
  );

  ipcMain.handle(
    "recorder:start",
    async (_event, opts: RecorderStartOptions): Promise<RecordingSession> => {
      log.debug("recorder:start", opts);
      const sessionId = `session-${Date.now()}`;
      const outputDir = path.join(
        process.env.HOME ?? process.env.USERPROFILE ?? app.getPath("videos"),
        "recordings",
        sessionId
      );
      fs.mkdirSync(outputDir, { recursive: true });

      const outputPath = path.join(outputDir, "video.webm");
      const datasetPath = path.join(outputDir, "cursor.json");

activeSession = {
        sessionId,
        startTime: Date.now(),
        outputPath,
        datasetPath,
        captureRegion: opts.captureRegion ?? null,
        captureTelemetry: opts.captureTelemetry,
        captureStarted: false,
        requestedFrameRate:
          Number.isFinite(opts.frameRate) && opts.frameRate > 0 ? opts.frameRate : 60,
        requestedWidth: opts.width,
        requestedHeight: opts.height,
      };

      log.info("Session created", { sessionId, outputDir });
      return { sessionId, startedAt: activeSession.startTime };
    }
  );

  ipcMain.handle("recorder:beginCapture", async (_event, videoStartedAtMs: unknown) => {
    if (!activeSession) throw new Error("No active recording session");
    if (!activeSession.captureTelemetry || activeSession.captureStarted) return;

    const startTime = typeof videoStartedAtMs === "number" && Number.isFinite(videoStartedAtMs)
      ? videoStartedAtMs
      : Date.now();
    activeSession.startTime = startTime;
    activeSession.captureStarted = true;
    startCursorTracking(mainWindow, activeSession.captureRegion, startTime);
    log.debug("Capture and cursor telemetry started", { startTime });
  });

  ipcMain.handle("recorder:pause", async () => {
    pauseCursorTracking();
  });

  ipcMain.handle("recorder:resume", async () => {
    resumeCursorTracking();
  });

  ipcMain.handle("recorder:stop", async (): Promise<RecordingArtifacts> => {
    log.info("recorder:stop");
    if (!activeSession) throw new Error("No active recording session");

    const { sessionId, startTime, outputPath, datasetPath, captureRegion, requestedFrameRate } =
      activeSession;
    const duration = (Date.now() - startTime) / 1000;

// Stop cursor telemetry and retrieve samples
    const samples = stopCursorTracking();
    log.info("Telemetry collected", { samples: samples.length });

    // Persist cursor dataset.
    //
    // The tracker's resolved bounds are the single source of truth for the
    // dataset's `region` and `dpi`: every sample above was normalized against
    // exactly this rectangle. Recomputing it here (the previous
    // `captureRegion ?? primaryDisplay.bounds`) could disagree with the samples
    // — e.g. a capture of a secondary display records region at the primary
    // display's origin, silently shifting the whole cursor path on replay.
    const captureBounds = getCaptureBounds();
    const primaryDisplay = screen.getPrimaryDisplay();
    const bounds = captureBounds?.region ?? primaryDisplay.bounds;
    const dpi = captureBounds?.scaleFactor ?? primaryDisplay.scaleFactor;
    const isRegion = captureBounds?.isRegion ?? !!captureRegion;

    const dataset = {
      version: 2 as const,
      sessionId,
      duration,
      sampleRate: TELEMETRY_SAMPLE_RATE_HZ,
      dpi,
      region: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
      samples,
      clicks: samples.filter((s) => s.click),
      scrolls: samples.filter((s) => s.scroll),
      source: {
        type: isRegion ? ("region" as const) : ("screen" as const),
        name: isRegion ? "Selected Region" : "Primary Display",
        ...(captureBounds?.displayId != null ? { monitorId: String(captureBounds.displayId) } : {}),
      },
    };

    // Persisted through a streaming writer rather than JSON.stringify.
    //
    // The dataset holds one sample per captured frame — 216,000 of them for a
    // one-hour recording. Stringified in one piece that is a ~25MB string built
    // while the sample objects are still live, which roughly doubles peak memory
    // at the busiest moment in the app's lifecycle and grows without limit, so
    // it is the thing that eventually breaks long recordings rather than merely
    // slowing them down. See electron/services/cursorDatasetWriter.ts.
    writeCursorDataset(datasetPath, dataset);
    log.info("cursor.json saved", { datasetPath, region: dataset.region, dpi: dataset.dpi, source: dataset.source, samples: dataset.samples.length });

    // Write metadata.json
    const metadataPath = path.join(path.dirname(datasetPath), "metadata.json");
    const metadata = {
      sessionId,
      startedAt: startTime,
      duration,
      frameRate: requestedFrameRate,
      resolution: { width: bounds.width, height: bounds.height },
      source: { type: captureRegion ? "region" : "screen", name: captureRegion ? "Selected Region" : "Primary Display" },
      videoPath: outputPath,
      cursorDatasetPath: datasetPath,
    };
    fs.writeFileSync(metadataPath, JSON.stringify(metadata, null, 2), "utf8");
    log.debug("metadata.json saved", { metadataPath });

    let fileSizeBytes = 0;
    if (fs.existsSync(outputPath)) {
      fileSizeBytes = fs.statSync(outputPath).size;
    }

    activeSession = null;
    lastArtifacts = {
      sessionId,
      videoPath: outputPath,
      cursorDatasetPath: datasetPath,
      duration,
      fileSizeBytes,
      stoppedAt: Date.now(),
    };

    log.info("Recording artifacts", { sessionId, videoPath: outputPath, cursorDatasetPath: datasetPath, duration: Number(duration.toFixed(2)) });
    return { sessionId, videoPath: outputPath, cursorDatasetPath: datasetPath, duration, fileSizeBytes };
  });

  // ── Video blob persistence ───────────────────────────────────────────────

  ipcMain.handle(
    "recorder:saveBlob",
    async (
      _event,
      sessionId: string,
      buffer: ArrayBuffer
    ): Promise<{ videoPath: string; fileSizeBytes: number }> => {
      // Derive output path from sessionId
      const outputDir = path.join(
        process.env.HOME ?? process.env.USERPROFILE ?? app.getPath("videos"),
        "recordings",
        sessionId
      );
      fs.mkdirSync(outputDir, { recursive: true });
      const videoPath = path.join(outputDir, "video.webm");
      fs.writeFileSync(videoPath, Buffer.from(buffer));
      const { size } = fs.statSync(videoPath);
      log.debug("video.webm saved", { videoPath, size });
      return { videoPath, fileSizeBytes: size };
    }
  );

  ipcMain.handle(
    "recorder:saveNamedBlob",
    async (
      _event,
      sessionId: string,
      fileName: string,
      buffer: ArrayBuffer
    ): Promise<{ filePath: string; fileSizeBytes: number }> => {
      const outputDir = path.join(
        process.env.HOME ?? process.env.USERPROFILE ?? app.getPath("videos"),
        "recordings",
        sessionId
      );
      fs.mkdirSync(outputDir, { recursive: true });
      const safeFileName = path.basename(fileName);
      const filePath = path.join(outputDir, safeFileName);
      fs.writeFileSync(filePath, Buffer.from(buffer));
      const { size } = fs.statSync(filePath);
      log.debug("Named blob saved", { filePath, size });
      return { filePath, fileSizeBytes: size };
    }
  );

  // ── Streaming chunk append — keeps renderer memory flat over long recordings ─
  // Each MediaRecorder chunk is appended to <sessionDir>/<fileName> as it
  // arrives, so the renderer never has to hold every Blob in memory. The file
  // is finalized by closing the recorder; no merge step is needed on stop.

  // Track open write streams per (sessionId, fileName) so we can flush/close.
  const openChunkStreams = new Map<string, number>(); // key → fd
  // Bytes appended so far per file (lets instant share follow the file).
  const chunkFileSizes = new Map<string, number>();

  function chunkStreamKey(sessionId: string, fileName: string): string {
    return `${sessionId}::${path.basename(fileName)}`;
  }

  function getChunkFilePath(sessionId: string, fileName: string): string {
    const outputDir = path.join(
      process.env.HOME ?? process.env.USERPROFILE ?? app.getPath("videos"),
      "recordings",
      sessionId
    );
    fs.mkdirSync(outputDir, { recursive: true });
    return path.join(outputDir, path.basename(fileName));
  }

  ipcMain.handle(
    "recorder:appendBlobChunk",
    async (
      _event,
      sessionId: string,
      fileName: string,
      buffer: ArrayBuffer
    ): Promise<{ ok: true; bytesWritten: number }> => {
      const filePath = getChunkFilePath(sessionId, fileName);
      const key = chunkStreamKey(sessionId, fileName);
      let fd = openChunkStreams.get(key);
      if (fd === undefined) {
        // O_WRONLY | O_CREAT | O_APPEND, mode 0o644
        fd = fs.openSync(filePath, "w", 0o644);
        openChunkStreams.set(key, fd);
      }
      const buf = Buffer.from(buffer);
      fs.appendFileSync(fd, buf);
      const total = (chunkFileSizes.get(key) ?? 0) + buf.byteLength;
      chunkFileSizes.set(key, total);
      notifyChunkFileGrowth(sessionId, fileName, total);
      return { ok: true, bytesWritten: buf.byteLength };
    }
  );

  ipcMain.handle(
    "recorder:finalizeChunkFile",
    async (
      _event,
      sessionId: string,
      fileName: string
    ): Promise<{ filePath: string; fileSizeBytes: number } | null> => {
      const key = chunkStreamKey(sessionId, fileName);
      const fd = openChunkStreams.get(key);
      if (fd === undefined) return null;
      fs.closeSync(fd);
      openChunkStreams.delete(key);
      chunkFileSizes.delete(key);
      const filePath = getChunkFilePath(sessionId, fileName);
      if (!fs.existsSync(filePath)) return null;
      const { size } = fs.statSync(filePath);
      log.debug("Chunk file finalized", { filePath, size });
      return { filePath, fileSizeBytes: size };
    }
  );

  ipcMain.handle(
    "recorder:readRecordingBlob",
    async (
      _event,
      sessionId: string,
      fileName: string
    ): Promise<{ buffer: ArrayBuffer; fileSizeBytes: number } | null> => {
      const filePath = getChunkFilePath(sessionId, fileName);
      if (!fs.existsSync(filePath)) return null;
      const buf = fs.readFileSync(filePath);
      return {
        buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
        fileSizeBytes: buf.byteLength,
      };
    }
  );

  ipcMain.handle(
    "recorder:readRecordingBlobChunk",
    async (
      _event,
      sessionId: string,
      fileName: string,
      offset: number,
      length: number
    ): Promise<{ buffer: ArrayBuffer; fileSizeBytes: number } | null> => {
      const filePath = getChunkFilePath(sessionId, fileName);
      if (!fs.existsSync(filePath)) return null;

      const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
      const safeLength = Math.min(64 * 1024 * 1024, Math.max(1, Math.floor(Number(length) || 0)));
      const handle = await fs.promises.open(filePath, "r");
      try {
        const { size } = await handle.stat();
        if (safeOffset >= size) return { buffer: new ArrayBuffer(0), fileSizeBytes: size };
        const bytesToRead = Math.min(safeLength, size - safeOffset);
        const buffer = Buffer.allocUnsafe(bytesToRead);
        const result = await handle.read(buffer, 0, bytesToRead, safeOffset);
        return {
          buffer: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + result.bytesRead),
          fileSizeBytes: size,
        };
      } finally {
        await handle.close();
      }
    }
  );

  ipcMain.handle(
    "recorder:getRecordingPath",
    async (
      _event,
      sessionId: string,
      fileName: string
    ): Promise<{ filePath: string; exists: boolean; fileSizeBytes: number }> => {
      const filePath = getChunkFilePath(sessionId, fileName);
      const exists = fs.existsSync(filePath);
      const fileSizeBytes = exists ? fs.statSync(filePath).size : 0;
      return { filePath, exists, fileSizeBytes };
    }
  );

  // ── Disk space info — used by the renderer to warn before long recordings ──

  ipcMain.handle("recorder:getDiskInfo", async (): Promise<{
    recordingsDir: string;
    freeBytes: number;
    totalBytes: number;
  } | null> => {
    try {
      const recordingsDir = path.join(
        process.env.HOME ?? process.env.USERPROFILE ?? app.getPath("videos"),
        "recordings"
      );
      fs.mkdirSync(recordingsDir, { recursive: true });
      // statvfs is not available on Windows; use fs.statfs if present (Node 18.15+).
      const anyFs = fs as unknown as {
        statfs?: (p: string, cb: (err: NodeJS.ErrnoException | null, stats: { bavail: number; blocks: number; bsize: number }) => void) => void;
      };
      if (typeof anyFs.statfs === "function") {
        return await new Promise((resolve) => {
          anyFs.statfs!(recordingsDir, (err, stats) => {
            if (err) {
              resolve(null);
              return;
            }
            const freeBytes = stats.bavail * stats.bsize;
            const totalBytes = stats.blocks * stats.bsize;
            resolve({ recordingsDir, freeBytes, totalBytes });
          });
        });
      }
      return null;
    } catch {
      return null;
    }
  });

  // ── Dataset I/O ──────────────────────────────────────────────────────────

  ipcMain.handle("dataset:load", async (_event, filePath: string) => {
    return loadCursorDataset(filePath);
  });

  // ── Native save dialog ───────────────────────────────────────────────────

  ipcMain.handle(
    "export:selectPath",
    async (
      _event,
      defaultName: string = "recording.webm",
      demoMode: boolean = false
    ): Promise<{ canceled: boolean; filePath?: string }> => {
      if (demoMode && !app.isPackaged && process.env.ELECTRON_DEV === "true") {
        const demoExportDir = path.resolve(process.cwd(), "artifacts", "exports");
        fs.mkdirSync(demoExportDir, { recursive: true });
        return { canceled: false, filePath: path.join(demoExportDir, path.basename(defaultName)) };
      }

      const result = await dialog.showSaveDialog(mainWindow!, {
        title: "Export Video",
        defaultPath: defaultName,
        buttonLabel: "Save",
        filters: [
          { name: "Video Files", extensions: ["webm", "mp4", "mov"] },
          { name: "All Files", extensions: ["*"] },
        ],
      });
      return { canceled: result.canceled, filePath: result.filePath };
    }
  );

  ipcMain.handle(
    "export:saveToPath",
    async (
      _event,
      filePath: string,
      buffer: ArrayBuffer
    ): Promise<{ fileSizeBytes: number }> => {
      const dir = path.dirname(filePath);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(filePath, Buffer.from(buffer));
      const { size } = fs.statSync(filePath);
      log.debug("export:saveToPath", { filePath, size });
      return { fileSizeBytes: size };
    }
  );

  ipcMain.handle("export:openFile", async (_event, filePath: string) => {
    await shell.openPath(filePath);
  });

  ipcMain.handle("export:showInFolder", async (_event, filePath: string) => {
    shell.showItemInFolder(filePath);
  });

  ipcMain.handle(
    "project:selectSavePath",
    async (
      _event,
      defaultName: string = "Untitled Project.rec"
    ): Promise<{ canceled: boolean; filePath?: string }> => {
      const safeDefaultName = path.basename(defaultName).endsWith(".rec")
        ? path.basename(defaultName)
        : `${path.basename(defaultName)}.rec`;
      const defaultDir = path.join(app.getPath("documents"), "Tempo Projects");
      fs.mkdirSync(defaultDir, { recursive: true });

      const result = await dialog.showSaveDialog(mainWindow!, {
        title: "Save Project",
        defaultPath: path.join(defaultDir, safeDefaultName),
        buttonLabel: "Save",
        filters: [
          { name: "Tempo Recording Projects", extensions: ["rec"] },
          { name: "All Files", extensions: ["*"] },
        ],
      });

      return { canceled: result.canceled, filePath: result.filePath };
    }
  );

  ipcMain.handle(
    "project:saveToPath",
    async (
      _event,
      filePath: string,
      contents: string
    ): Promise<{ filePath: string; fileSizeBytes: number }> => {
      const resolvedPath = filePath.endsWith(".rec") ? filePath : `${filePath}.rec`;
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
      fs.writeFileSync(resolvedPath, contents, "utf8");
      const { size } = fs.statSync(resolvedPath);
      return { filePath: resolvedPath, fileSizeBytes: size };
    }
  );

  ipcMain.handle(
    "project:selectOpenPath",
    async (): Promise<{ canceled: boolean; filePath?: string }> => {
      const defaultDir = path.join(app.getPath("documents"), "Tempo Projects");
      fs.mkdirSync(defaultDir, { recursive: true });

      const result = await dialog.showOpenDialog(mainWindow!, {
        title: "Open Project",
        defaultPath: defaultDir,
        buttonLabel: "Open",
        properties: ["openFile"],
        filters: [
          { name: "Tempo Recording Projects", extensions: ["rec"] },
          { name: "All Files", extensions: ["*"] },
        ],
      });

      return {
        canceled: result.canceled,
        filePath: result.filePaths[0],
      };
    }
  );

  ipcMain.handle(
    "project:readFromPath",
    async (_event, filePath: string): Promise<{ filePath: string; contents: string }> => {
      return {
        filePath,
        contents: fs.readFileSync(filePath, "utf8"),
      };
    }
  );
}
