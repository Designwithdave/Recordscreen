/**
 * Screen → Video Coordinate Mapping — renderer
 *
 * Converts between OS screen coordinates (logical pixels) and the
 * 0–100% coordinate space used throughout the cursor telemetry pipeline.
 *
 * Used by:
 *   - Browser cursor tracking (DOM mouse events → recording region %)
 *   - Cursor overlay rendering (% → canvas pixels)
 *   - Export compositor (% → video frame pixels)
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RecordingRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

// ---------------------------------------------------------------------------
// Coordinate mapping
// ---------------------------------------------------------------------------

/**
 * Map a screen-space point (logical pixels, OS coordinate system) to the
 * [0–100]% space of a recording region.
 *
 * @param screenX  - cursor X in logical screen pixels
 * @param screenY  - cursor Y in logical screen pixels
 * @param region   - the recording region in logical screen pixels
 * @param dpr      - device pixel ratio (for DPI compensation)
 */
export function screenToRecordingPercent(
  screenX: number,
  screenY: number,
  region: RecordingRegion,
  dpr = 1
): [x: number, y: number] {
  const relX = (screenX - region.x) / dpr;
  const relY = (screenY - region.y) / dpr;
  const pctX = Math.max(0, Math.min(100, (relX / region.width) * 100));
  const pctY = Math.max(0, Math.min(100, (relY / region.height) * 100));
  return [pctX, pctY];
}

/**
 * Map a [0–100]% cursor position back to pixels within a display surface
 * (canvas, video element, etc.) of the given display dimensions.
 *
 * @param pctX     - cursor X in [0–100]%
 * @param pctY     - cursor Y in [0–100]%
 * @param width    - display surface width in pixels
 * @param height   - display surface height in pixels
 */
export function recordingPercentToPixels(
  pctX: number,
  pctY: number,
  width: number,
  height: number
): [x: number, y: number] {
  return [(pctX / 100) * width, (pctY / 100) * height];
}

/**
 * Infer the recording region from a MediaStreamTrack's settings.
 * Falls back to the full window screen dimensions if settings are unavailable.
 */
export function getRecordingRegionFromTrack(
  track: MediaStreamTrack | null
): RecordingRegion {
  if (!track) {
    return { x: 0, y: 0, width: window.screen.width, height: window.screen.height };
  }
  const settings = track.getSettings();
  return {
    x: 0,
    y: 0,
    width: settings.width ?? window.screen.width,
    height: settings.height ?? window.screen.height,
  };
}

/**
 * Apply a zoom transform to a cursor position.
 * Returns the cursor position after the zoom is applied to the video canvas.
 *
 * This matches the CSS `transform: scale(s) translate(...)` applied in the
 * preview, so the cursor overlay stays aligned with the zoomed video.
 *
 * @param cursorPctX  - cursor X in [0–100]%
 * @param cursorPctY  - cursor Y in [0–100]%
 * @param originX     - zoom origin X in [0–100]%
 * @param originY     - zoom origin Y in [0–100]%
 * @param scale       - zoom scale factor
 */
export function applyZoomToCursorPosition(
  cursorPctX: number,
  cursorPctY: number,
  originX: number,
  originY: number,
  scale: number
): [x: number, y: number] {
  if (scale === 1) return [cursorPctX, cursorPctY];
  const dx = (cursorPctX - originX) * scale + originX;
  const dy = (cursorPctY - originY) * scale + originY;
  return [dx, dy];
}

/**
 * Get the device pixel ratio, clamped to a sane range to avoid
 * absurd coordinate transforms on unusual displays.
 */
export function getDevicePixelRatio(): number {
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio : 1;
  return Math.max(1, Math.min(4, dpr));
}
