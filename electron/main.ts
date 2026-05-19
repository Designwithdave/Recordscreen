import { app, BrowserWindow, Menu, shell, protocol, ipcMain, screen } from "electron";
import type { Rectangle } from "electron";
import * as path from "path";
import * as fs from "fs";

import { registerRecordingHandlers } from "./ipc/recording";
import { registerCursorHandlers } from "./ipc/cursor";
import { registerExportHandlers } from "./ipc/export";
import { initializeAutoUpdates } from "./autoUpdater";

type AppMode = "studio" | "floating" | "top_docked";

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
      allowServiceWorkers: true,
      corsEnabled: false,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let appProtocolRegistered = false;
let startupDiagnosticsRegistered = false;
let cspRegistered = false;
let ipcHandlersRegistered = false;
let smokeTimeout: ReturnType<typeof setTimeout> | null = null;
let smokeRunCompleted = false;
let lastStudioBounds: Rectangle | null = null;

const isSmokeRun = process.env.ELECTRON_SMOKE_RUN === "1";
const isDev = process.env.NODE_ENV === "development" || !!process.env.ELECTRON_DEV;
const SMOKE_TIMEOUT_MS = 30000;
const FLOATING_WINDOW_SIZE = { width: 320, height: 58 };
const TOP_DOCKED_WINDOW_SIZE = { width: 430, height: 54 };
const STUDIO_WINDOW_SIZE = { width: 1440, height: 900 };
const WINDOW_STATE_FILE = "window-mode.json";

function clearSmokeTimeout(): void {
  if (smokeTimeout) {
    clearTimeout(smokeTimeout);
    smokeTimeout = null;
  }
}

function finishSmokeRun(success: boolean, payload: Record<string, unknown>): void {
  if (!isSmokeRun || smokeRunCompleted) return;
  smokeRunCompleted = true;
  clearSmokeTimeout();

  if (!success) {
    console.error("[Smoke] Failure", payload);
  }

  setTimeout(() => app.exit(success ? 0 : 1), 50);
}

function registerSmokeRunHarness(): void {
  if (!isSmokeRun) return;

  ipcMain.once("smoke:ready", (_event, payload: unknown) => {
    finishSmokeRun(true, {
      reason: "renderer-ready",
      payload:
        payload && typeof payload === "object"
          ? (payload as Record<string, unknown>)
          : { value: payload },
    });
  });

  smokeTimeout = setTimeout(() => {
    finishSmokeRun(false, { reason: "timeout", timeoutMs: SMOKE_TIMEOUT_MS });
  }, SMOKE_TIMEOUT_MS);
}

function getWindowStatePath(): string {
  return path.join(app.getPath("userData"), WINDOW_STATE_FILE);
}

function readLastMode(): AppMode {
  try {
    const raw = fs.readFileSync(getWindowStatePath(), "utf8");
    const parsed = JSON.parse(raw) as { lastMode?: AppMode };
    return parsed.lastMode === "studio" ||
      parsed.lastMode === "floating" ||
      parsed.lastMode === "top_docked"
      ? parsed.lastMode
      : "studio";
  } catch {
    return "studio";
  }
}

function persistLastMode(mode: AppMode): void {
  try {
    fs.writeFileSync(getWindowStatePath(), JSON.stringify({ lastMode: mode }), "utf8");
  } catch {
    // Ignore persistence errors.
  }
}

function getPreloadPath(): string {
  const cjsPath = path.join(__dirname, "preload.cjs");
  const jsPath = path.join(__dirname, "preload.js");
  return fs.existsSync(cjsPath) ? cjsPath : jsPath;
}

function registerAppProtocol(): void {
  if (appProtocolRegistered) return;
  appProtocolRegistered = true;

  const distPath = path.join(__dirname, "../dist");
  const mimeTypes: Record<string, string> = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".mjs": "application/javascript",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".wasm": "application/wasm",
    ".json": "application/json",
    ".txt": "text/plain",
  };

  protocol.handle("app", (request) => {
    const url = new URL(request.url);
    const relPath = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\//, "");
    const filePath = path.join(distPath, relPath);

    try {
      const data = fs.readFileSync(filePath);
      const ext = path.extname(filePath).toLowerCase();
      return new Response(data, {
        headers: {
          "Content-Type": mimeTypes[ext] ?? "application/octet-stream",
          "Cross-Origin-Opener-Policy": "same-origin",
          "Cross-Origin-Embedder-Policy": "require-corp",
        },
      });
    } catch {
      const ext = path.extname(relPath).toLowerCase();
      if (!ext) {
        try {
          const indexData = fs.readFileSync(path.join(distPath, "index.html"));
          return new Response(indexData, {
            headers: {
              "Content-Type": "text/html",
              "Cross-Origin-Opener-Policy": "same-origin",
              "Cross-Origin-Embedder-Policy": "require-corp",
            },
          });
        } catch {
          return new Response("Not found", { status: 404 });
        }
      }
      return new Response("Not found", { status: 404 });
    }
  });
}

