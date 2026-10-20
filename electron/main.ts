import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  shell,
  protocol,
  ipcMain,
  screen,
} from "electron";
import type { Rectangle } from "electron";
import * as path from "path";
import * as fs from "fs";

import { registerRecordingHandlers } from "./ipc/recording";
import { registerCursorHandlers } from "./ipc/cursor";
import { registerRecoveryHandlers } from "./ipc/recovery";
import { registerExportHandlers } from "./ipc/export";
import { registerGoogleDriveHandlers } from "./ipc/googleDrive";
import {
  registerDisplayMediaHandler,
  registerDisplayMediaHandlers,
} from "./ipc/displayMedia";
import { stopCursorSuppression } from "./services/windowsCursorSuppress";
import { registerPresenterIpc } from "./ipc/presenter";
import { initializeAutoUpdates } from "./autoUpdater";
import { recoverFromCrashStartup, hasBackup, restoreCursorSchemeSync } from "./services/cursor-theme";
import { createLogger, getLogFilePath } from "./services/logger";
import { configureGlobalInput, initializeGlobalInput, stopGlobalInput } from "./services/globalInput";

const log = createLogger("main");

type AppMode = "studio" | "floating" | "top_docked";
type FloatingLayoutMode = "floating" | "top_docked";
type FloatingRecorderState = {
  layoutMode: FloatingLayoutMode;
  status: "idle" | "ready" | "recording" | "paused" | "stopped";
  timer: string;
  elapsedSeconds: number;
  fileSizeBytes: number;
  isRecording: boolean;
  isPaused: boolean;
  hasSource: boolean;
  isMicEnabled: boolean;
  isCameraEnabled: boolean;
  liveSampleCount: number;
};
type FloatingRecordingCompletedPayload = {
  videoBuffer: ArrayBuffer;
  mimeType: string;
  fileName: string;
  durationSeconds: number;
  fileSizeBytes: number;
  sourceLabel?: string | null;
  audioLabel?: string | null;
  resolutionLabel?: string | null;
  sessionId?: string | null;
  videoPath?: string | null;
  cursorDatasetPath?: string | null;
  completedAt: number;
};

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

// ── DPI awareness for Windows ───────────────────────────────────────────
// Must be configured before app.whenReady() for correct coordinate mapping
// on scaled displays (125%, 150%, 200%). Without this, screen coordinates
// reported by Electron are virtualized and won't match the actual physical
// capture region, causing progressive zoom/drift artifacts.
if (process.platform === "win32") {
  app.setAppUserModelId("com.elvis.screenrecorder");
}

let mainWindow: BrowserWindow | null = null;
let floatingWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let appProtocolRegistered = false;
let startupDiagnosticsRegistered = false;
let cspRegistered = false;
let ipcHandlersRegistered = false;
let smokeTimeout: ReturnType<typeof setTimeout> | null = null;
let smokeRunCompleted = false;
let lastStudioBounds: Rectangle | null = null;
let currentFloatingLayout: FloatingLayoutMode = "floating";
let latestFloatingRecorderState: FloatingRecorderState | null = null;
let latestCompletedFloatingRecording: FloatingRecordingCompletedPayload | null = null;
let pendingProjectOpenPath: string | null = null;
let mainWindowCrashed = false;

const isSmokeRun = process.env.ELECTRON_SMOKE_RUN === "1";
const isDev = process.env.NODE_ENV === "development" || !!process.env.ELECTRON_DEV;

/*
 * A smoke run must not be blocked by an already-running copy of the app.
 *
 * The single-instance lock is per-userData, and a smoke run shares the real
 * app's userData (the harness reads its result file from there). So if the
 * developer had the app open — which is the normal state while iterating on it —
 * `requestSingleInstanceLock()` returned false and the next block called
 * `app.quit()` immediately. The renderer never started, the cursor self-check
 * never ran, no result file was written, and the harness reported "the check did
 * not run". Not a crash, not a failure: the check silently asserted nothing about
 * cursor artwork, and only visible as a confusing message afterwards.
 *
 * Skipping the request for smoke runs makes the check independent of whether the
 * app happens to be running. It is also safe to skip: a smoke instance is
 * throwaway, opens no project, and exits on its own once the check reports, so
 * there is no second instance to hand off to and nothing to protect.
 */
const gotSingleInstanceLock = isSmokeRun ? true : app.requestSingleInstanceLock();
const initialProjectOpenPath = getRecFilePathFromArgv(process.argv);
const SMOKE_TIMEOUT_MS = 120000;
/*
 * The cursor self-check rasterises every pack, probes the worker scope, and
 * renders a frame through a real export worker, so 30s was not enough and a
 * healthy run was reported as a timeout.
 */
const FLOATING_WINDOW_SIZE = { width: 580, height: 90 };
const FLOATING_SOURCE_PICKER_WINDOW_SIZE = { width: 680, height: 560 };
const TOP_DOCKED_WINDOW_SIZE = { width: 500, height: 62 };
const STUDIO_WINDOW_SIZE = { width: 1440, height: 900 };
const WINDOW_STATE_FILE = "window-mode.json";

