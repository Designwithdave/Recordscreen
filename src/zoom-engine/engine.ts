import { DEFAULT_ZOOM_CONFIG, type ZoomEngineConfig, type ZoomEngineState, type ZoomPresetId } from "./types";
import { createAutoZoomState, updateAutoZoom } from "./AutoZoomController";
import { criticallyDampedSpring } from "@/motion/mathUtils";

/**
 * Clamps a viewport origin so the visible slice never leaves the capture bounds.
 * Any viewport is returned as 0 while zoom is at or below 1 (full-screen).
 */
export function clampViewport(viewport: number, screenSize: number, zoom: number): number {
  if (zoom <= 1) return 0;
  const viewSize = screenSize / zoom;
  return Math.max(0, Math.min(viewport, Math.max(0, screenSize - viewSize)));
}

/**
 * Computes the viewport origin that centers on a cursor position at a given zoom,
 * clamped to stay inside the capture bounds.
 */
export function viewportForCursor(cursor: number, screenSize: number, zoom: number): number {
  return clampViewport(cursor - screenSize / zoom / 2, screenSize, zoom);
}

/**
 * Linear interpolation toward a target, framerate-independent via `factor` per second.
 */
export function lerp(current: number, target: number, factor: number, deltaTime: number): number {
  return current + (target - current) * Math.min(1, factor * Math.max(0, deltaTime));
}

/**
 * One integration step of a damped spring. `deltaTime` is clamped to `[0, 0.05]`
 * to keep the system stable under large frame hitches.
 */
export function spring(current: number, target: number, velocity: number, tension: number, friction: number, deltaTime: number) {
  const dt = Math.min(0.05, Math.max(0, deltaTime));
  const nextVelocity = velocity + (target - current) * tension * dt - velocity * friction * dt;
  return { value: current + nextVelocity * dt, velocity: nextVelocity };
}

/**
 * Maps a cursor position into a `cells × cells` grid index, clamped to the grid.
 */
export function gridCellForCursor(cursor: number, screenSize: number, cells: number): number {
  if (screenSize <= 0) return Math.floor((cells - 1) / 2);
  return Math.max(0, Math.min(cells - 1, Math.floor((cursor / screenSize) * cells)));
}

/**
 * Creates a fresh, restful {@link ZoomEngineState} for a given preset.
 */
export function createZoomEngineState(preset: ZoomPresetId = "auto"): ZoomEngineState {
  return {
    viewportX: 0, viewportY: 0, zoom: 1,
    targetViewportX: 0, targetViewportY: 0, targetZoom: 1,
    cursorScreenX: 0, cursorScreenY: 0,
    isMouseDown: false,
    isManualHotkeyPressed: false,
    lastClickTime: -Infinity,
    previousClickTime: -Infinity,
    activePreset: preset,
    deltaTime: 1 / 60,
    velocityX: 0, velocityY: 0,
    currentGridCell: { x: 1, y: 1 },
    isPanning: false,
    cursorVelocity: 0,
    idleTimer: 0,
    prevCursorScreenX: 0,
    prevCursorScreenY: 0,
    zoomVelocity: 0,
    lastFrameTime: -1,
    autoZoomState: createAutoZoomState(),
  };
}

/**
 * Advances the zoom engine by one frame. Pure and deterministic given the same
 * inputs, so it is safe to call from a render loop, a timer, or a test.
 */