function registerRendererStartupDiagnostics(): void {
  if (startupDiagnosticsRegistered) return;
  startupDiagnosticsRegistered = true;

  const startupLogPath = path.join(app.getPath("userData"), "renderer-startup-errors.log");
  ipcMain.on("renderer:startup-error", (_event, payload: unknown) => {
    try {
      fs.appendFileSync(
        startupLogPath,
        `[${new Date().toISOString()}] ${JSON.stringify(payload)}\n`,
        "utf8"
      );
    } catch {
      // Ignore diagnostics write failures.
    }

    if (isSmokeRun) {
      finishSmokeRun(false, {
        reason: "renderer-startup-error",
        payload:
          payload && typeof payload === "object"
            ? (payload as Record<string, unknown>)
            : { value: payload },
      });
    }
  });
}

function applyCspHeaders(win: BrowserWindow): void {
  if (cspRegistered) return;
  cspRegistered = true;

  win.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Cross-Origin-Opener-Policy": ["same-origin"],
        "Cross-Origin-Embedder-Policy": ["require-corp"],
        "Content-Security-Policy": [
          isDev
            ? "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: ws: wss:;"
            : "default-src 'self' app:; " +
              "script-src 'self' app:; " +
              "style-src 'self' 'unsafe-inline'; " +
              "img-src 'self' app: data: blob:; " +
              "media-src 'self' app: blob:; " +
              "connect-src 'self' app: blob: ws: wss:;",
        ],
      },
    });
  });
}

