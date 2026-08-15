import { clamp, criticallyDampedSpring } from "@/motion/mathUtils";
import type { ZoomEngineConfig, AutoZoomPhase, AutoZoomControllerState } from "./types";

/**
 * Spring stiffness scales, tuned so the config sliders map onto pleasant
 * camera settle times:
 *   - panSpeed 0.12 (default)  → ~0.7s settle (responsive but smooth)
 *   - zoomSpeed 0.06 (default) → ~1.1s settle (slow, cinematic push-in)
 * Higher speed → stiffer spring → quicker settle.
 */
const PAN_STIFFNESS_SCALE = 383;
// Zoom should settle in step with the pan. A slower zoom spring makes the
// camera keep chasing a target that has already arrived, which reads as
// laggy on small cursor movements and makes focus changes feel disconnected.
const ZOOM_STIFFNESS_SCALE = 480;

/**
 * How long the focused phase holds the cursor still before the camera eases
 * back to full-screen. Long enough for the ~1.1s cinematic push-in to fully
 * settle and hold before returning, so a hover reads as a deliberate focus
 * instead of a faint pulse.
 */
const FOCUS_HOLD_MS = 2000;

function clampViewport(viewport: number, screenSize: number, zoom: number): number {
  if (zoom <= 1) return 0;
  const viewSize = screenSize / zoom;
  return Math.max(0, Math.min(viewport, Math.max(0, screenSize - viewSize)));
}

function calculateTargetViewport(
  cursorX: number,
  cursorY: number,
  screenW: number,
  screenH: number,
  zoomLevel: number,
  bias: number,
): { x: number; y: number; w: number; h: number } {
  const viewportW = screenW / zoomLevel;
  const viewportH = screenH / zoomLevel;

  let targetX = cursorX - viewportW * bias;
  let targetY = cursorY - viewportH * bias;

  targetX = clamp(targetX, 0, screenW - viewportW);
  targetY = clamp(targetY, 0, screenH - viewportH);

  return { x: targetX, y: targetY, w: viewportW, h: viewportH };
}

function detectElementType(
  cursorX: number,
  cursorY: number,
  _screenW: number,
  _screenH: number,
): { targetZoom: number; elementType: string } | null {
  if (typeof document === "undefined" || typeof document.elementFromPoint !== "function") {
    return null;
  }

  const el = document.elementFromPoint(cursorX, cursorY);
  if (!el) return null;

  const tag = el.tagName?.toLowerCase() ?? "";
  const rect = el.getBoundingClientRect?.() ?? null;
  if (!rect || rect.width === 0 || rect.height === 0) return null;

  const isTextInput =
    tag === "input" || tag === "textarea" || (el as HTMLElement).isContentEditable;
  if (isTextInput) return { targetZoom: 1.5, elementType: "text-input" };

  const maxDim = Math.max(rect.width, rect.height);
  if (maxDim < 60) return { targetZoom: 1.8, elementType: "small-element" };
  if (maxDim > 300) return { targetZoom: 1.2, elementType: "large-ui" };

  return { targetZoom: 1.4, elementType: "default" };
}

export function createAutoZoomState(): AutoZoomControllerState {
  return {
    phase: "idle",
    viewportX: 0,
    viewportY: 0,
    zoom: 1.0,
    targetX: 0,
    targetY: 0,
    targetZoom: 1.0,
    focusOriginX: 0,
    focusOriginY: 0,
    lastMoveTime: -Infinity,
    focusEntryTime: -Infinity,
    idleTimer: 0,
    cursorVelocity: 0,
    prevCursorX: 0,
    prevCursorY: 0,
    rapidMovementActive: false,
    rapidMovementEndTime: -Infinity,
    zoomVelocity: 0,
    panVelocityX: 0,
    panVelocityY: 0,
    lastFrameTime: -1,
  };
}

