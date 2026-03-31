/**
 * Cursor IPC Handlers — Electron main process
 *
 * Handles any standalone cursor-related IPC channels that don't belong
 * in the recording lifecycle.
 *
 * Channels:
 *   cursor:getPosition   → one-shot current cursor screen position
 *   cursor:getMonitorDpi → DPI scale factor for the monitor under the cursor
 */

import { ipcMain, screen } from "electron";

export function registerCursorHandlers(): void {
  /**
   * One-shot cursor position query.
   * Returns { x, y } in logical (CSS) pixels relative to the primary display.
   */
  ipcMain.handle("cursor:getPosition", async () => {
    const pt = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(pt);
    const bounds = display.bounds;
    return {
      x: pt.x - bounds.x,
      y: pt.y - bounds.y,
      screenX: pt.x,
      screenY: pt.y,
      displayId: String(display.id),
    };
  });

  /**
   * DPI scale factor for the monitor currently under the cursor.
   */
  ipcMain.handle("cursor:getMonitorDpi", async () => {
    const pt = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(pt);
    return {
      scaleFactor: display.scaleFactor,
      displayId: String(display.id),
    };
  });
}