function attachWindowEvents(win: BrowserWindow): void {
  win.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || !isSmokeRun) return;
    finishSmokeRun(false, { reason: "did-fail-load", errorCode, errorDescription, validatedURL });
  });

  win.webContents.on("render-process-gone", (_event, details) => {
    if (!isSmokeRun) return;
    finishSmokeRun(false, {
      reason: "render-process-gone",
      details: JSON.parse(JSON.stringify(details)),
    });
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
}

function loadRenderer(win: BrowserWindow): void {
  if (isDev) {
    const devUrl = process.env.VITE_DEV_URL ?? "http://localhost:5173";
    void win.loadURL(devUrl);
    if (!isSmokeRun && win === mainWindow) {
      win.webContents.openDevTools();
    }
    return;
  }

  const distIndexPath = path.join(__dirname, "../dist/index.html");
  if (!fs.existsSync(distIndexPath)) {
    if (isSmokeRun) {
      finishSmokeRun(false, { reason: "missing-production-entry", path: distIndexPath });
      return;
    }
    void win.loadURL(
      "data:text/html," +
        encodeURIComponent(
          "<!doctype html><html><body style='font-family: sans-serif; padding: 20px;'>" +
            "<h2>ScreenRec failed to load production assets.</h2>" +
            "<p>Missing dist/index.html in packaged app.</p>" +
            "</body></html>"
        )
    );
    return;
  }

  void win.loadURL("app://./");
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: STUDIO_WINDOW_SIZE.width,
    height: STUDIO_WINDOW_SIZE.height,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: "#00000000",
    title: "ScreenRec",
    frame: false,
    transparent: true,
    hasShadow: false,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  applyCspHeaders(win);
  attachWindowEvents(win);
  win.setMenuBarVisibility(false);
  loadRenderer(win);
  return win;
}

function positionFloatingWindow(win: BrowserWindow): void {
  const workArea = screen.getPrimaryDisplay().workArea;
  const x = Math.round(workArea.x + (workArea.width - FLOATING_WINDOW_SIZE.width) / 2);
  const y = Math.round(workArea.y + workArea.height - FLOATING_WINDOW_SIZE.height - 24);
  win.setPosition(x, y);
}

function positionTopDockedWindow(win: BrowserWindow): void {
  const workArea = screen.getPrimaryDisplay().workArea;
  const x = Math.round(workArea.x + (workArea.width - TOP_DOCKED_WINDOW_SIZE.width) / 2);
  const y = Math.round(workArea.y + 8);
  win.setPosition(x, y);
}

function applyWindowMode(win: BrowserWindow, mode: AppMode): void {
  persistLastMode(mode);

  if (mode === "floating" || mode === "top_docked") {
    if (!win.isMinimized() && !win.isMaximized() && !win.isFullScreen()) {
      const bounds = win.getBounds();
      const isOverlaySize =
        bounds.width <= TOP_DOCKED_WINDOW_SIZE.width + 20 &&
        bounds.height <= FLOATING_WINDOW_SIZE.height + 40;
      if (!isOverlaySize) {
        lastStudioBounds = bounds;
      }
    }
    const targetSize = mode === "top_docked" ? TOP_DOCKED_WINDOW_SIZE : FLOATING_WINDOW_SIZE;
    win.setAlwaysOnTop(true, "floating");
    win.setSkipTaskbar(true);
    win.setResizable(false);
    win.setMaximizable(false);
    win.setMinimizable(true);
    win.setMinimumSize(targetSize.width, targetSize.height);
    win.setMaximumSize(targetSize.width, targetSize.height);
    win.setSize(targetSize.width, targetSize.height, true);
    win.setBackgroundColor("#00000000");
    win.setHasShadow(false);
    if (mode === "top_docked") {
      positionTopDockedWindow(win);
    } else {
      positionFloatingWindow(win);
    }
    return;
  }

  const workArea = screen.getPrimaryDisplay().workArea;
  const targetWidth = Math.min(STUDIO_WINDOW_SIZE.width, workArea.width);
  const targetHeight = Math.min(STUDIO_WINDOW_SIZE.height, workArea.height);
  const targetBounds = lastStudioBounds ?? {
    width: targetWidth,
    height: targetHeight,
    x: Math.round(workArea.x + (workArea.width - targetWidth) / 2),
    y: Math.round(workArea.y + (workArea.height - targetHeight) / 2),
  };

  win.setAlwaysOnTop(false);
  win.setSkipTaskbar(false);
  win.setResizable(true);
  win.setMaximizable(true);
  win.setMinimumSize(1024, 700);
  win.setMaximumSize(10000, 10000);
  win.setBackgroundColor("#0f0f0f");
  win.setHasShadow(true);
  if (win.isMinimized()) {
    win.restore();
  }
  if (win.isFullScreen()) {
    win.setFullScreen(false);
  }
  if (win.isMaximized()) {
    win.unmaximize();
  }
  win.setBounds(targetBounds, true);
}

function showStudioMode(): void {
  if (!mainWindow) return;
  applyWindowMode(mainWindow, "studio");
  mainWindow.show();
  mainWindow.focus();
}

function showFloatingMode(): void {
  if (!mainWindow) return;
  applyWindowMode(mainWindow, "floating");
  mainWindow.show();
  mainWindow.focus();
}

function showTopDockedMode(): void {
  if (!mainWindow) return;
  applyWindowMode(mainWindow, "top_docked");
  mainWindow.show();
  mainWindow.focus();
}

function createWindows(): void {
  mainWindow = createMainWindow();

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  const initialMode = readLastMode();
  if (initialMode === "studio") {
    showStudioMode();
  } else if (initialMode === "top_docked") {
    showTopDockedMode();
  } else {
    showFloatingMode();
  }

  registerRecordingHandlers(mainWindow);
  registerCursorHandlers();
  registerExportHandlers();
}

function registerModeIpcHandlers(): void {
  if (ipcHandlersRegistered) return;
  ipcHandlersRegistered = true;

  ipcMain.on("open-studio", () => {
    showStudioMode();
  });

  ipcMain.on("minimize-to-floating", () => {
    showFloatingMode();
  });

  ipcMain.on("dock-to-top", () => {
    showTopDockedMode();
  });

  ipcMain.on("floating:minimize-window", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });

  ipcMain.on("floating:close-window", () => {
    app.quit();
  });
}

app.on("ready", () => {
  Menu.setApplicationMenu(null);
  if (!isDev) {
    registerAppProtocol();
  }
  registerRendererStartupDiagnostics();
  registerSmokeRunHarness();
  registerModeIpcHandlers();
  createWindows();

  if (!isSmokeRun) {
    initializeAutoUpdates(() => mainWindow);
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (!mainWindow) {
    createWindows();
  }
});
