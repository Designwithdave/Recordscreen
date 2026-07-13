/**
 * ⚠️  LEGACY WRAPPER — NOT USED BY THE PRODUCTION BUILD
 *
 * The production build entry point is:  electron/main.ts
 * Built by:  npm run electron:build  (root package.json)
 *
 * This electron-wrapper/ directory is a standalone project kept for reference.
 * Do not run `npm run dist` here expecting it to match the production output.
 */

/**
 * Electron Main Process — Native Windows Recorder Service
 *
 * Wraps the Tempo Lab React UI and exposes native capabilities:
 *   - desktopCapturer  → screen/window source enumeration
 *   - screen API       → cursor telemetry at ~120Hz (fallback from native hook)
 *   - IPC handlers     → full recorder:* and dataset:* channel set
 *
 * The React UI communicates via window.electronBridge (injected by preload.ts).
 * See src/lib/nativeBridge.ts in the React app for the full IPC contract.
 */

import {
  app,
  BrowserWindow,
  ipcMain,
  screen,
  desktopCapturer,
  shell,
} from "electron";
import * as path from "path";
import * as fs from "fs";
import { spawn, ChildProcess } from "child_process";

// ─────────────────────────────────────────────────────────────────────────────
// Types (mirrored from nativeBridge.ts)
// ─────────────────────────────────────────────────────────────────────────────

interface NativeCursorSample {
  t: number;       // seconds from recording start
  x: number;       // 0-100% of capture region width
  y: number;       // 0-100% of capture region height
  click?: boolean;
  scroll?: boolean;
  scrollDelta?: number;
  dpi?: number;    // monitor scale factor at sample time
}

interface RecorderStartOptions {
  sourceId: string;
  width: number;
  height: number;
  frameRate: number;
  captureAudio: boolean;
  micDeviceId?: string;
  captureTelemetry: boolean;
}

interface RecordingArtifacts {
  sessionId: string;
  videoPath: string;
  cursorDatasetPath: string;
  duration: number;
  fileSizeBytes: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Session state
// ─────────────────────────────────────────────────────────────────────────────

let mainWindow: BrowserWindow | null = null;

let recordingSession: {
  sessionId: string;
  startTime: number;
  outputPath: string;
  datasetPath: string;
  samples: NativeCursorSample[];
  ffmpegProcess: ChildProcess | null;
  telemetryInterval: ReturnType<typeof setInterval> | null;
  isPaused: boolean;
  pauseOffset: number;  // accumulated pause ms
  pauseStart: number;
} | null = null;

// ─────────────────────────────────────────────────────────────────────────────
// App bootstrap
// ─────────────────────────────────────────────────────────────────────────────

app.on("ready", () => {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: "#0f0f0f",
    titleBarStyle: "hiddenInset",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      // Allow desktopCapturer usage in renderer
      sandbox: false,
      // Allow loading local file:// resources (needed for production builds)
      webSecurity: false,
    },
  });

  // In development, load from the Vite dev server
  if (process.env.NODE_ENV === "development" || process.env.ELECTRON_DEV) {
    const devUrl = process.env.VITE_DEV_URL || "http://localhost:5173";
    mainWindow.loadURL(devUrl);
    mainWindow.webContents.openDevTools();
  } else {
    // Production: load from the built React app
    // extraResources copies ../dist → resources/app/
    const resourcesAppPath = path.join(process.resourcesPath, "app", "index.html");
    // win-unpacked path (electron-builder --dir)
    const unpackedPath = path.join(path.dirname(process.execPath), "resources", "app", "index.html");
    // Fallback: relative to compiled main.js location
    const relDistPath = path.join(__dirname, "..", "..", "dist", "index.html");

    const candidates = [resourcesAppPath, unpackedPath, relDistPath];
    const found = candidates.find((p) => fs.existsSync(p));

    if (found) {
      mainWindow.loadFile(found);
    } else {
      // Diagnostic error page listing all checked paths
      const checkedPaths = candidates.map((p) => `• ${p}`).join("<br>");
      mainWindow.loadURL(
        `data:text/html,<body style="background:#111;font-family:sans-serif;padding:24px"><h2 style="color:red">Could not find app bundle.</h2><p style="color:#ccc">Checked:<br>${checkedPaths}</p><p style="color:#aaa">Run <code style="background:#333;padding:2px 6px;border-radius:3px">npm run dist</code> from the <b>electron-wrapper</b> folder to build.</p></body>`
      );
    }
  }

  // Open external links in the default browser instead of Electron
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
});

