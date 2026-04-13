/**
 * Electron Main Process — Screen Recorder
 *
 * Entry point for the Electron main process. Bootstraps the BrowserWindow
 * and delegates IPC handling to focused modules:
 *
 *   electron/ipc/recording.ts  — recorder:* + dataset:* channels
 *   electron/ipc/cursor.ts     — cursor:* utility channels
 *
 * The React renderer communicates via window.electronBridge (injected by
 * preload.ts). See renderer/lib/ipc.ts for the renderer-side wrapper.
 */

import { app, BrowserWindow, shell, protocol, ipcMain } from "electron";
import * as path from "path";
import * as fs from "fs";

import { registerRecordingHandlers } from "./ipc/recording";
import { registerCursorHandlers } from "./ipc/cursor";
import { registerExportHandlers } from "./ipc/export";
import { initializeAutoUpdates } from "./autoUpdater";

// Register app:// as a privileged scheme BEFORE app is ready.
// This is required for fetch(), Workers, and SharedArrayBuffer to work
// on a custom protocol (Electron rejects these on unknown schemes by default).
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

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

let mainWindow: BrowserWindow | null = null;
let appProtocolRegistered = false;
let startupDiagnosticsRegistered = false;
let smokeTimeout: ReturnType<typeof setTimeout> | null = null;
let smokeRunCompleted = false;

const isSmokeRun = process.env.ELECTRON_SMOKE_RUN === "1";
const SMOKE_TIMEOUT_MS = 30000;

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

  if (success) {
    console.log("[Smoke] Renderer ready", payload);
  } else {
    console.error("[Smoke] Failure", payload);
  }

  setTimeout(() => {
    app.exit(success ? 0 : 1);
  }, 50);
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
    finishSmokeRun(false, {
      reason: "timeout",
      timeoutMs: SMOKE_TIMEOUT_MS,
    });
  }, SMOKE_TIMEOUT_MS);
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
    // Strip leading slash; default to index.html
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
    const line = `[${new Date().toISOString()}] ${JSON.stringify(payload)}\n`;
    try {
      fs.appendFileSync(startupLogPath, line, "utf8");
    } catch (error) {
      console.error("[Main] Failed to persist renderer startup diagnostic:", error);
    }
    console.error("[RendererStartupError]", payload);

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

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: "#0f0f0f",
    title: "ScreenRec",
    titleBarStyle: "hiddenInset",
    webPreferences: {
      // In development the esbuild script emits preload.cjs (to avoid Node ESM
      // conflicts). In production (packaged) it is preload.js.  We try the .cjs
      // variant first so both environments work without a separate build flag.
      preload: (() => {
        const cjsPath = path.join(__dirname, "preload.cjs");
        const jsPath  = path.join(__dirname, "preload.js");
        return fs.existsSync(cjsPath) ? cjsPath : jsPath;
      })(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false, // required for desktopCapturer in renderer
    },
  });

  // Set Content Security Policy
  // In development Vite injects inline scripts and uses eval for HMR, so we
  // must allow both.  In production we can tighten this.
  const isDev = process.env.NODE_ENV === "development" || !!process.env.ELECTRON_DEV;
  mainWindow.webContents.session.webRequest.onHeadersReceived(
    (details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          // Required for SharedArrayBuffer (used by @ffmpeg/ffmpeg wasm).
          // Must be present on every response — dev AND production.
          // Without these, Chromium disables SharedArrayBuffer and ffmpeg crashes
          // before React mounts, leaving #root permanently empty.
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
                // ↑ blob: added — required for ffmpeg wasm worker blob URL
          ],
        },
      });
    }
  );

  // Development: load from Vite dev server
  if (process.env.NODE_ENV === "development" || process.env.ELECTRON_DEV) {
    const devUrl = process.env.VITE_DEV_URL ?? "http://localhost:5173";
    mainWindow.loadURL(devUrl);
    if (!isSmokeRun) {
      mainWindow.webContents.openDevTools();
    }
  } else {
    const distIndexPath = path.join(__dirname, "../dist/index.html");
    if (!fs.existsSync(distIndexPath)) {
      console.error("[Main] Missing production entry file:", distIndexPath);
      if (isSmokeRun) {
        finishSmokeRun(false, {
          reason: "missing-production-entry",
          path: distIndexPath,
        });
      } else {
        mainWindow.loadURL(
          "data:text/html," +
            encodeURIComponent(
              "<!doctype html><html><body style='font-family: sans-serif; padding: 20px;'>" +
                "<h2>ScreenRec failed to load production assets.</h2>" +
                "<p>Missing dist/index.html in packaged app.</p>" +
                "</body></html>"
            )
        );
      }
      return;
    }
    mainWindow.loadURL("app://./");
  }

  mainWindow.webContents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame) return;
      console.error("[Main] did-fail-load", {
        errorCode,
        errorDescription,
        validatedURL,
      });

      if (isSmokeRun) {
        finishSmokeRun(false, {
          reason: "did-fail-load",
          errorCode,
          errorDescription,
          validatedURL,
        });
      }
    }
  );

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.error("[Main] render-process-gone", details);

    if (isSmokeRun) {
      finishSmokeRun(false, {
        reason: "render-process-gone",
        details: JSON.parse(JSON.stringify(details)),
      });
    }
  });

  // Open external links in the system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  // Register IPC handlers — pass mainWindow for telemetry streaming
  registerRecordingHandlers(mainWindow);
  registerCursorHandlers();
  registerExportHandlers();
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

app.on("ready", () => {
  if (!(process.env.NODE_ENV === "development" || process.env.ELECTRON_DEV)) {
    registerAppProtocol();
  }
  registerRendererStartupDiagnostics();
  registerSmokeRunHarness();
  createWindow();
  if (!isSmokeRun) {
    initializeAutoUpdates(() => mainWindow);
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (mainWindow === null) createWindow();
});
