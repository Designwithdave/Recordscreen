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

import { ipcMain, app, desktopCapturer, dialog, shell, screen, BrowserWindow } from "electron";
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
import { setRecordingActive } from "../services/globalInput";
import { writeCursorDataset } from "../services/cursorDatasetWriter";
import { startCursorSuppression, type CursorSuppressor } from "../services/windowsCursorSuppress";
import { createLogger } from "../services/logger";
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
 * Recorded in cursor.json so the editor and export compositor know the
 * temporal resolution of the path they are interpolating. Kept as a literal
 * rather than imported to avoid coupling the IPC layer to tracker internals —
 * the two must be changed together.
 */
const TELEMETRY_SAMPLE_RATE_HZ = 60;

// ---------------------------------------------------------------------------
// Session state
// ---------------------------------------------------------------------------

interface ActiveSession {
  sessionId: string;
  startTime: number;
  outputPath: string;
  datasetPath: string;
  captureRegion: { x: number; y: number; width: number; height: number } | null;
  /**
   * Encoder settings the renderer resolved. Recorded so `metadata.json` reports
   * what was actually captured instead of a hard-coded guess — the requested
   * frame rate used to be discarded here, so a 30 fps recording was filed as 60.
   */
  requestedFrameRate: number;
  requestedWidth: number;
  requestedHeight: number;
  /**
   * Whether the OS cursor is in the recorded pixels.
   *
   * Decided by the renderer's capture constraint and needed at stop time, when
   * `opts` is long gone — so it is latched here at start. Defaults to `true`
   * (baked in), the safe answer: a false `false` would composite a second
   * pointer over a recording that already had one.
   */
  cursorBurnedIn: boolean;
}

let activeSession: ActiveSession | null = null;

/**
 * The OS-cursor hook for the current recording, if one was installed.
 *
 * Held here rather than in the service's module state alone so `recorder:stop`
 * can be sure it stopped the hook *this session* started.
 */
let cursorSuppressor: CursorSuppressor | null = null;
let _mainWindow: BrowserWindow | null = null;
let sourcePickerWindow: BrowserWindow | null = null;
let sourcePickerResolver: ((source: CaptureSource | null) => void) | null = null;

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
        requestedFrameRate:
          Number.isFinite(opts.frameRate) && opts.frameRate > 0 ? opts.frameRate : 60,
        requestedWidth: opts.width,
        requestedHeight: opts.height,
        cursorBurnedIn: opts.cursorBurnedIn !== false,
      };

if (opts.captureTelemetry) {
        startCursorTracking(mainWindow, opts.captureRegion ?? null);
        // Open the live mouse-telemetry gate only when the session actually
        // captures the cursor — otherwise 60Hz messages would flow with nothing
        // to show them.
        setRecordingActive(true);
        log.debug("Cursor tracker started");
      }

      /*
       * Keep the OS pointer out of the footage.
       *
       * Only when the renderer asked for clean footage (`cursorBurnedIn: false`).
       * Theme mode records the user's real Windows cursor deliberately, so hiding
       * it there would break the one mode that exists to capture it.
       *
       * This is the only mechanism that actually works here. Chromium does not
       * honour `cursor: "never"` — `applyConstraints` leaves `getSettings()`
       * reporting `"always"`, and `DesktopCapturerSource` has no cursor flag — so
       * the alternative was an OS cursor baked into every frame with the studio
       * cursor drawn on top of it. The cursor is composited by DWM, so a cursor
       * that is never drawn never enters the frame at all.
       *
       * The renderer draws the studio cursor throughout, so the pointer does not
       * disappear from the user's experience — only from the recording.
       */
      if (opts.hideSystemCursor !== false) {
        const suppressor = startCursorSuppression();
        if (suppressor) {
          cursorSuppressor = suppressor;
          // Awaited so the hook is installed before the first frame is captured.
          // A rejection is logged, not thrown: a recording without suppression is
          // still worth making, and the renderer tells the user the cursor is in it.
          suppressor.started.catch((error) => {
            log.warn("OS cursor suppression unavailable", { error: String(error) });
          });
        } else {
          log.info("OS cursor suppression unsupported on this platform");
        }
      }

      log.info("Session created", { sessionId, outputDir });
      return { sessionId, startedAt: activeSession.startTime };
    }
  );

  ipcMain.handle("recorder:pause", async () => {
    pauseCursorTracking();
    // Paused capture has nothing to visualize, so live mouse telemetry stops too.
    setRecordingActive(false);
  });

  ipcMain.handle("recorder:resume", async () => {
    resumeCursorTracking();
    setRecordingActive(true);
  });

  ipcMain.handle("recorder:stop", async (): Promise<RecordingArtifacts> => {
    log.info("recorder:stop");
    if (!activeSession) throw new Error("No active recording session");

    const { sessionId, startTime, outputPath, datasetPath, captureRegion, requestedFrameRate } =
      activeSession;
    const duration = (Date.now() - startTime) / 1000;

// Stop cursor telemetry and retrieve samples
    const samples = stopCursorTracking();

    /*
     * Restore the OS pointer before anything else, and regardless of what else
     * fails below. A recording that errors out must not leave the user with no
     * cursor — the suppressor is idempotent, and the child's stdin-EOF path means
     * a crash here is survivable too.
     */
    if (cursorSuppressor) {
      cursorSuppressor.stop();
      cursorSuppressor = null;
    }
    // Close the live telemetry gate before the (synchronous) dataset write so a
    // slow disk cannot leave the 60Hz broadcast running.
    setRecordingActive(false);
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
        ...(captureBounds?.displayId != null ? { monitorId: captureBounds.displayId } : {}),
      },
      // Written explicitly rather than left to the reader's default. Every
      // recording from here on states the fact; only pre-existing files rely on
      // absence meaning "baked in".
      cursorBurnedIn: activeSession?.cursorBurnedIn !== false,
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
      defaultName: string = "recording.webm"
    ): Promise<{ canceled: boolean; filePath?: string }> => {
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
