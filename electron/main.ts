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

import { app, BrowserWindow, shell, session } from "electron";
import * as path from "path";
import * as fs from "fs";

import { registerRecordingHandlers } from "./ipc/recording";
import { registerCursorHandlers } from "./ipc/cursor";
import { registerExportHandlers } from "./ipc/export";

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: "#0f0f0f",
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
          "Content-Security-Policy": [
            isDev
              ? "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: ws: wss:;"
              : "default-src 'self'; " +
                "script-src 'self'; " +
                "style-src 'self' 'unsafe-inline'; " +
                "img-src 'self' data: blob:; " +
                "media-src 'self' blob:; " +
                "connect-src 'self' ws: wss:;",
          ],
        },
      });
    }
  );

  // Development: load from Vite dev server
  if (process.env.NODE_ENV === "development" || process.env.ELECTRON_DEV) {
    const devUrl = process.env.VITE_DEV_URL ?? "http://localhost:5173";
    mainWindow.loadURL(devUrl);
    mainWindow.webContents.openDevTools();
  } else {
    // Production: load built React app from extraResources
    const indexPath = path.join(process.resourcesPath, "app", "index.html");
    if (fs.existsSync(indexPath)) {
      mainWindow.loadFile(indexPath);
    } else {
      mainWindow.loadFile(path.join(__dirname, "../../dist/index.html"));
    }
  }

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

app.on("ready", createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (mainWindow === null) createWindow();
});