export function updateAutoZoom(
  state: AutoZoomControllerState,
  cursorX: number,
  cursorY: number,
  screenW: number,
  screenH: number,
  now: number,
  isMouseDown: boolean,
  config: ZoomEngineConfig,
): AutoZoomControllerState {
  const next = { ...state };

  // ── Framerate-independent time step ───────────────────────────────────
  const dt = state.lastFrameTime < 0
    ? 1 / 60
    : Math.min(0.05, Math.max(0, (now - state.lastFrameTime) / 1000));
  next.lastFrameTime = now;

  const dx = cursorX - state.prevCursorX;
  const dy = cursorY - state.prevCursorY;
  const pixelDist = Math.hypot(dx, dy);
  next.prevCursorX = cursorX;
  next.prevCursorY = cursorY;
  next.cursorVelocity = dt > 0 ? pixelDist / dt : 0;

  // ── Cold-start guard: ignore initialization jump from (0,0) ────────
  const isColdStart = state.prevCursorX === 0 && state.prevCursorY === 0 && cursorX > 0 && cursorY > 0;

  // ── Phase transitions ────────────────────────────────────────────────
  const rapidCooldownElapsed = now - state.rapidMovementEndTime > config.rapidMovementCooldown;
  const isRapid = next.cursorVelocity > config.rapidVelocityThreshold && !isColdStart;

  if (isRapid) {
    next.rapidMovementActive = true;
  } else if (state.rapidMovementActive) {
    next.rapidMovementActive = false;
    next.rapidMovementEndTime = now;
  }

  const movedSignificantly = pixelDist > config.minMovementThreshold;
  const movedFromFocus =
    state.phase === "focused" &&
    Math.hypot(cursorX - state.focusOriginX, cursorY - state.focusOriginY) > config.focusExitDistance;

  if (movedSignificantly) {
    next.idleTimer = 0;
    next.lastMoveTime = now;
  } else {
    // Accumulate real idle time (dt-based) so focusDelay/idleDelay behave as
    // milliseconds instead of counting whole focusDelay units per frame.
    next.idleTimer = state.idleTimer + dt * 1000;
  }

  let nextPhase: AutoZoomPhase = state.phase;

  if (state.phase === "idle" && movedSignificantly) {
    nextPhase = "tracking";
  } else if (
    state.phase === "tracking" &&
    next.idleTimer >= config.focusDelay &&
    !next.rapidMovementActive &&
    rapidCooldownElapsed
  ) {
    nextPhase = "focused";
    next.focusOriginX = cursorX;
    next.focusOriginY = cursorY;
    next.focusEntryTime = now;
  } else if (state.phase === "focused" && (movedFromFocus || isRapid)) {
    nextPhase = "tracking";
  }

  // Any → Idle after idleDelay of no movement. The focused phase holds longer
  // (focusDelay + FOCUS_HOLD_MS) so the cinematic push-in settles and holds
  // before the camera eases back out.
  const idleThreshold = nextPhase === "focused"
    ? config.focusDelay + FOCUS_HOLD_MS
    : config.idleDelay;
  if (next.idleTimer >= idleThreshold) {
    nextPhase = "idle";
  }

  next.phase = nextPhase;

  // ── Context-aware zoom ────────────────────────────────────────────────
  let baseTargetZoom: number;
  let focusTargetZoom: number;

  switch (nextPhase) {
    case "idle":
      baseTargetZoom = config.baseZoom;
      focusTargetZoom = config.baseZoom;
      break;
    case "tracking":
      baseTargetZoom = config.baseZoom;
      focusTargetZoom = config.baseZoom;
      // While tracking, zoom stays flat at baseZoom
      // unless we're transitioning from focused (smooth ramp down)
      break;
    case "focused": {
      // Use context-aware zoom when element detection is available,
      // otherwise default to the configured focusZoom.
      const detected = detectElementType(cursorX, cursorY, screenW, screenH);
      if (detected && detected.targetZoom > config.baseZoom) {
        baseTargetZoom = detected.targetZoom;
        focusTargetZoom = clamp(detected.targetZoom, config.baseZoom, config.focusZoom * 1.2);
      } else {
        baseTargetZoom = config.focusZoom;
        focusTargetZoom = config.focusZoom;
      }
      break;
    }
    default:
      baseTargetZoom = config.baseZoom;
      focusTargetZoom = config.baseZoom;
  }

  // In tracking, stay at base zoom
  if (nextPhase === "tracking") {
    next.targetZoom = config.baseZoom;
  } else {
    next.targetZoom = nextPhase === "idle" ? config.baseZoom : focusTargetZoom;
  }

  // ── Click impulse ─────────────────────────────────────────────────────
  if (isMouseDown && nextPhase !== "idle") {
    next.targetZoom += config.clickBoost;
  }

  // ── Calculate focus target viewport ──────────────────────────────────
  // On the way back to idle the viewport is framed around the last focus
  // point at the *current* zoom, so the camera dollys out around that point
  // instead of sliding to the corner before the zoom finishes descending.
  if (nextPhase === "idle") {
    const z = Math.max(1, state.zoom);
    const target = calculateTargetViewport(next.focusOriginX, next.focusOriginY, screenW, screenH, z, config.cursorBias);
    next.targetX = target.x;
    next.targetY = target.y;
  } else {
    // Once focus begins, keep the camera anchored to the point that caused the
    // focus. Following every small cursor movement while the zoom is settling
    // creates a visible arc and makes the focus feel slippery. The explicit
    // exit distance above is what decides when the camera should follow again.
    const anchorX = nextPhase === "focused" ? next.focusOriginX : cursorX;
    const anchorY = nextPhase === "focused" ? next.focusOriginY : cursorY;
    const effectiveZoom = next.targetZoom;
    const target = calculateTargetViewport(anchorX, anchorY, screenW, screenH, effectiveZoom, config.cursorBias);
    next.targetX = target.x;
    next.targetY = target.y;
  }

  // ── Edge padding: prevent cursor from hugging screen edges ──────────
  const padX = screenW * config.edgePadding;
  const padY = screenH * config.edgePadding;
  const edgeCursorX = nextPhase === "focused" ? next.focusOriginX : cursorX;
  const edgeCursorY = nextPhase === "focused" ? next.focusOriginY : cursorY;
  if (edgeCursorX < padX && nextPhase !== "idle") {
    next.targetX = Math.max(0, next.targetX - (padX - edgeCursorX) * 0.5);
  }
  if (edgeCursorX > screenW - padX && nextPhase !== "idle") {
    next.targetX = Math.min(next.targetX + (edgeCursorX - (screenW - padX)) * 0.5, screenW - screenW / next.targetZoom);
  }
  if (edgeCursorY < padY && nextPhase !== "idle") {
    next.targetY = Math.max(0, next.targetY - (padY - edgeCursorY) * 0.5);
  }
  if (edgeCursorY > screenH - padY && nextPhase !== "idle") {
    next.targetY = Math.min(next.targetY + (edgeCursorY - (screenH - padY)) * 0.5, screenH - screenH / next.targetZoom);
  }

  // ── Rapid movement: freeze zoom, faster panning ─────────────────────
  // Zoom is held in place while the cursor is tearing across the screen so the
  // frame never churns; the pan spring is stiffened so the camera keeps up.
  const effectivePanSpeed = next.rapidMovementActive
    ? config.panSpeed * config.rapidPanMultiplier
    : config.panSpeed;
  const zoomTarget = next.rapidMovementActive ? state.zoom : next.targetZoom;
  const panOmega = Math.sqrt(PAN_STIFFNESS_SCALE * effectivePanSpeed);
  const zoomOmega = Math.sqrt(ZOOM_STIFFNESS_SCALE * config.zoomSpeed);

  // ── Smooth spring interpolation ─────────────────────────────────────
  // Critically-damped springs give an ease-in/ease-out "camera dolly" for both
  // the pan and the zoom: motion starts at rest, glides, and decelerates gently
  // into focus — no snapping, no overshoot, no exponential jerk.
  const panX = criticallyDampedSpring(state.viewportX, next.targetX, state.panVelocityX, panOmega, dt);
  next.viewportX = panX.value;
  next.panVelocityX = panX.velocity;

  const panY = criticallyDampedSpring(state.viewportY, next.targetY, state.panVelocityY, panOmega, dt);
  next.viewportY = panY.value;
  next.panVelocityY = panY.velocity;

  const zoom = criticallyDampedSpring(state.zoom, zoomTarget, state.zoomVelocity, zoomOmega, dt);
  next.zoom = zoom.value;
  next.zoomVelocity = zoom.velocity;

  // ── Clamp viewport to screen bounds ──────────────────────────────────
  next.viewportX = clampViewport(next.viewportX, screenW, next.zoom);
  next.viewportY = clampViewport(next.viewportY, screenH, next.zoom);

  if (next.zoom <= 1.001) {
    next.zoom = 1;
    next.viewportX = 0;
    next.viewportY = 0;
    next.zoomVelocity = 0;
    next.panVelocityX = 0;
    next.panVelocityY = 0;
  }

  return next;
}

export function getTargetViewportForCursor(
  cursorX: number,
  cursorY: number,
  screenW: number,
  screenH: number,
  zoomLevel: number,
  config: ZoomEngineConfig,
): { x: number; y: number; w: number; h: number } {
  return calculateTargetViewport(cursorX, cursorY, screenW, screenH, zoomLevel, config.cursorBias);
}