export function updateZoomEngine(state: ZoomEngineState, screenWidth: number, screenHeight: number, now: number, config: ZoomEngineConfig = DEFAULT_ZOOM_CONFIG): ZoomEngineState {
  const next = { ...state };
  const preset = state.activePreset;

  // ── Framerate-independent time step ───────────────────────────────────
  const dt = state.lastFrameTime < 0
    ? 1 / 60
    : Math.min(0.05, Math.max(0, (now - state.lastFrameTime) / 1000));
  next.lastFrameTime = now;
  next.deltaTime = dt;

  next.cursorVelocity = Math.hypot(state.cursorScreenX - state.prevCursorScreenX, state.cursorScreenY - state.prevCursorScreenY);
  next.prevCursorScreenX = state.cursorScreenX;
  next.prevCursorScreenY = state.cursorScreenY;
  next.idleTimer = next.cursorVelocity < config.idleVelocityThreshold ? state.idleTimer + state.deltaTime * 1000 : 0;
  const isIdle = next.idleTimer > config.idleFreezeMs;

  const clickAge = now - state.lastClickTime;
  const isDoubleClick = state.previousClickTime > -Infinity && (state.lastClickTime - state.previousClickTime) <= config.doubleClickWindowMs && clickAge <= config.doubleClickDurationMs;
  const centerOnCursor = (zoom: number) => { next.targetViewportX = viewportForCursor(state.cursorScreenX, screenWidth, zoom); next.targetViewportY = viewportForCursor(state.cursorScreenY, screenHeight, zoom); };

  if (preset === "off") { next.targetZoom = 1; next.targetViewportX = 0; next.targetViewportY = 0; }
  else if (preset === "focus-click") { next.targetZoom = isDoubleClick ? config.doubleClickZoom : clickAge < 600 ? config.clickZoom : 1; if (clickAge < 900) centerOnCursor(next.targetZoom); }
  else if (preset === "spotlight") { next.targetZoom = 1; next.targetViewportX = 0; next.targetViewportY = 0; }
  else if (preset === "cinematic-pan") {
    const gridX = gridCellForCursor(state.cursorScreenX, screenWidth, 3);
    const gridY = gridCellForCursor(state.cursorScreenY, screenHeight, 3);
    const cellChanged = gridX !== state.currentGridCell.x || gridY !== state.currentGridCell.y;
    next.currentGridCell = { x: gridX, y: gridY };
    next.targetZoom = config.cinematicPanZoom;
    next.targetViewportX = viewportForCursor((gridX + 0.5) * (screenWidth / 3), screenWidth, next.targetZoom);
    next.targetViewportY = viewportForCursor((gridY + 0.5) * (screenHeight / 3), screenHeight, next.targetZoom);
    next.isPanning = cellChanged || Math.abs(next.viewportX - next.targetViewportX) > 1 || Math.abs(next.viewportY - next.targetViewportY) > 1;
  }
  else if (preset === "manual") { next.targetZoom = state.isManualHotkeyPressed ? 2 : 1; centerOnCursor(next.targetZoom); }

  if (preset === "auto") {
    const az = updateAutoZoom(
      state.autoZoomState,
      state.cursorScreenX,
      state.cursorScreenY,
      screenWidth,
      screenHeight,
      now,
      state.isMouseDown,
      config,
    );
    next.autoZoomState = az;
    next.viewportX = az.viewportX;
    next.viewportY = az.viewportY;
    next.zoom = az.zoom;
    next.targetViewportX = az.targetX;
    next.targetViewportY = az.targetY;
    next.targetZoom = az.targetZoom;
    next.cursorVelocity = az.cursorVelocity;
    next.idleTimer = az.idleTimer;
    next.velocityX = 0;
    next.velocityY = 0;
  } else {
    // Non-auto presets animate toward their target with a critically-damped
    // spring so zooms and pans ease in and out instead of chasing exponentially.
    const omega = preset === "cinematic-pan" ? 6 : 10;
    const panX = criticallyDampedSpring(state.viewportX, next.targetViewportX, state.velocityX, omega, dt);
    next.viewportX = panX.value;
    next.velocityX = panX.velocity;
    const panY = criticallyDampedSpring(state.viewportY, next.targetViewportY, state.velocityY, omega, dt);
    next.viewportY = panY.value;
    next.velocityY = panY.velocity;
    const zoom = criticallyDampedSpring(state.zoom, next.targetZoom, state.zoomVelocity, omega, dt);
    next.zoom = zoom.value;
    next.zoomVelocity = zoom.velocity;
  }
  next.viewportX = clampViewport(next.viewportX, screenWidth, next.zoom);
  next.viewportY = clampViewport(next.viewportY, screenHeight, next.zoom);
  if (next.zoom <= 1.001) { next.zoom = 1; next.viewportX = 0; next.viewportY = 0; next.zoomVelocity = 0; next.velocityX = 0; next.velocityY = 0; }
  return next;
}
