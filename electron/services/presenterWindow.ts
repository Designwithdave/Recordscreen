import { BrowserWindow, screen } from "electron";
import * as path from "path";

let presenterWindow: BrowserWindow | null = null;
const PRELOAD_PATH = path.join(__dirname, "..", "preload.js");

export function openPresenterWindow(parent: BrowserWindow): BrowserWindow {
  if (presenterWindow && !presenterWindow.isDestroyed()) {
    presenterWindow.focus();
    return presenterWindow;
  }

  const displays = screen.getAllDisplays();
  const secondaryDisplay = displays.length > 1 ? displays[1] : displays[0];
  const { x, y, width, height } = secondaryDisplay.workArea;

  presenterWindow = new BrowserWindow({
    x: x + 50,
    y: y + 50,
    width: Math.min(420, width - 100),
    height: Math.min(700, height - 100),
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: false,
    resizable: true,
    maximizable: false,
    title: "Presenter Workspace",
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  presenterWindow.setParentWindow(parent);
  presenterWindow.loadURL(parent.webContents.getURL());

  presenterWindow.on("closed", () => {
    presenterWindow = null;
  });

  return presenterWindow;
}

export function closePresenterWindow(): void {
  if (presenterWindow && !presenterWindow.isDestroyed()) {
    presenterWindow.close();
  }
  presenterWindow = null;
}

export function isPresenterWindowOpen(): boolean {
  return presenterWindow !== null && !presenterWindow.isDestroyed();
}

export function getPresenterWindow(): BrowserWindow | null {
  return presenterWindow && !presenterWindow.isDestroyed() ? presenterWindow : null;
}
