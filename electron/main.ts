import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  shell,
  protocol,
  net,
  ipcMain,
  screen,
  clipboard,
  dialog,
} from "electron";
import type { Rectangle } from "electron";
import * as path from "path";
import * as fs from "fs";
import { pathToFileURL } from "url";

import { registerRecordingHandlers } from "./ipc/recording";
import { registerCursorHandlers } from "./ipc/cursor";
import { registerRecoveryHandlers } from "./ipc/recovery";
import { registerExportHandlers } from "./ipc/export";
import { registerGoogleDriveHandlers } from "./ipc/googleDrive";
import { registerPresenterIpc } from "./ipc/presenter";
import { registerCaptionHandlers } from "./ipc/captions";
import { initializeAutoUpdates } from "./autoUpdater";
import {
  initMcpServer,
  setMcpEnabled,
  resetMcpToken,
  getMcpStatus,
  onMcpStatusChange,
  formatMcpConnectionInfo,
  shutdownMcpServer,
  type RecorderCommand,
  type RecorderStateSnapshot,
} from "./mcp/server";
import { registerAgentIpc, createAppCommandRunner } from "./agent/ipc";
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
/** Set by the editor (window:unsaved-changes) so closing can warn first. */
let editorHasUnsavedChanges = false;
let closePromptOpen = false;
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
const gotSingleInstanceLock = app.requestSingleInstanceLock();
const initialProjectOpenPath = getRecFilePathFromArgv(process.argv);
const SMOKE_TIMEOUT_MS = 30000;
// Wide enough for the camera layout buttons (shown when the camera is on).
const FLOATING_WINDOW_SIZE = { width: 800, height: 90 };
const FLOATING_SOURCE_PICKER_WINDOW_SIZE = { width: 680, height: 560 };
const TOP_DOCKED_WINDOW_SIZE = { width: 500, height: 62 };
const STUDIO_WINDOW_SIZE = { width: 1440, height: 900 };
const STUDIO_MIN_SIZE = { width: 1024, height: 700 };
let restoreNudgeActive = false;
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

  if (success) {
    console.log("[Smoke] Renderer ready", payload);
  } else {
    console.error("[Smoke] Failure", payload);
  }

  setTimeout(() => app.exit(success ? 0 : 1), 50);
}

