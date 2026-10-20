/**
 * Screen coordinate conversion — shared by every service that consumes raw
 * uIOhook coordinates.
 *
 * ── Why this file exists ──────────────────────────────────────────────────
 * uIOhook reports coordinates in the OS's native space, which is *not* the space
 * Electron's `screen` module uses:
 *
 *   - Windows and Linux: raw physical device pixels.
 *   - macOS: Cocoa points, already logical.
 *
 * Meanwhile `screen.getCursorScreenPoint()`, `Display.bounds` and the capture
 * region are all DIP (logical pixels). Dividing by the scale factor on macOS
 * would under-report every position by the retina factor; *not* dividing on
 * Windows would place the cursor in the wrong spot on any HiDPI display.
 *
 * Both `globalInput.ts` (cursor telemetry) and `cursorInputEvents.ts` (click and
 * scroll capture) need this exact conversion. When they each had their own copy
 * they could disagree about where the cursor was, and since both feed the same
 * recorded dataset a disagreement shows up as clicks that land a few hundred
 * pixels away from the position stream they belong to. Hence one implementation.
 */

import { screen } from "electron";

/**
 * Whether uIOhook reports OS-native physical pixels on this platform.
 *
 * Windows and Linux report the raw device-pixel coordinates the hook was given
 * by the OS, while Electron's `screen` module works in DIPs — so those platforms
 * must divide by the display's scale factor before normalizing. macOS hands the
 * hook Cocoa points, which are already the same space Electron uses, so
 * dividing there would under-report every position by the retina factor.
 */
export const UIOHOOK_REPORTS_PHYSICAL_PIXELS = process.platform !== "darwin";

/**
 * Convert a uIOhook physical-pixel point to DIP.
 *
 * The correct scale factor is the one of the display the point actually sits on
 * — on a mixed-DPI setup, dividing by the primary display's factor shifts the
 * position by the DPI delta as soon as the cursor crosses onto a second monitor.
 * The display is matched in pixel space (DIP bounds × scaleFactor) because that
 * is the space the incoming point is expressed in.
 *
 * No-op on macOS, where the hook already reports points (see
 * `UIOHOOK_REPORTS_PHYSICAL_PIXELS`).
 */
export function physicalPixelsToDip(px: number, py: number): { x: number; y: number } {
  if (!UIOHOOK_REPORTS_PHYSICAL_PIXELS) return { x: px, y: py };

  for (const display of screen.getAllDisplays()) {
    const scale = display.scaleFactor || 1;
    const left = display.bounds.x * scale;
    const top = display.bounds.y * scale;
    const right = left + display.bounds.width * scale;
    const bottom = top + display.bounds.height * scale;
    if (px >= left && px < right && py >= top && py < bottom) {
      return { x: px / scale, y: py / scale };
    }
  }

  // Off-display (rare: a display was unplugged mid-session) — fall back to the
  // primary factor rather than dropping the sample.
  const scale = screen.getPrimaryDisplay().scaleFactor || 1;
  return { x: px / scale, y: py / scale };
}