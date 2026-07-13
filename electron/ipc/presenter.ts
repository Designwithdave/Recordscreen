import { ipcMain, BrowserWindow } from "electron";
import { openPresenterWindow, closePresenterWindow, isPresenterWindowOpen } from "../services/presenterWindow";

export function registerPresenterIpc(mainWindow: BrowserWindow): void {
  ipcMain.handle("presenter:open-window", () => {
    openPresenterWindow(mainWindow);
    return { ok: true };
  });

  ipcMain.handle("presenter:close-window", () => {
    closePresenterWindow();
    return { ok: true };
  });

  ipcMain.handle("presenter:is-open", () => {
    return { open: isPresenterWindowOpen() };
  });

  ipcMain.handle("presenter:get-displays", () => {
    const { screen } = require("electron");
    const displays = screen.getAllDisplays();
    return displays.map((d: any) => ({
      id: d.id,
      bounds: d.bounds,
      workArea: d.workArea,
      isPrimary: d.id === screen.getPrimaryDisplay().id,
    }));
  });
}