function registerSmokeRunHarness(): void {
  if (!isSmokeRun) return;

  ipcMain.once("smoke:ready", (_event, payload: unknown) => {
    const readyPayload =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>)
        : { value: payload };
    const hasVisibleUi =
      typeof readyPayload.visibleText === "string" &&
      readyPayload.visibleText.trim().length > 0 &&
      Number(readyPayload.rootChildCount) > 0;

    finishSmokeRun(hasVisibleUi, {
      reason: hasVisibleUi ? "renderer-visible" : "renderer-empty",
      payload: readyPayload,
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

/**
 * Keep the editor window inside the display's work area (the part not covered
 * by the Windows taskbar or the macOS menu bar/Dock). Without this, a window
 * bigger than the screen (1440x900 on a 1366x768 laptop) runs under the
 * taskbar and the bottom of the editor can't be reached.
 */
function fitWindowToWorkArea(win: BrowserWindow): void {
  try {
    if (win.isDestroyed() || win.isFullScreen() || win.isMinimized()) return;
    const bounds = win.getBounds();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const wa = screen.getDisplayMatching(bounds).workArea;

    if (win.isMaximized()) {
      // A maximized window may stick out by its invisible resize border
      // (about 8px a side on Windows). More than that means it was resized
      // while maximized: maximize it again so it fits the work area.
      const slack = 16;
      const overflows =
        bounds.x < wa.x - slack ||
        bounds.y < wa.y - slack ||
        bounds.x + bounds.width > wa.x + wa.width + slack ||
        bounds.y + bounds.height > wa.y + wa.height + slack;
      if (overflows) {
        logLifecycle("Maximized window overflows work area — re-maximizing", { old: bounds, workArea: wa });
        win.unmaximize();
        win.setBounds(wa);
        win.maximize();
      }
      return;
    }

    // Let the window shrink to the work area even when it is smaller than the
    // usual minimum size.
    win.setMinimumSize(
      Math.min(STUDIO_MIN_SIZE.width, wa.width),
      Math.min(STUDIO_MIN_SIZE.height, wa.height),
    );

    const width = Math.min(bounds.width, wa.width);
    const height = Math.min(bounds.height, wa.height);
    const x = Math.min(Math.max(bounds.x, wa.x), wa.x + wa.width - width);
    const y = Math.min(Math.max(bounds.y, wa.y), wa.y + wa.height - height);
    if (x === bounds.x && y === bounds.y && width === bounds.width && height === bounds.height) return;

    logLifecycle("Fitting window to work area", { old: bounds, workArea: wa });
    win.setBounds({ x, y, width, height });
  } catch {
    // ignore fit errors
  }
}

/** Initial editor size: the usual 1440x900, or the work area if that's smaller. */
function initialStudioBounds(): { x: number; y: number; width: number; height: number; fillsWorkArea: boolean } {
  const wa = screen.getPrimaryDisplay().workArea;
  const width = Math.min(STUDIO_WINDOW_SIZE.width, wa.width);
  const height = Math.min(STUDIO_WINDOW_SIZE.height, wa.height);
  return {
    x: Math.round(wa.x + (wa.width - width) / 2),
    y: Math.round(wa.y + (wa.height - height) / 2),
    width,
    height,
    fillsWorkArea: width === wa.width || height === wa.height,
  };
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
  fitWindowToWorkArea(mainWindow);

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
        label: "AI Control (MCP)",
        type: "checkbox",
        checked: getMcpStatus().enabled,
        click: (item) => {
          void setMcpEnabled(item.checked);
        },
      },
      {
        label: "Copy MCP Setup",
        enabled: getMcpStatus().enabled,
        click: () => clipboard.writeText(formatMcpConnectionInfo()),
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

  protocol.handle("app", async (request) => {
    const requestUrl = request.url;

    try {
      const url = new URL(requestUrl);
      const relPath = url.pathname === "/"
        ? "index.html"
        : decodeURIComponent(url.pathname.replace(/^\//, ""));
      const distRoot = path.resolve(distPath);
      let filePath = path.resolve(distRoot, relPath);

      if (!filePath.startsWith(`${distRoot}${path.sep}`)) {
        log.error("Rejected app protocol path outside renderer assets", { requestUrl, filePath });
        return new Response("Not found", { status: 404 });
      }

      if (!fs.existsSync(filePath) && !path.extname(relPath)) {
        filePath = path.join(distRoot, "index.html");
      }

      if (!fs.existsSync(filePath)) {
        log.error("App protocol asset not found", { requestUrl, filePath });
        return new Response("Not found", { status: 404 });
      }

      log.debug("App protocol fetching asset", { requestUrl, filePath });
      const response = await net.fetch(pathToFileURL(filePath).toString());
      if (!response.ok) {
        log.error("App protocol asset fetch failed", {
          requestUrl,
          filePath,
          status: response.status,
          statusText: response.statusText,
        });
      }
      return response;
    } catch (error) {
      log.error("App protocol handler failed", { requestUrl, error });
      return new Response("Renderer assets could not be loaded.", { status: 500 });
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
            : "default-src 'self' app: file: data: blob:; " +
              // 'wasm-unsafe-eval' lets the bundled ONNX runtime compile
              // WebAssembly for local speech-to-text (captions).
              "script-src 'self' app: file: 'wasm-unsafe-eval'; " +
              "worker-src 'self' app: file: blob:; " +
              "style-src 'self' app: file: 'unsafe-inline' https://fonts.googleapis.com; " +
              "font-src 'self' app: file: data: https://fonts.gstatic.com; " +
              "img-src 'self' app: file: data: blob:; " +
              "media-src 'self' app: file: blob:; " +
              "connect-src 'self' app: file: blob: ws: wss:;",
        ],
      },
    });
  });
}

function attachWindowEvents(win: BrowserWindow): void {
  win.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    logLifecycle("did-fail-load", { errorCode, errorDescription, isMainFrame });
    log.error("Renderer failed to load", { errorCode, errorDescription, validatedURL, isMainFrame });
    if (!isMainFrame || !isSmokeRun) return;
    finishSmokeRun(false, { reason: "did-fail-load", errorCode, errorDescription, validatedURL });
  });

  win.webContents.on("did-finish-load", () => {
    log.info("Renderer document loaded", { url: win.webContents.getURL() });
  });

  win.webContents.on("render-process-gone", (_event, details) => {
    logLifecycle("render-process-gone", { reason: details.reason, exitCode: details.exitCode });
    log.error("Renderer process exited", { reason: details.reason, exitCode: details.exitCode });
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
    // Never resize a maximized window: on Windows it stays flagged as
    // maximized but keeps the new size, which runs under the taskbar.
    if (win.isMaximized()) {
      if (win === mainWindow) fitWindowToWorkArea(win);
      return;
    }
    // The nudge itself can fire "restore" again on some window managers;
    // ignore those so it doesn't feed itself.
    if (restoreNudgeActive) return;
    restoreNudgeActive = true;
    const bounds = win.getBounds();
    win.setBounds({ width: bounds.width + 1, height: bounds.height + 1 });
    setTimeout(() => {
      if (!win.isDestroyed()) {
        win.setBounds(bounds);
        if (win === mainWindow) fitWindowToWorkArea(win);
      }
      setTimeout(() => {
        restoreNudgeActive = false;
      }, 250);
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
    if (event.level === "error") {
      log.error("Renderer console error", {
        message: event.message,
        sourceId: event.sourceId,
        lineNumber: event.lineNumber,
      });
    } else if (event.level === "warning") {
      log.warn("Renderer console warning", {
        message: event.message,
        sourceId: event.sourceId,
        lineNumber: event.lineNumber,
      });
    }
  });
  if (isDev) {
    const devUrl = process.env.VITE_DEV_URL ?? "http://localhost:5173";
    void win.loadURL(devUrl).catch((error) => log.error("Could not open renderer dev URL", error));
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

  // Use a standards-compliant file URL. Electron's loadFile generated an
  // unescaped `file:///C:\...` URL on this machine (the account path contains
  // a space), and Chromium rejected the main-frame navigation with ERR_FAILED.
  // Relative asset URLs in the Vite output still resolve beside this entry.
  const rendererUrl = pathToFileURL(distIndexPath).href;
  void win.loadURL(rendererUrl).catch((error) => log.error("Could not open packaged renderer", error));
}

function createMainWindow(): BrowserWindow {
  const initial = initialStudioBounds();
  const workArea = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    x: initial.x,
    y: initial.y,
    width: initial.width,
    height: initial.height,
    minWidth: Math.min(STUDIO_MIN_SIZE.width, workArea.width),
    minHeight: Math.min(STUDIO_MIN_SIZE.height, workArea.height),
    backgroundColor: process.platform === "win32" ? "#f4f5f7" : "#00000000",
    title: "ScreenRec",
    icon: getAppIcon(),
    frame: false,
    // The Windows studio surface was black when software compositing was
    // enabled on a transparent window. The studio fills its client area, so
    // keep it opaque on Windows; the floating HUD remains transparent.
    transparent: process.platform !== "win32",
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

  // Closing the editor quits the app. It used to minimize to the tray on
  // Windows, so the X looked like it did nothing. Two exceptions: a take in
  // progress keeps running (window goes to the tray), and unsaved edits ask
  // first.
  win.on("close", (event: Electron.Event) => {
    if (isQuitting) return;
    event.preventDefault();
    if (!win || win.isDestroyed()) return;
    if (process.platform === "darwin") {
      win.hide();
      return;
    }
    const recorder = latestFloatingRecorderState;
    if (recorder && (recorder.isRecording || recorder.isPaused)) {
      logLifecycle("Close while recording — hiding to tray");
      win.minimize();
      createTrayIcon();
      return;
    }
    if (!editorHasUnsavedChanges) {
      logLifecycle("Close → quit");
      app.quit();
      return;
    }
    if (closePromptOpen) return;
    closePromptOpen = true;
    void dialog
      .showMessageBox(win, {
        type: "warning",
        buttons: ["Quit without saving", "Cancel"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        title: "ScreenRec",
        message: "Quit ScreenRec?",
        detail: "This project has changes that aren't saved. They will be lost.",
      })
      .then(({ response }) => {
        closePromptOpen = false;
        if (response === 0) {
          logLifecycle("Close → quit (unsaved changes discarded)");
          app.quit();
        }
      })
      .catch(() => {
        closePromptOpen = false;
      });
  });

  win.on("session-end", () => {
    isQuitting = true;
    if (win && !win.isDestroyed()) {
      win.removeAllListeners("close");
      win.close();
    }
  });

  // On a screen too small for the usual size, open maximized: a maximized
  // window fills the work area and stays clear of the taskbar.
  if (initial.fillsWorkArea) {
    win.once("ready-to-show", () => {
      if (!win.isDestroyed() && !win.isMaximized()) win.maximize();
    });
  }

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
    floatingWindow.setMaximumSize(FLOATING_WINDOW_SIZE.width, TOP_DOCKED_WINDOW_SIZE.height);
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

  // Taskbar moved or resized, resolution or scaling changed: keep the editor
  // inside the new work area.
  const refitMainWindow = () => {
    if (mainWindow && !mainWindow.isDestroyed()) fitWindowToWorkArea(mainWindow);
  };
  screen.on("display-metrics-changed", refitMainWindow);
  screen.on("display-removed", refitMainWindow);

  registerRecordingHandlers(mainWindow);
  registerCursorHandlers();
  registerRecoveryHandlers();
  registerExportHandlers();
  registerGoogleDriveHandlers(mainWindow);
  registerPresenterIpc(mainWindow);
  registerCaptionHandlers();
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
            width: Math.min(Math.max(current.width, TOP_DOCKED_WINDOW_SIZE.width), FLOATING_WINDOW_SIZE.width),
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

  ipcMain.on("window:unsaved-changes", (_event, hasChanges: unknown) => {
    editorHasUnsavedChanges = hasChanges === true;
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

// ── MCP (AI control) IPC ─────────────────────────────────────────────────
function registerMcpIpc(): void {
  ipcMain.handle("mcp:get-status", () => getMcpStatus());
  ipcMain.handle("mcp:set-enabled", (_event, enabled: boolean) => setMcpEnabled(Boolean(enabled)));
  ipcMain.handle("mcp:reset-token", () => resetMcpToken());
  ipcMain.handle("mcp:copy-setup", () => {
    clipboard.writeText(formatMcpConnectionInfo());
    return true;
  });
  onMcpStatusChange((status) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("mcp:status", status);
    }
  });
}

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

  registerMcpIpc();
  registerAgentIpc();
  void initMcpServer({
    runAppCommand: createAppCommandRunner(() => mainWindow),
    getMainWindow: () => mainWindow,
    getRecorderState: () => latestFloatingRecorderState as unknown as RecorderStateSnapshot | null,
    sendCommand: (command: RecorderCommand) => {
      if (!mainWindow || mainWindow.isDestroyed()) return false;
      mainWindow.webContents.send("floating:toolbar-command", command);
      return true;
    },
  });
  if (initialProjectOpenPath) {
    openProjectFileInStudio(initialProjectOpenPath);
  }

  if (!isSmokeRun) {
    initializeAutoUpdates(() => mainWindow);
  }
});

app.on("window-all-closed", () => {
  if (isSmokeRun) {
    finishSmokeRun(false, { reason: "all-windows-closed-before-renderer-ready" });
    return;
  }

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
    void shutdownMcpServer();
  } catch (error) {
    console.error("[Electron Main Process]", error);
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
});

process.on("uncaughtException", (error) => {
  console.error("[Electron Main Process] Uncaught Exception:", error);
  if (process.platform === "win32" && hasBackup()) {
    try { restoreCursorSchemeSync(); } catch { /* best-effort */ }
  }
});

process.on("unhandledRejection", (reason) => {
  console.error("[Electron Main Process] Unhandled Rejection:", reason);
  if (process.platform === "win32" && hasBackup()) {
    try { restoreCursorSchemeSync(); } catch { /* best-effort */ }
  }
});