function getRecFilePathFromArgv(argv: string[]): string | null {
  return (
    argv.find((arg) => {
      try {
        return path.extname(arg).toLowerCase() === ".rec" && fs.existsSync(arg);
      } catch {
        return false;
      }
    }) ?? null
  );
}

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const filePath = getRecFilePathFromArgv(argv);
    if (filePath) {
      openProjectFileInStudio(filePath);
      return;
    }

    restoreMainWindow();
  });

  app.on("open-file", (event, filePath) => {
    event.preventDefault();
    if (path.extname(filePath).toLowerCase() === ".rec") {
      if (app.isReady()) {
        openProjectFileInStudio(filePath);
      } else {
        pendingProjectOpenPath = filePath;
      }
    }
  });
}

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
    /*
     * The renderer runs a cursor self-check during a smoke run and reports the
     * result in `cursorSelfCheck`. This handler used to pass unconditionally,
     * which meant the smoke test asserted nothing at all: a cursor pack whose
     * artwork fails to rasterise passes CI forever, because the symptom is a
     * silently missing cursor rather than a crash.
     */
    const record =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>)
        : { value: payload };

    const check = record.cursorSelfCheck as
      | {
          ok?: boolean;
          packs?: { attempted?: number; failures?: unknown[]; packsRegistered?: number; sampleSizes?: unknown[] };
          builtin?: { attempted?: number; failures?: unknown[] };
          runtime?: unknown;
        }
      | undefined;

    // Always summarise, including on success. A smoke run that passes because
    // the check silently did not run is worse than no check at all — it reads
    // as coverage that is not there.
    if (isSmokeRun) {
      const summary = {
        packsRegistered: check?.packs?.packsRegistered ?? 0,
        packsAttempted: check?.packs?.attempted ?? 0,
        packFailures: check?.packs?.failures ?? [],
        builtinAttempted: check?.builtin?.attempted ?? 0,
        builtinFailures: check?.builtin?.failures ?? [],
        sampleSizes: check?.packs?.sampleSizes ?? [],
        runtime: check?.runtime ?? null,
      };

      /*
       * Written to a file, not just logged.
       *
       * A packaged Windows app is a GUI-subsystem binary: `console.log` goes
       * nowhere unless a console happens to be attached, and `app.exit()` fires
       * 50ms after this handler returns — so the line was being dropped before
       * it flushed. A smoke test whose evidence is discarded at exit is not a
       * smoke test.
       */
      try {
        fs.writeFileSync(
          path.join(app.getPath("userData"), "smoke-cursor-check.json"),
          JSON.stringify(summary, null, 2),
          "utf8"
        );
      } catch (err) {
        console.error("[Smoke] could not write cursor self-check result", err);
      }
      console.log("[Smoke] cursor self-check", JSON.stringify(summary));
    }

    if (!check) {
      // The renderer was supposed to run this. Without it there is no coverage,
      // and reporting success would hide that.
      finishSmokeRun(false, {
        reason: "cursor-self-check-missing",
        payload: record,
      });
      return;
    }

    finishSmokeRun(check.ok !== false, {
      reason: check.ok === false ? "cursor-self-check-failed" : "renderer-ready",
      payload: record,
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

/**
 * App icon for BrowserWindow/Tray, or `undefined` when no icon file is present.
 *
 * Returns `undefined` rather than `null` because `BrowserWindow.icon` accepts
 * `string | NativeImage | undefined` — passing an explicit `null` is not in the
 * option's type and is not a documented "no icon" value.
 */
function getAppIcon(): InstanceType<typeof nativeImage> | undefined {
  const iconPath = getTrayIconPath();
  if (!iconPath) return undefined;
  return nativeImage.createFromPath(iconPath);
}

function getTrayIconPath(): string | null {
  const candidatePaths = [
    path.join(process.resourcesPath, "icon.ico"),
    path.join(process.resourcesPath, "icon.png"),
    path.join(__dirname, "../dist/images/icon.ico"),
    path.join(__dirname, "../dist/images/icon.png"),
    path.join(process.cwd(), "public/images/icon.ico"),
    path.join(process.cwd(), "public/images/icon.png"),
  ];

  for (const candidatePath of candidatePaths) {
    if (fs.existsSync(candidatePath)) {
      return candidatePath;
    }
  }

  return null;
}

function logLifecycle(event: string, details?: Record<string, unknown>): void {
  const timestamp = new Date().toISOString();
  const detailsStr = details ? ` ${JSON.stringify(details)}` : "";
  console.log(`[Lifecycle] ${event}${detailsStr}`);

  if (!isDev) return;
  try {
    const logPath = path.join(app.getPath("userData"), "window-lifecycle.log");
    fs.appendFileSync(logPath, `[${timestamp}] ${event}${detailsStr}\n`, "utf8");
  } catch {
    // ignore log write failures
  }
}

function validateWindowPosition(win: BrowserWindow): void {
  try {
    const bounds = win.getBounds();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;

    const displays = screen.getAllDisplays();
    const isVisible = displays.some((display) => {
      const wa = display.workArea;
      const overlapX = bounds.x + bounds.width >= wa.x && bounds.x <= wa.x + wa.width;
      const overlapY = bounds.y + bounds.height >= wa.y && bounds.y <= wa.y + wa.height;
      return overlapX && overlapY;
    });

    if (!isVisible) {
      logLifecycle("Window off-screen — repositioning to primary display", {
        oldX: bounds.x, oldY: bounds.y, oldW: bounds.width, oldH: bounds.height,
      });
      const primaryBounds = screen.getPrimaryDisplay().workArea;
      const newX = Math.round(primaryBounds.x + (primaryBounds.width - bounds.width) / 2);
      const newY = Math.round(primaryBounds.y + (primaryBounds.height - bounds.height) / 2);
      win.setPosition(newX, newY);
    }
  } catch {
    // ignore validation errors
  }
}

function snapshotWindowState(win: BrowserWindow | null): Record<string, unknown> {
  if (!win) return { exists: false };
  try {
    return {
      exists: true,
      destroyed: win.isDestroyed(),
      destroyedNatively: win.isDestroyed(),
      visible: win.isVisible(),
      minimized: win.isMinimized(),
      maximized: win.isMaximized(),
      focused: win.isFocused(),
      bounds: win.getBounds(),
      title: win.getTitle(),
    };
  } catch {
    return { exists: true, error: "getBounds (or similar) threw" };
  }
}

function restoreMainWindow(): void {
  const preState = snapshotWindowState(mainWindow);
  logLifecycle("restoreMainWindow called", { state: preState });

  if (!mainWindow || mainWindow.isDestroyed()) {
    logLifecycle("Window destroyed — creating new window");
    mainWindow = createMainWindow();
    mainWindow.on("closed", () => {
      mainWindow = null;
    });
    registerRecordingHandlers(mainWindow);
    registerCursorHandlers();
    registerRecoveryHandlers();
    registerExportHandlers();
    registerGoogleDriveHandlers(mainWindow);
    registerPresenterIpc(mainWindow);
    mainWindowCrashed = false;
    persistLastMode("studio");
    mainWindow.setSkipTaskbar(false);
    mainWindow.show();
    mainWindow.focus();
    logLifecycle("Window created + shown + focused", { state: snapshotWindowState(mainWindow) });
    return;
  }

  if (mainWindowCrashed) {
    logLifecycle("Window crashed — reloading renderer");
    mainWindowCrashed = false;
    mainWindow.webContents.reload();
  }

  // Always restore and show, regardless of current state.
  // Direct calls are safe even when the window is already visible.
  try {
    if (mainWindow.isMinimized()) {
      logLifecycle("Window minimized — restoring");
      mainWindow.restore();
    }
  } catch { /* ignore */ }

  if (!mainWindow.isVisible()) {
    logLifecycle("Window hidden — showing");
    mainWindow.show();
  }

  validateWindowPosition(mainWindow);

  // Force-ensure the window is shown, present in taskbar, and focused.
  // setSkipTaskbar(false) + show() + focus() is the most reliable sequence
  // for recovering from hidden/minimized states on Windows.
  try {
    mainWindow.setSkipTaskbar(false);
  } catch { /* ignore */ }

  try {
    mainWindow.show();
  } catch { /* ignore */ }

  try {
    mainWindow.focus();
  } catch { /* ignore */ }

  const postState = snapshotWindowState(mainWindow);
  logLifecycle("Window restore complete", { state: postState });

  // Secondary recovery: if the window is still invisible after the first
  // attempt (can happen after prolonged hide() on Windows), force a more
  // aggressive recovery sequence.
  if (
    mainWindow.isMinimized() ||
    (!mainWindow.isVisible() && process.platform === "win32")
  ) {
    logLifecycle("Window still invisible post-restore — forcing recovery");
    try {
      mainWindow.restore();
      mainWindow.showInactive();
      mainWindow.show();
      mainWindow.focus();
      // Additional nudge for stubborn Windows windows
      if (process.platform === "win32" && mainWindow.isMinimized()) {
        mainWindow.setAlwaysOnTop(true);
        mainWindow.show();
        mainWindow.focus();
        setTimeout(() => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.setAlwaysOnTop(false);
          }
        }, 100);
      }
    } catch { /* ignore */ }
    const recoveryState = snapshotWindowState(mainWindow);
    logLifecycle("Window recovery attempt result", { state: recoveryState });
  }
}

