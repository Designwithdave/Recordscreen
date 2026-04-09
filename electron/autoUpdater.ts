import { app, BrowserWindow, dialog } from "electron";
import { autoUpdater } from "electron-updater";

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
let initialized = false;

export function initializeAutoUpdates(
  getMainWindow: () => BrowserWindow | null
): void {
  if (initialized) return;
  initialized = true;

  // Auto-updates should only run in packaged builds.
  if (!app.isPackaged) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  const feedUrl = process.env.AUTO_UPDATE_URL?.trim();
  if (feedUrl) {
    // Generic provider lets you host latest.yml + installer yourself.
    // If not provided, electron-updater falls back to app-update.yml.
    autoUpdater.setFeedURL({
      provider: "generic",
      url: feedUrl,
    });
  }

  autoUpdater.on("update-downloaded", async (info) => {
    const mainWindow = getMainWindow();
    if (!mainWindow) {
      autoUpdater.quitAndInstall();
      return;
    }

    const result = await dialog.showMessageBox(mainWindow, {
      type: "info",
      title: "Update Ready",
      message: `Version ${info.version} has been downloaded.`,
      detail: "Restart now to apply the update.",
      buttons: ["Restart Now", "Later"],
      defaultId: 0,
      cancelId: 1,
    });

    if (result.response === 0) {
      autoUpdater.quitAndInstall();
    }
  });

  // Keep checks silent in the background to avoid noisy dialogs.
  autoUpdater.on("error", () => {});

  const checkForUpdates = () => {
    autoUpdater.checkForUpdates().catch(() => {});
  };

  setTimeout(checkForUpdates, 10_000);
  setInterval(checkForUpdates, CHECK_INTERVAL_MS);
}
