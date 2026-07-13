import { app, BrowserWindow, ipcMain } from "electron";
import { autoUpdater, type ProgressInfo, type UpdateInfo } from "electron-updater";

const CHECK_INTERVAL_MS = 10 * 60 * 1000;
const CHANNEL_UPDATE_AVAILABLE = "updater:update-available";
const CHANNEL_UPDATE_DOWNLOADED = "updater:update-downloaded";
const CHANNEL_DOWNLOAD_PROGRESS = "updater:download-progress";
const CHANNEL_UPDATE_ERROR = "updater:error";

let initialized = false;
let intervalRef: NodeJS.Timeout | null = null;

function sendToRenderer(
  getMainWindow: () => BrowserWindow | null,
  channel: string,
  payload?: unknown
): void {
  const mainWindow = getMainWindow();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(channel, payload);
}

export function initializeAutoUpdates(
  getMainWindow: () => BrowserWindow | null
): void {
  if (initialized) return;
  initialized = true;

  ipcMain.handle("updater:restart-app", async () => {
    if (!app.isPackaged) return { ok: false, reason: "not-packaged" };
    setImmediate(() => {
      autoUpdater.quitAndInstall(true, true);
    });
    return { ok: true };
  });

  if (!app.isPackaged) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("update-available", (info: UpdateInfo) => {
    sendToRenderer(getMainWindow, CHANNEL_UPDATE_AVAILABLE, {
      version: info.version,
    });
  });

  autoUpdater.on("download-progress", (progress: ProgressInfo) => {
    sendToRenderer(getMainWindow, CHANNEL_DOWNLOAD_PROGRESS, {
      percent: progress.percent,
      transferred: progress.transferred,
      total: progress.total,
      bytesPerSecond: progress.bytesPerSecond,
    });
  });

  autoUpdater.on("update-downloaded", (info: UpdateInfo) => {
    sendToRenderer(getMainWindow, CHANNEL_UPDATE_DOWNLOADED, {
      version: info.version,
    });
  });

  autoUpdater.on("error", (error: Error) => {
    console.error("[AutoUpdater] update error:", error);
    sendToRenderer(getMainWindow, CHANNEL_UPDATE_ERROR, {
      message: error.message,
    });
  });

  const checkForUpdates = () => {
    autoUpdater.checkForUpdates().catch((error: Error) => {
      console.error("[AutoUpdater] check failed:", error);
      sendToRenderer(getMainWindow, CHANNEL_UPDATE_ERROR, {
        message: error.message,
      });
    });
  };

  checkForUpdates();
  intervalRef = setInterval(checkForUpdates, CHECK_INTERVAL_MS);

  app.on("before-quit", () => {
    if (intervalRef) {
      clearInterval(intervalRef);
      intervalRef = null;
    }
  });
}