function createTrayIcon(): void {
  if (tray || process.platform === "darwin") return;

  const iconPath = getTrayIconPath();
  if (!iconPath) return;

  const trayIcon = nativeImage.createFromPath(iconPath);
  tray = new Tray(trayIcon);
  tray.setToolTip("Screen Recorder");
  tray.on("click", () => {
    showFloatingMode(currentFloatingLayout);
  });
  tray.on("right-click", () => {
    const menu = Menu.buildFromTemplate([
      {
        label: "Show Floating Bar",
        click: () => showFloatingMode(currentFloatingLayout),
      },
      {
        label: "Open Main Window",
        click: () => showStudioMode(),
      },
      { type: "separator" },
      {
        label: "Quit App",
        click: () => {
          app.quit();
        },
      },
    ]);
    tray?.popUpContextMenu(menu);
  });
}

function destroyTray(): void {
  tray?.destroy();
  tray = null;
}

function restoreFloatingWindowIfNeeded(): void {
  if (!floatingWindow || floatingWindow.isDestroyed()) return;

  const bounds = floatingWindow.getBounds();
  if (bounds.width <= 0 || bounds.height <= 0) return;

  const displays = screen.getAllDisplays();
  const isOnAnyDisplay = displays.some((display) => {
    const workArea = display.workArea;
    const withinX = bounds.x + bounds.width >= workArea.x && bounds.x <= workArea.x + workArea.width;
    const withinY = bounds.y + bounds.height >= workArea.y && bounds.y <= workArea.y + workArea.height;
    return withinX && withinY;
  });

  if (isOnAnyDisplay) return;

  positionFloatingWindow(floatingWindow);
}