app.on("window-all-closed", () => {
  // On macOS it's convention to keep the app running
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (mainWindow === null) {
    app.emit("ready");
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// IPC: recorder:getSources
// ─────────────────────────────────────────────────────────────────────────────

ipcMain.handle("recorder:getSources", async () => {
  const sources = await desktopCapturer.getSources({
    types: ["screen", "window"],
    thumbnailSize: { width: 320, height: 180 },
  });

  return sources.map((src) => ({
    id: src.id,
    name: src.name,
    type: src.id.startsWith("screen") ? "screen" : "window",
    thumbnailDataUrl: src.thumbnail.toDataURL(),
  }));
});

// ─────────────────────────────────────────────────────────────────────────────
// IPC: recorder:getAllSources — full list with thumbnails for the picker UI
// ─────────────────────────────────────────────────────────────────────────────

ipcMain.handle("recorder:getAllSources", async () => {
  const sources = await desktopCapturer.getSources({
    types: ["screen", "window"],
    thumbnailSize: { width: 320, height: 200 },
    fetchWindowIcons: true,
  });

  return sources.map((src) => ({
    id: src.id,
    name: src.name,
    type: src.id.startsWith("screen") ? "screen" : "window",
    thumbnailDataUrl: src.thumbnail.toDataURL(),
    appIconDataUrl: src.appIcon ? src.appIcon.toDataURL() : null,
  }));
});

// ─────────────────────────────────────────────────────────────────────────────
// IPC: recorder:getMonitors
// ─────────────────────────────────────────────────────────────────────────────

ipcMain.handle("recorder:getMonitors", async () => {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();

  return displays.map((d) => ({
    id: String(d.id),
    label: d.id === primary.id ? "Primary Display" : `Display ${d.id}`,
    bounds: d.bounds,
    scaleFactor: d.scaleFactor,
    isPrimary: d.id === primary.id,
  }));
});

// ─────────────────────────────────────────────────────────────────────────────
// IPC: recorder:start
// ─────────────────────────────────────────────────────────────────────────────

ipcMain.handle("recorder:start", async (_, opts: RecorderStartOptions) => {
  const sessionId = `session-${Date.now()}`;
  const outputDir = app.getPath("videos");
  const outputPath = path.join(outputDir, `${sessionId}.webm`);
  const datasetPath = path.join(outputDir, `${sessionId}-cursor.json`);

  // ── Video capture ──────────────────────────────────────────────────────────
  //
  // Strategy: The renderer uses desktopCapturer via getUserMedia with the
  // sourceId returned by recorder:getSources. The renderer's MediaRecorder
  // produces a WebM blob which is sent to the main process for saving.
  //
  // For a production pipeline you'd switch to FFmpeg gdigrab or a native
  // capture API. For the dev/Electron-wrapped approach, we track telemetry
  // here and let the renderer handle the actual MediaRecorder.

  // ── Cursor telemetry ───────────────────────────────────────────────────────
  //
  // screen.getCursorScreenPoint() polls the OS at the requested interval.
  // This is ~60Hz and DPI-aware on Windows when app.setAppUserModelId is set.
  // For sub-millisecond timestamps, replace with a native WH_MOUSE_LL hook.

  const startTime = Date.now();
  const samples: NativeCursorSample[] = [];

  let telemetryInterval: ReturnType<typeof setInterval> | null = null;

  if (opts.captureTelemetry) {
    const primaryDisplay = screen.getPrimaryDisplay();

    telemetryInterval = setInterval(() => {
      if (recordingSession?.isPaused) return;

      const pt = screen.getCursorScreenPoint();
      const t =
        (Date.now() - startTime - (recordingSession?.pauseOffset ?? 0)) / 1000;

      // Find which display the cursor is on
      const display =
        screen.getDisplayNearestPoint(pt) ?? primaryDisplay;
      const { scaleFactor } = display;
      const bounds = display.bounds;

      // Map cursor to [0-100]% of the display bounds
      const x = Math.max(
        0,
        Math.min(100, ((pt.x - bounds.x) / bounds.width) * 100)
      );
      const y = Math.max(
        0,
        Math.min(100, ((pt.y - bounds.y) / bounds.height) * 100)
      );

      const sample: NativeCursorSample = { t, x, y, dpi: scaleFactor };
      samples.push(sample);

      // Push live batch to the renderer (~16ms cadence)
      mainWindow?.webContents.send("telemetry:batch", [sample]);
    }, 1000 / 120); // 120Hz polling
  }

  recordingSession = {
    sessionId,
    startTime,
    outputPath,
    datasetPath,
    samples,
    ffmpegProcess: null, // managed by renderer MediaRecorder in this mode
    telemetryInterval,
    isPaused: false,
    pauseOffset: 0,
    pauseStart: 0,
  };

  return { sessionId, startedAt: startTime };
});

// ─────────────────────────────────────────────────────────────────────────────
// IPC: recorder:stop
// ─────────────────────────────────────────────────────────────────────────────

ipcMain.handle("recorder:stop", async () => {
  if (!recordingSession) throw new Error("No active recording session");

  const {
    sessionId,
    startTime,
    outputPath,
    datasetPath,
    samples,
    ffmpegProcess,
    telemetryInterval,
  } = recordingSession;

  // Stop telemetry polling
  if (telemetryInterval) clearInterval(telemetryInterval);

  // Terminate FFmpeg if it was spawned
  if (ffmpegProcess && !ffmpegProcess.killed) {
    ffmpegProcess.stdin?.write("q");
    await new Promise<void>((res) => ffmpegProcess.on("close", () => res()));
  }

  const duration = (Date.now() - startTime) / 1000;

  // Build cursor dataset
  const primaryDisplay = screen.getPrimaryDisplay();
  const bounds = primaryDisplay.bounds;

  const dataset = {
    version: 2,
    sessionId,
    duration,
    sampleRate: 120,
    dpi: primaryDisplay.scaleFactor,
    region: {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    },
    samples,
    clicks: samples.filter((s) => s.click),
    scrolls: samples.filter((s) => s.scroll),
    source: { type: "screen", name: "Primary Display" },
  };

  fs.writeFileSync(datasetPath, JSON.stringify(dataset, null, 2), "utf8");

  // outputPath may not exist yet if the renderer hasn't saved the video blob.
  // Return a size of 0 in that case — the renderer will update it.
  let fileSizeBytes = 0;
  if (fs.existsSync(outputPath)) {
    fileSizeBytes = fs.statSync(outputPath).size;
  }

  recordingSession = null;

  return {
    sessionId,
    videoPath: outputPath,
    cursorDatasetPath: datasetPath,
    duration,
    fileSizeBytes,
  } as RecordingArtifacts;
});

// ─────────────────────────────────────────────────────────────────────────────
// IPC: recorder:pause / recorder:resume
// ─────────────────────────────────────────────────────────────────────────────

ipcMain.handle("recorder:pause", async () => {
  if (!recordingSession) return;
  recordingSession.isPaused = true;
  recordingSession.pauseStart = Date.now();
});

ipcMain.handle("recorder:resume", async () => {
  if (!recordingSession || !recordingSession.isPaused) return;
  recordingSession.pauseOffset += Date.now() - recordingSession.pauseStart;
  recordingSession.isPaused = false;
});

// ─────────────────────────────────────────────────────────────────────────────
// IPC: dataset:load
// ─────────────────────────────────────────────────────────────────────────────

ipcMain.handle("dataset:load", async (_, filePath: string) => {
  const json = fs.readFileSync(filePath, "utf8");
  return JSON.parse(json);
});

// ─────────────────────────────────────────────────────────────────────────────
// IPC: recorder:saveBlob — renderer sends WebM ArrayBuffer to be saved
// ─────────────────────────────────────────────────────────────────────────────

ipcMain.handle(
  "recorder:saveBlob",
  async (_, sessionId: string, buffer: ArrayBuffer) => {
    const outputDir = app.getPath("videos");
    const outputPath = path.join(outputDir, `${sessionId}.webm`);
    fs.writeFileSync(outputPath, Buffer.from(buffer));
    const { size } = fs.statSync(outputPath);
    return { videoPath: outputPath, fileSizeBytes: size };
  }
);
