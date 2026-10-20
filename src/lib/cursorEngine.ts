/**
 * Windows Cursor Coordinate Mapping Engine
 *
 * Handles:
 *  - DPI-aware screen→recording-region coordinate mapping
 *  - Recording-region→video-preview coordinate mapping
 *  - Lerp-based cinematic motion smoothing
 *  - Click & hover smart zoom focal point derivation
 *
 * Architecture note:
 *  Web browsers don't expose native Windows APIs (GetCursorPos, SetProcessDpiAwarenessContext, etc.)
 *  directly. We implement the equivalent logic using:
 *    - window.devicePixelRatio  →  replaces GetDeviceCaps / DPI awareness
 *    - e.screenX / e.screenY   →  replaces GetCursorPos
 *    - getBoundingClientRect   →  replaces ScreenToClient / GetClientRect
 *    - requestAnimationFrame loop  →  replaces WH_MOUSE_LL / Raw Input
 *
 *  All coordinates internally use the range [0, 100] (percentage) so they are
 *  resolution-independent and work correctly when the preview is resized.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RecordingRegion {
  /** Logical (CSS) pixels from screen origin */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PreviewRect {
  width: number;
  height: number;
}

export interface CursorEvent {
  /** Time in seconds from recording start */
  t: number;
  /** Cursor X as percentage of recording region [0–100] */
  x: number;
  /** Cursor Y as percentage of recording region [0–100] */
  y: number;
  /** True if this sample was a pointer-down event */
  click?: boolean;
  /** Cursor type captured at this sample, when native telemetry provides it. */
  cursorType?: string;
}

export interface MappedCursor {
  /** Canvas-space X in [0–100] */
  x: number;
  /** Canvas-space Y in [0–100] */
  y: number;
}

export interface ZoomFocal {
  x: number;
  y: number;
  level: "idle" | "hover" | "click";
  active: boolean;
}

// ---------------------------------------------------------------------------
// DPI utilities
// ---------------------------------------------------------------------------

/**
 * Returns the effective device pixel ratio.
 * Mirrors SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)
 * behaviour – we always read the CURRENT monitor's DPR so mixed-DPI setups work.
 */
export function getDevicePixelRatio(): number {
  return typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
}

/**
 * Convert a physical-pixel screen coordinate to a logical (CSS) pixel
 * coordinate compensated for DPI scaling.
 *
 *   logical = physical / dpr
 *
 * IMPORTANT: Browser DOM screen coordinates (e.screenX, e.screenY) and
 * Electron's screen.getCursorScreenPoint() are ***already*** in logical
 * (CSS) pixels. Only use this function when you KNOW the input is in
 * raw physical device pixels (e.g., from native APIs or width/height
 * reported by MediaStreamTrack.getSettings() on some platforms).
 *
 * This is the web equivalent of:
 *   PhysicalToLogicalPoint(hwnd, &pt)
 */
export function physicalToLogical(px: number, dpr: number): number {
  if (dpr <= 0) return px;
  return px / dpr;
}

// ---------------------------------------------------------------------------
// Coordinate mapping
// ---------------------------------------------------------------------------

/**
 * Map raw screen-space coordinates into recording-region-space coordinates.
 *
 * Input coordinates (screenX, screenY) MUST be logical (CSS) pixels.
 * Do NOT pass the device pixel ratio as dpr unless you are providing
 * physical-pixel coordinates from a non-standard source.
 *
 * Equivalent to:
 *   GetWindowRect(hwnd, &windowRect)
 *   GetCursorPos(&cursorPos)
 *   ScreenToClient(hwnd, &cursorPos)
 *
 * @param dpr Only set to non-1 if screenX/screenY are raw physical pixels.
 *            Browser DOM cursor events (e.screenX etc.) are already logical.
 * @returns [x%, y%] clamped to [0, 100]
 */
export function screenToRecordingRegion(
  screenX: number,
  screenY: number,
  region: RecordingRegion,
  dpr: number = 1
): [number, number] {
  // Guard against degenerate regions
  if (region.width <= 0 || region.height <= 0) return [50, 50];

  // Convert to logical pixels if caller passed physical-pixel coords
  const lx = dpr !== 1 ? physicalToLogical(screenX, dpr) : screenX;
  const ly = dpr !== 1 ? physicalToLogical(screenY, dpr) : screenY;

  // Local coords within the recording region
  const localX = lx - region.x;
  const localY = ly - region.y;

  // Clamp and normalise to [0, 100]
  const pctX = Math.max(0, Math.min(100, (localX / region.width) * 100));
  const pctY = Math.max(0, Math.min(100, (localY / region.height) * 100));

  return [pctX, pctY];
}

/**
 * Map recording-region-space coordinates (percentages) to video-preview-space
 * coordinates (also percentages, independent of actual pixel dimensions).
 *
 * Because both spaces use the same [0–100] % range and share the same
 * aspect-ratio source (the captured display), this is effectively an identity
 * when both cover the same area. The function exists as the explicit mapping
 * point so we can adjust for partial-window captures in the future.
 *
 * Equivalent to:
 *   scaleX = previewWidth  / recordingWidth
 *   scaleY = previewHeight / recordingHeight
 *   mappedX = localX * scaleX
 *
 * Since both are expressed as % of their own rectangle, scaleX == scaleY == 1
 * for full-screen capture. For partial regions, the % mapping is still valid
 * because the MediaStream already crops to the selected region.
 */
export function recordingToPreview(
  regionPctX: number,
  regionPctY: number
): MappedCursor {
  return { x: regionPctX, y: regionPctY };
}

// ---------------------------------------------------------------------------
// Lerp-based cinematic smoothing
// ---------------------------------------------------------------------------