function keepFloatingWindowTopMost(): void {
  if (!floatingWindow || floatingWindow.isDestroyed()) return;

  floatingWindow.setAlwaysOnTop(true, "screen-saver");
  floatingWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  floatingWindow.setFullScreenable(false);
  floatingWindow.setFocusable(true);
  floatingWindow.setSkipTaskbar(true);
}

function bringFloatingWindowForward(): void {
  if (!floatingWindow || floatingWindow.isDestroyed()) return;

  keepFloatingWindowTopMost();
  restoreFloatingWindowIfNeeded();
  floatingWindow.show();
  floatingWindow.focus();
}

function hideFloatingWindow(): void {
  if (!floatingWindow || floatingWindow.isDestroyed()) return;

  floatingWindow.hide();
}

function sendCompletedFloatingRecording(payload: FloatingRecordingCompletedPayload): void {
  latestCompletedFloatingRecording = payload;
  showStudioMode({ hideFloating: false });

  if (!mainWindow || mainWindow.isDestroyed()) return;
  const send = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("recording:completed-from-floating", payload);
  };

  if (mainWindow.webContents.isLoading()) {
    mainWindow.webContents.once("did-finish-load", send);
  } else {
    setTimeout(send, 0);
  }
}

function openProjectFileInStudio(filePath: string): void {
  pendingProjectOpenPath = filePath;
  showStudioMode();

  const send = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("project:open-file", filePath);
  };

  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.webContents.isLoading()) {
    mainWindow.webContents.once("did-finish-load", send);
  } else {
    setTimeout(send, 0);
  }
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
    logLifecycle("did-fail-load", { errorCode, errorDescription, isMainFrame });
    if (!isMainFrame || !isSmokeRun) return;
    finishSmokeRun(false, { reason: "did-fail-load", errorCode, errorDescription, validatedURL });
  });

  win.webContents.on("render-process-gone", (_event, details) => {
    logLifecycle("render-process-gone", { reason: details.reason, exitCode: details.exitCode });
    if (win === mainWindow) {
      mainWindowCrashed = true;
      logLifecycle("Render process gone — reloading main window");
      win.webContents.reload();
    }
    if (isSmokeRun) {
      finishSmokeRun(false, {
        reason: "render-process-gone",
        details: JSON.parse(JSON.stringify(details)),
      });
    }
  });

  let unresponsiveTimer: ReturnType<typeof setTimeout> | null = null;
  win.on("unresponsive", () => {
    logLifecycle("Window unresponsive");
    if (unresponsiveTimer) return;
    unresponsiveTimer = setTimeout(() => {
      unresponsiveTimer = null;
      if (!win.isDestroyed()) {
        logLifecycle("Window unresponsive for 5s — reloading");
        win.webContents.reload();
      }
    }, 5000);
    win.once("responsive", () => {
      if (unresponsiveTimer) {
        clearTimeout(unresponsiveTimer);
        unresponsiveTimer = null;
      }
    });
  });

  win.on("minimize", () => {
    logLifecycle("Window minimized");
  });

  win.on("restore", () => {
    logLifecycle("Window restored");
    try {
      win.webContents.invalidate();
    } catch { /* invalidate may not be available in all versions */ }
    const bounds = win.getBounds();
    win.setBounds({ width: bounds.width + 1, height: bounds.height + 1 });
    setTimeout(() => {
      if (!win.isDestroyed()) win.setBounds(bounds);
    }, 0);
  });

  win.on("show", () => {
    logLifecycle("Window shown");
  });

  win.on("hide", () => {
    logLifecycle("Window hidden");
  });

  win.on("focus", () => {
    logLifecycle("Window focused");
  });

  win.on("blur", () => {
    logLifecycle("Window blurred");
  });

  win.on("move", () => {
    if (win === mainWindow) {
      try {
        lastStudioBounds = win.getBounds();
      } catch { /* ignore */ }
    }
  });

  win.on("closed", () => {
    logLifecycle("Window closed");
  });

  win.on("maximize", () => {
    logLifecycle("Window maximized");
  });

  win.on("unmaximize", () => {
    logLifecycle("Window unmaximized");
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
}

function loadRenderer(win: BrowserWindow): void {
  win.webContents.on("console-message", (event) => {
    console.log(`[RENDERER ${event.level}] ${event.message}`);
  });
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
    icon: getAppIcon(),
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
      backgroundThrottling: false,
      additionalArguments: ["--window-mode=studio"],
    },
  });

  // Keep the studio window screenshotable. Content protection here makes
  // Windows Snipping Tool and other screenshot APIs report that this app
  // cannot be captured. The floating recorder HUD remains protected below,
  // which prevents it from recursively appearing in screen recordings.

  logLifecycle("Window created (main)");

  win.on("close", (event: Electron.Event) => {
    if (isQuitting) return;
    event.preventDefault();
    if (!win || win.isDestroyed()) return;
    if (process.platform === "darwin") {
      win.hide();
    } else {
      logLifecycle("Close→minimize (Win32) — hiding to tray");
      win.minimize();
      createTrayIcon();
    }
  });

  win.on("session-end", () => {
    isQuitting = true;
    if (win && !win.isDestroyed()) {
      win.removeAllListeners("close");
      win.close();
    }
  });

  applyCspHeaders(win);
  attachWindowEvents(win);
  win.setMenuBarVisibility(false);
  loadRenderer(win);
  return win;
}

function createFloatingWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: FLOATING_WINDOW_SIZE.width,
    height: FLOATING_WINDOW_SIZE.height,
    minWidth: 540,
    maxWidth: FLOATING_WINDOW_SIZE.width,
    minHeight: FLOATING_WINDOW_SIZE.height,
    maxHeight: FLOATING_WINDOW_SIZE.height,
    backgroundColor: "#00000000",
    title: "ScreenRec Floating",
    icon: getAppIcon(),
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    fullscreenable: false,
    focusable: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      additionalArguments: ["--window-mode=floating"],
    },
  });

  // The floating controls are also part of the recorder and must not create
  // a recursive mirror when the user captures an entire display.
  win.setContentProtection(true);

  applyCspHeaders(win);
  attachWindowEvents(win);
  win.setIgnoreMouseEvents(false);
  keepFloatingWindowTopMost();
  win.setMenuBarVisibility(false);
  win.on("close", (event: Electron.Event) => {
    if (isQuitting) return;
    event.preventDefault();
    if (!win || win.isDestroyed()) return;
    win.hide();
  });

  win.on("blur", () => {
    if (!win.isDestroyed()) {
      keepFloatingWindowTopMost();
    }
  });
  win.on("move", () => {
    restoreFloatingWindowIfNeeded();
  });
  loadRenderer(win);
  return win;
}

function positionFloatingWindow(win: BrowserWindow): void {
  const workArea = screen.getPrimaryDisplay().workArea;
  const width = FLOATING_WINDOW_SIZE.width;
  const x = Math.round(workArea.x + (workArea.width - width) / 2);
  const y = Math.round(workArea.y + workArea.height - FLOATING_WINDOW_SIZE.height - 24);
  win.setPosition(x, y);
}

function positionTopDockedWindow(win: BrowserWindow): void {
  const workArea = screen.getPrimaryDisplay().workArea;
  const x = Math.round(workArea.x + (workArea.width - TOP_DOCKED_WINDOW_SIZE.width) / 2);
  const y = Math.round(workArea.y + 8);
  win.setPosition(x, y);
}

function showStudioMode(options: { hideFloating?: boolean } = {}): void {
  const { hideFloating = true } = options;
  logLifecycle("Recording finished — opening editor", {
    hideFloating,
    floatingExists: !!floatingWindow && !floatingWindow.isDestroyed(),
  });
  persistLastMode("studio");

  if (hideFloating && floatingWindow && !floatingWindow.isDestroyed()) {
    floatingWindow.hide();
  }

  restoreMainWindow();
  logLifecycle("Editor window restore complete", { state: snapshotWindowState(mainWindow) });
}

function showFloatingMode(mode: FloatingLayoutMode = "floating"): void {
  persistLastMode(mode);
  currentFloatingLayout = mode;

  if (!floatingWindow || floatingWindow.isDestroyed()) {
    floatingWindow = createFloatingWindow();
    floatingWindow.on("closed", () => {
      floatingWindow = null;
    });
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (process.platform === "win32") {
      logLifecycle("Floating mode — minimizing main window (Win32)");
      mainWindow.minimize();
    } else {
      mainWindow.hide();
    }
  }

  if (mode === "top_docked") {
    floatingWindow.setSize(TOP_DOCKED_WINDOW_SIZE.width, TOP_DOCKED_WINDOW_SIZE.height, true);
    floatingWindow.setMinimumSize(TOP_DOCKED_WINDOW_SIZE.width, TOP_DOCKED_WINDOW_SIZE.height);
    floatingWindow.setMaximumSize(720, TOP_DOCKED_WINDOW_SIZE.height);
    positionTopDockedWindow(floatingWindow);
  } else {
    floatingWindow.setSize(FLOATING_WINDOW_SIZE.width, FLOATING_WINDOW_SIZE.height, true);
    floatingWindow.setMinimumSize(FLOATING_WINDOW_SIZE.width, FLOATING_WINDOW_SIZE.height);
    floatingWindow.setMaximumSize(FLOATING_WINDOW_SIZE.width, FLOATING_WINDOW_SIZE.height);
    positionFloatingWindow(floatingWindow);
  }

  keepFloatingWindowTopMost();
  bringFloatingWindowForward();
  if (latestFloatingRecorderState) {
    sendFloatingRecorderState(latestFloatingRecorderState);
  }
}

function showTopDockedMode(): void {
  showFloatingMode("top_docked");
}

function syncFloatingWindowBounds(): void {
  if (!floatingWindow || floatingWindow.isDestroyed()) return;
  const bounds = floatingWindow.getBounds();
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;

  const currentDisplay = screen.getDisplayMatching(bounds);
  const workArea = currentDisplay.workArea;
  const minX = workArea.x + 12;
  const maxX = workArea.x + workArea.width - bounds.width - 12;
  const minY = workArea.y + 12;
  const maxY = workArea.y + workArea.height - bounds.height - 12;

  const clampedX = Math.max(minX, Math.min(bounds.x, maxX));
  const clampedY = Math.max(minY, Math.min(bounds.y, maxY));

  if (currentFloatingLayout === "top_docked") {
    floatingWindow.setBounds({
      ...bounds,
      x: Math.round(screen.getPrimaryDisplay().workArea.x + (screen.getPrimaryDisplay().workArea.width - bounds.width) / 2),
      y: Math.round(screen.getPrimaryDisplay().workArea.y + 8),
    }, true);
  } else if (clampedX !== bounds.x || clampedY !== bounds.y) {
    floatingWindow.setBounds(
      {
        ...bounds,
        x: Math.round(clampedX),
        y: Math.round(clampedY),
      },
      true
    );
  }
}

function sendFloatingRecorderState(payload: FloatingRecorderState): void {
  const nextPayload = { ...payload, layoutMode: currentFloatingLayout };
  latestFloatingRecorderState = nextPayload;
  if (floatingWindow && !floatingWindow.isDestroyed()) {
    floatingWindow.webContents.send("floating:state", nextPayload);
  }
}

function createWindows(): void {
  mainWindow = createMainWindow();
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  showStudioMode();

  registerRecordingHandlers(mainWindow);
  registerCursorHandlers();
  registerRecoveryHandlers();
  registerExportHandlers();
  registerGoogleDriveHandlers(mainWindow);
  registerPresenterIpc(mainWindow);
}