export interface SmoothState {
  x: number;
  y: number;
  zx: number;
  zy: number;
}

/**
 * Advance smooth cursor state one step toward (targetX, targetY).
 *
 * Uses independent lerp factors so the zoom focal point can lag behind the
 * cursor for a cinematic "camera follow" feel.
 *
 *   smoothX = prevX + (targetX - prevX) * factor
 *
 * factor = 0.2 → lazy cinematic follow
 * factor = 0.5 → responsive
 * factor = 1.0 → instant (no smoothing)
 */
export function lerpCursorState(
  current: SmoothState,
  targetX: number,
  targetY: number,
  cursorFactor: number = 0.28,
  zoomFactor: number = 0.12
): SmoothState {
  return {
    x: current.x + (targetX - current.x) * cursorFactor,
    y: current.y + (targetY - current.y) * cursorFactor,
    zx: current.zx + (targetX - current.zx) * zoomFactor,
    zy: current.zy + (targetY - current.zy) * zoomFactor,
  };
}

// ---------------------------------------------------------------------------
// Event interpolation at a given playback time
// ---------------------------------------------------------------------------

/**
 * Given a sorted array of CursorEvents and a current video time, return the
 * interpolated cursor position at that exact moment.
 *
 * Uses linear interpolation between the two bracketing events so the cursor
 * moves smoothly between sparse samples — no visible snapping.
 *
 * This ensures frame-accurate, deterministic replay in both preview and export.
 */
export function interpolateCursorAtTime(
  events: CursorEvent[],
  videoTime: number
): { x: number; y: number; lastClickEvt: CursorEvent | null } {
  if (events.length === 0) return { x: 50, y: 50, lastClickEvt: null };
  if (events.length === 1) return { x: events[0].x, y: events[0].y, lastClickEvt: events[0].click ? events[0] : null };

  // Binary-search for the first event after videoTime
  let lo = 0;
  let hi = events.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].t <= videoTime) lo = mid + 1;
    else hi = mid;
  }

  // lo is now the index of the first event AFTER videoTime
  const afterIdx = lo;

  if (afterIdx === 0) {
    // Before all events
    return { x: events[0].x, y: events[0].y, lastClickEvt: null };
  }

  const before = events[afterIdx - 1];

  if (afterIdx >= events.length) {
    // After all events
    const lastClick = findLastClickBefore(events, videoTime, events.length - 1, 1.5);
    return { x: before.x, y: before.y, lastClickEvt: lastClick };
  }

  const after = events[afterIdx];
  const span = after.t - before.t;

  let x: number;
  let y: number;
  if (span <= 0) {
    x = after.x;
    y = after.y;
  } else {
    const t = (videoTime - before.t) / span;
    // Ease-in-out cubic: 3t²-2t³
    const et = t * t * (3 - 2 * t);
    x = before.x + (after.x - before.x) * et;
    y = before.y + (after.y - before.y) * et;
  }

  const lastClick = findLastClickBefore(events, videoTime, afterIdx - 1, 1.5);
  return { x, y, lastClickEvt: lastClick };
}

function findLastClickBefore(
  events: CursorEvent[],
  videoTime: number,
  fromIdx: number,
  windowSecs: number
): CursorEvent | null {
  for (let i = fromIdx; i >= 0; i--) {
    if (events[i].click) {
      if (videoTime - events[i].t <= windowSecs) return events[i];
      break;
    }
  }
  // Also check upcoming click within 0.3s
  for (let i = fromIdx + 1; i < events.length; i++) {
    if (events[i].click && events[i].t - videoTime < 0.3) return events[i];
    if (events[i].t - videoTime > 0.3) break;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Zoom level calculator
// ---------------------------------------------------------------------------

export interface ZoomConfig {
  /** Scale factor when cursor is hovering (slight zoom) */
  hoverScale: number;
  /** Scale factor when a click is active (tight zoom) */
  clickScale: number;
  /** Spring stiffness for zoom animation */
  springStiffness: number;
  /** Spring damping for zoom animation */
  springDamping: number;
}

export const DEFAULT_ZOOM_CONFIG: ZoomConfig = {
  hoverScale: 1.18,
  clickScale: 1.65,
  springStiffness: 160,
  springDamping: 26,
};

export function resolveZoomScale(
  focal: ZoomFocal,
  config: ZoomConfig = DEFAULT_ZOOM_CONFIG
): number {
  if (!focal.active) return 1;
  return focal.level === "click" ? config.clickScale : config.hoverScale;
}

// ---------------------------------------------------------------------------
// Recording region detection
// ---------------------------------------------------------------------------

/**
 * Build a RecordingRegion from a MediaStreamTrack's settings.
 *
 * On most platforms getSettings() returns physical pixel dimensions.
 * We divide by DPR to convert to logical (CSS) pixels — this keeps the
 * region coordinates consistent with DOM event coordinates (e.screenX/Y)
 * and Electron's screen API (screen.getCursorScreenPoint).
 *
 * Falls back to window.screen dimensions (already in logical px) if the
 * track doesn't expose width/height.
 */
export function getRecordingRegionFromTrack(track: MediaStreamTrack): RecordingRegion {
  const settings = track.getSettings() as MediaTrackSettings & {
    displaySurface?: string;
  };
  const dpr = getDevicePixelRatio();

  const logicalWidth = settings.width != null
    ? Math.round(settings.width / dpr)
    : window.screen.width;

  const logicalHeight = settings.height != null
    ? Math.round(settings.height / dpr)
    : window.screen.height;

  return {
    x: 0,
    y: 0,
    width: logicalWidth > 0 ? logicalWidth : window.screen.width,
    height: logicalHeight > 0 ? logicalHeight : window.screen.height,
  };
}