function registerModeIpcHandlers(): void {
  if (ipcHandlersRegistered) return;
  ipcHandlersRegistered = true;

  ipcMain.on("open-studio", () => {
    showStudioMode();
  });

  ipcMain.on("minimize-to-floating", () => {
    showFloatingMode("floating");
  });

  ipcMain.on("dock-to-top", () => {
    showTopDockedMode();
  });

  ipcMain.on("floating:minimize-window", (event) => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return;
    hideFloatingWindow();
  });

  ipcMain.on("floating:restore-main-window", () => {
    showStudioMode();
  });

  ipcMain.on("floating:close-window", () => {
    hideFloatingWindow();
  });

  ipcMain.handle("recording:get-pending-completed", async () => latestCompletedFloatingRecording);
  ipcMain.handle("project:get-pending-open-path", async () => pendingProjectOpenPath);

  ipcMain.on("recording:completed-from-floating", (_event, payload: FloatingRecordingCompletedPayload) => {
    sendCompletedFloatingRecording(payload);
    hideFloatingWindow();
  });

  ipcMain.on("floating:source-picker-open", (_event, isOpen: boolean) => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return;

    const current = floatingWindow.getBounds();
    const nextSize =
      isOpen && currentFloatingLayout === "floating"
        ? FLOATING_SOURCE_PICKER_WINDOW_SIZE
        : currentFloatingLayout === "top_docked"
          ? TOP_DOCKED_WINDOW_SIZE
          : FLOATING_WINDOW_SIZE;

    floatingWindow.setMinimumSize(nextSize.width, nextSize.height);
    floatingWindow.setMaximumSize(Math.max(nextSize.width, 680), nextSize.height);
    floatingWindow.setBounds(
      {
        x: Math.round(current.x + (current.width - nextSize.width) / 2),
        y: current.y,
        width: nextSize.width,
        height: nextSize.height,
      },
      true
    );
    keepFloatingWindowTopMost();
    syncFloatingWindowBounds();
  });

  ipcMain.handle("floating:get-state", async () => latestFloatingRecorderState);

  ipcMain.on("recorder:floating-state", (_event, payload: FloatingRecorderState) => {
    sendFloatingRecorderState(payload);
  });

  ipcMain.on("floating:toolbar-command", (_event, payload: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("floating:toolbar-command", payload);
  });

  ipcMain.on("floating:move-window", (_event, bounds: { x: number; y: number }) => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return;
    const current = floatingWindow.getBounds();
    floatingWindow.setBounds({ ...current, x: Math.round(bounds.x), y: Math.round(bounds.y) }, false);
    restoreFloatingWindowIfNeeded();
  });

  ipcMain.on(
    "floating:end-drag",
    (_event, bounds: { x: number; y: number; width: number; height: number }) => {
      if (!floatingWindow || floatingWindow.isDestroyed()) return;
      const workArea = screen.getDisplayMatching(bounds).workArea;
      const current = floatingWindow.getBounds();
      const dockThreshold = 36;
      const distanceToTop = Math.abs(bounds.y - workArea.y);
      const snapToTop = distanceToTop <= dockThreshold;
      const snapX = Math.round(workArea.x + (workArea.width - current.width) / 2);
      const snapY = Math.round(workArea.y + 8);

      currentFloatingLayout = snapToTop ? "top_docked" : "floating";
      if (snapToTop) {
        floatingWindow.setSize(
          Math.max(current.width, TOP_DOCKED_WINDOW_SIZE.width),
          TOP_DOCKED_WINDOW_SIZE.height,
          true
        );
        floatingWindow.setBounds(
          {
            x: snapX,
            y: snapY,
            width: Math.min(Math.max(current.width, TOP_DOCKED_WINDOW_SIZE.width), 720),
            height: TOP_DOCKED_WINDOW_SIZE.height,
          },
          true
        );
      } else {
        const snappedX = Math.max(workArea.x + 12, Math.min(bounds.x, workArea.x + workArea.width - current.width - 12));
        const snappedY = Math.max(workArea.y + 12, Math.min(bounds.y, workArea.y + workArea.height - current.height - 12));
        floatingWindow.setBounds(
          { x: Math.round(snappedX), y: Math.round(snappedY), width: current.width, height: current.height },
          true
        );
      }
      floatingWindow.setMinimumSize(
        currentFloatingLayout === "top_docked" ? TOP_DOCKED_WINDOW_SIZE.width : FLOATING_WINDOW_SIZE.width,
        currentFloatingLayout === "top_docked" ? TOP_DOCKED_WINDOW_SIZE.height : FLOATING_WINDOW_SIZE.height
      );
      floatingWindow.setMaximumSize(
        680,
        currentFloatingLayout === "top_docked" ? TOP_DOCKED_WINDOW_SIZE.height : FLOATING_WINDOW_SIZE.height
      );
      keepFloatingWindowTopMost();
      syncFloatingWindowBounds();
    }
  );

  // ── Main window controls (frameless custom header) ──────────────────────────
  ipcMain.on("window:minimize", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.minimize();
    }
  });

  ipcMain.on("window:maximize", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
      } else {
        mainWindow.maximize();
      }
    }
  });

  ipcMain.on("window:close", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.close();
    }
  });

  ipcMain.handle("window:is-maximized", () => {
    return mainWindow && !mainWindow.isDestroyed() ? mainWindow.isMaximized() : false;
  });
}

// ── Hardware acceleration toggle ─────────────────────────────────────────
// Set to true below as a fallback if the blank-window-on-restore bug persists
// after backgroundThrottling + invalidate() on restore + the resize nudge.
// Must be set before app.whenReady() / app.on("ready").
// const DISABLE_HARDWARE_ACCELERATION = true;
// if (DISABLE_HARDWARE_ACCELERATION) {
//   app.disableHardwareAcceleration();
// }

app.on("ready", async () => {
  logLifecycle("Application ready");

  // Announce the log file on every start. The main process used to have its
  // console output stripped from release builds, which made field problems
  // undiagnosable; surfacing the path means a bug report can just ask for it.
  log.info("ScreenRec starting", {
    version: app.getVersion(),
    electron: process.versions.electron,
    logFile: getLogFilePath(),
    dev: isDev,
  });
  // ── Crash recovery: restore cursor before anything else ─────────────────
  if (process.platform === "win32") {
    try {
      const recovered = await recoverFromCrashStartup();
      if (recovered) {
        console.log("[Main] Cursor recovered from previous crash on startup");
      }
    } catch (e) {
      console.warn("[Main] Startup cursor recovery failed:", e);
    }
  }

  Menu.setApplicationMenu(null);
  if (!isDev) {
    registerAppProtocol();
  }
  registerRendererStartupDiagnostics();
  registerSmokeRunHarness();
  registerModeIpcHandlers();
  createTrayIcon();

  /*
   * Display media — must precede window creation.
   *
   * Chromium honours the `cursor` constraint only on the Screen Capture API
   * (`getDisplayMedia`), and that API is granted exclusively through this
   * handler. Without it the renderer's screen captures cannot exclude the OS
   * cursor, so the footage keeps the Windows pointer and the export composites a
   * second one over it.
   *
   * The flag is published through `process.env` because `CaptureCapabilities` is
   * read synchronously in the renderer, and it used to claim suppression purely
   * from "we are in Electron" — an assertion that was false until this handler
   * existed.
   */
  registerDisplayMediaHandlers();
  if (registerDisplayMediaHandler()) {
    process.env.SCREENREC_CURSOR_SUPPRESSION = "1";
  } else {
    console.warn(
      "[display-media] Handler not installed — cursor suppression is unavailable.",
    );
  }

  createWindows();

  // ── Global input (shortcuts + live cursor telemetry) ───────────────────
  // Initialized after the windows exist so the input events have a target, and
  // never allowed to throw: `initializeGlobalInput` degrades to the Electron
  // fallback path internally, so a missing/broken native hook costs fidelity,
  // not the app.
  configureGlobalInput(() =>
    floatingWindow && !floatingWindow.isDestroyed() ? floatingWindow : mainWindow
  );
  initializeGlobalInput();

  if (initialProjectOpenPath) {
    openProjectFileInStudio(initialProjectOpenPath);
  }

  if (!isSmokeRun) {
    initializeAutoUpdates(() => mainWindow);
  }
});

app.on("window-all-closed", () => {
  // Attempt restore on window close before potential exit
  if (process.platform === "win32" && hasBackup()) {
    try { restoreCursorSchemeSync(); } catch { /* best-effort */ }
  }
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  logLifecycle("Application activated", { state: snapshotWindowState(mainWindow) });
  restoreMainWindow();
});

app.on("before-quit", () => {
  if (isQuitting) return;
  isQuitting = true;
  logLifecycle("Application before-quit");

  // Restore original cursor before exit — never leave Windows with a Screenrec cursor.
  // Synchronous: an async restore cannot finish once the event loop is torn down.
  if (process.platform === "win32" && hasBackup()) {
    try {
      console.log("[Main] Restoring Windows cursor scheme before quit...");
      restoreCursorSchemeSync();
    } catch (error) {
      console.error("[Main] Cursor restore before quit failed:", error);
    }
  }

  try {
    clearSmokeTimeout();
  } catch (error) {
    console.error("[Electron Main Process]", error);
  }
  try {
    destroyTray();
  } catch (error) {
    console.error("[Electron Main Process]", error);
  }
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.removeAllListeners("close");
    }
  } catch (error) {
    console.error("[Electron Main Process]", error);
  }
  try {
    if (floatingWindow && !floatingWindow.isDestroyed()) {
      floatingWindow.removeAllListeners("close");
    }
  } catch (error) {
    console.error("[Electron Main Process]", error);
  }
});

app.on("will-quit", () => {
  // Release global input resources before the process dies.
  //
  // `stopGlobalInput` branches on the live path: uIOhook → `uIOhook.stop()`,
  // Electron fallback → `globalShortcut.unregisterAll()` plus interval cleanup.
  // A native hook left running past quit keeps its keyboard hook installed and
  // is the classic cause of "my hotkeys stopped working after I closed the app".
  try {
    stopGlobalInput();
  } catch (error) {
    console.error("[Electron Main Process]", error);
  }

  // Final safety net — restore cursor before process terminates
  if (process.platform === "win32" && hasBackup()) {
    try { restoreCursorSchemeSync(); } catch { /* best-effort */ }
  }
  // Same reasoning for the recording cursor hook. Quitting mid-recording must
  // never leave the user with no pointer at all; the suppressor also watches its
  // stdin, which covers a hard crash, but a clean quit should not rely on that.
  try { stopCursorSuppression(); } catch { /* best-effort */ }
});

process.on("uncaughtException", (error) => {
  console.error("[Electron Main Process] Uncaught Exception:", error);
  if (process.platform === "win32" && hasBackup()) {
    try { restoreCursorSchemeSync(); } catch { /* best-effort */ }
  }
  try { stopCursorSuppression(); } catch { /* best-effort */ }
});

process.on("unhandledRejection", (reason) => {
  console.error("[Electron Main Process] Unhandled Rejection:", reason);
  if (process.platform === "win32" && hasBackup()) {
    try { restoreCursorSchemeSync(); } catch { /* best-effort */ }
  }
  try { stopCursorSuppression(); } catch { /* best-effort */ }
});
