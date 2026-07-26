/**
 * cursorReplay.ts
 *
 * Event-driven cursor replay engine.
 *
 * Architecture:
 *   OS cursor → hidden (pointer-events isolated, CSS cursor:none + pointer capture)
 *              ↓
 *   movement + click events captured as CursorReplayEvent[]
 *              ↓
 *   custom cursor replayed inside video layer (frame-accurate cubic interpolation)
 *              ↓
 *   click events trigger zoom deterministically (preview == export)
 *
 * Windows-specific hardening:
 *  - Pointer capture prevents event loss on rapid movement
 *  - pointermove / pointerdown used instead of mousemove / click
 *    (normalises touch, pen, and mouse across Windows browsers)
 *  - Zoom trigger is ref-gated so stale closure never suppresses it
 *  - ClickZoomTrigger.triggeredAt is frozen at fire time — never mutated in replay loop
 *  - Stable trigger cache: same click event returns same object reference (no rAF flicker)
 */

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/** A single cursor event in the replay stream */
export interface CursorReplayEvent {
  /** Time in seconds from recording start */
  time: number;
  /** X position as % of recording region [0–100] */
  x: number;
  /** Y position as % of recording region [0–100] */
  y: number;
  /** "move" for position-only, "click" for pointer-down events */
  type: "move" | "click";
  /** Which button was pressed (only for "click" type) */
  button?: "left" | "right";
  /** Cursor type at this moment (e.g., "default", "pointer", "text") */
  cursorType?: string;
}

/** Zoom trigger state produced by a click event */
export interface ClickZoomTrigger {
  /** Center X of zoom as % [0–100] */
  centerX: number;
  /** Center Y of zoom as % [0–100] */
  centerY: number;
  /** When this trigger was created (ms) */
  triggeredAt: number;
  /** Source event time in the video */
  eventTime: number;
}

/** Replay cursor state at a given playback time */
export interface ReplayCursorState {
  /** Cursor X as % [0–100] */
  x: number;
  /** Cursor Y as % [0–100] */
  y: number;
  /** Active click zoom trigger, if any */
  activeZoom: ClickZoomTrigger | null;
  /** Whether a click just fired at this exact tick */
  clickFired: boolean;
  /** The click event that fired (if clickFired) */
  clickEvent: CursorReplayEvent | null;
  /** Estimated cursor velocity in %/s (for session extension decisions) */
  velocity: number;
  /** Cursor type at this moment */
  cursorType: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Interaction state machine
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Discrete states for the cursor interaction inside the video canvas.
 * Prevents hover / click / zoom from fighting each other (critical on Windows).
 *
 *  idle          → pointer enters canvas           → hovering
 *  hovering      → pointer leaves canvas           → idle
 *  hovering      → pointer locked (capture set)    → cursorLocked
 *  cursorLocked  → pointerdown fires               → zoomArmed
 *  zoomArmed     → zoom animation starts           → zoomTriggered
 *  zoomTriggered → keyframe committed              → keyframeCommitted
 *  keyframeCommitted → hold expires               → hovering
 *  any           → pointer capture released        → hovering (or idle)
 */
export type CursorInteractionState =
  | "idle"
  | "hovering"
  | "cursorLocked"
  | "zoomArmed"
  | "zoomTriggered"
  | "keyframeCommitted";

// ─────────────────────────────────────────────────────────────────────────────
// Stable trigger cache
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Caches the last fired ClickZoomTrigger by eventTime so the replay loop
 * never re-creates the same trigger object on every rAF tick.
 *
 * Windows fix: prevents React AnimatePresence from treating every tick as a
 * new animation, which caused ripple flicker and missed zoom keyframes.
 */
const _triggerCache = new Map<number, ClickZoomTrigger>();

export function getOrCreateTrigger(
  x: number,
  y: number,
  eventTime: number
): ClickZoomTrigger {
  const existing = _triggerCache.get(eventTime);
  if (existing) return existing;
  const trigger: ClickZoomTrigger = {
    centerX: x,
    centerY: y,
    triggeredAt: Date.now(),
    eventTime,
  };
  _triggerCache.set(eventTime, trigger);
  // Limit cache size to prevent unbounded growth
  if (_triggerCache.size > 200) {
    const firstKey = _triggerCache.keys().next().value;
    if (firstKey !== undefined) _triggerCache.delete(firstKey);
  }
  return trigger;
}

/** Clear the trigger cache when a new recording session starts */
export function clearTriggerCache(): void {
  _triggerCache.clear();
}

// ─────────────────────────────────────────────────────────────────────────────
// Conversion helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Convert legacy CursorEvent[] to CursorReplayEvent[] */
export function legacyEventsToReplay(
  events: Array<{ t: number; x: number; y: number; click?: boolean; cursorType?: string }>
): CursorReplayEvent[] {
  return events.map((e) => ({
    time: e.t,
    x: e.x,
    y: e.y,
    type: e.click ? "click" : "move",
    button: e.click ? "left" : undefined,
    cursorType: e.cursorType,
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// Cubic interpolation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ease-in-out cubic: 3t²-2t³
 * Produces natural deceleration — identical in preview and export.
 */
function easeInOutCubic(t: number): number {
  return t * t * (3 - 2 * t);
}

// ─────────────────────────────────────────────────────────────────────────────
// Core replay function
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compute interpolated cursor position at a given video time.
 * Uses binary search + cubic interpolation for frame-accurate determinism.
 * This is the SINGLE source of truth for cursor position — same in preview and export.
 *
 * @param events   Sorted CursorReplayEvent[] array
 * @param videoTime Current video time in seconds
 * @param prevTime  Previous video time (to detect click transitions)
 * @returns ReplayCursorState
 */
export function interpolateReplayAtTime(
  events: CursorReplayEvent[],
  videoTime: number,
  prevTime: number = -1,
  searchHint?: { idx: number }
): ReplayCursorState {
  if (events.length === 0) {
    const synthX = 50 + Math.sin(videoTime * 0.3) * 5;
    const synthY = 50 + Math.cos(videoTime * 0.2) * 5;
    return { x: synthX, y: synthY, activeZoom: null, clickFired: false, clickEvent: null, velocity: 0, cursorType: null };
  }

  if (events.length === 1) {
    const e = events[0];
    return {
      x: e.x, y: e.y,
      activeZoom: null, clickFired: false, clickEvent: null, velocity: 0, cursorType: e.cursorType ?? null,
    };
  }

  let lo = searchHint ? searchHint.idx : 0;
  let hi = events.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].time <= videoTime) lo = mid + 1;
    else hi = mid;
  }

  const afterIdx = lo;
  if (searchHint) searchHint.idx = afterIdx;
  let x: number;
  let y: number;
  let velocity = 0; // %/s
  let cursorType: string | null = null;

  if (afterIdx === 0) {
    x = events[0].x;
    y = events[0].y;
    cursorType = events[0].cursorType ?? null;
  } else if (afterIdx >= events.length) {
    x = events[events.length - 1].x;
    y = events[events.length - 1].y;
    cursorType = events[events.length - 1].cursorType ?? null;
    // Compute velocity from last two events
    if (events.length >= 2) {
      const a = events[events.length - 2];
      const b = events[events.length - 1];
      const dt = b.time - a.time;
      if (dt > 0) {
        velocity = Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2) / dt;
      }
    }
  } else {
    const before = events[afterIdx - 1];
    const after = events[afterIdx];
    const span = after.time - before.time;
    if (span <= 0) {
      x = after.x;
      y = after.y;
      cursorType = after.cursorType ?? before.cursorType ?? null;
    } else {
      const t = (videoTime - before.time) / span;
      const et = easeInOutCubic(Math.max(0, Math.min(1, t)));
      x = before.x + (after.x - before.x) * et;
      y = before.y + (after.y - before.y) * et;
      // Instantaneous velocity estimate
      velocity = Math.sqrt((after.x - before.x) ** 2 + (after.y - before.y) ** 2) / span;
      // Use the "before" event's cursor type (most recent known type)
      cursorType = before.cursorType ?? after.cursorType ?? null;
    }
  }

  // Detect click events that fire between prevTime and videoTime
  // A "click fired" means the cursor just crossed a click event timestamp
  let clickFired = false;
  let clickEvent: CursorReplayEvent | null = null;
  let activeZoom: ClickZoomTrigger | null = null;

  // Scan backward for the most recent click within a generous session window.
  // The actual fade-out is handled by resolveClickZoomScale — here we just need
  // to surface the trigger so the scale resolver can decide when to end the session.
  // 8 seconds covers: holdDuration(2.5) + idleBeforeFade(0.8) + fadeOut(0.4) + margin
  const ZOOM_SESSION_WINDOW = 8.0;
  const scanFrom = afterIdx > 0 ? afterIdx - 1 : 0;
  for (let i = scanFrom; i >= 0; i--) {
    const evt = events[i];
    if (evt.type === "click") {
      const age = videoTime - evt.time;
      if (age >= 0 && age <= ZOOM_SESSION_WINDOW) {
        // Use stable trigger reference — never re-create on same eventTime
        activeZoom = getOrCreateTrigger(evt.x, evt.y, evt.time);
        // Check if it JUST fired (crossed the threshold since prevTime)
        if (prevTime < evt.time && videoTime >= evt.time) {
          clickFired = true;
          clickEvent = evt;
        }
        break;
      } else if (age > ZOOM_SESSION_WINDOW) {
        break;
      }
    }
  }

  // Pre-trigger: upcoming click within 0.1s window
  for (let i = afterIdx; i < events.length; i++) {
    if (events[i].type === "click" && events[i].time - videoTime < 0.1) {
      activeZoom = getOrCreateTrigger(events[i].x, events[i].y, events[i].time);
      break;
    }
    if (events[i].time - videoTime > 0.1) break;
  }

  return { x, y, activeZoom, clickFired, clickEvent, velocity, cursorType };
}

// ─────────────────────────────────────────────────────────────────────────────
// Click zoom scale calculator
// ─────────────────────────────────────────────────────────────────────────────

export interface ClickZoomConfig {
  /** Scale applied during active click zoom */
  clickScale: number;
  /** Scale applied during hover (between clicks) */
  hoverScale: number;
  /**
   * Duration in seconds the click zoom holds at full scale before checking idle.
   * This is the MINIMUM hold — the session extends on continued motion.
   */
  holdDuration: number;
  /**
   * Seconds of inactivity before the zoom begins fading out.
   * @default 0.8
   */
  idleBeforeFadeMs?: number;
  /**
   * Seconds of fade-out after idle threshold is reached.
   * @default 0.4
   */
  fadeOutDuration?: number;
}

export const DEFAULT_CLICK_ZOOM_CONFIG: ClickZoomConfig = {
  clickScale: 1.65,
  hoverScale: 1.18,
  holdDuration: 2.5,
  idleBeforeFadeMs: 800,
  fadeOutDuration: 400,
};

/**
 * Given the active zoom trigger, current video time, and cursor velocity,
 * compute the target zoom scale using a session model:
 *
 *   - While within holdDuration → full clickScale
 *   - While cursor is moving (velocity > threshold) → session extended, full scale
 *   - After idle for idleBeforeFadeMs → lerp scale down to hoverScale over fadeOutDuration
 *   - After full fade → hoverScale
 *
 * Used by the replay engine to drive the spring animation target.
 */
export function resolveClickZoomScale(
  activeZoom: ClickZoomTrigger | null,
  videoTime: number,
  config: ClickZoomConfig = DEFAULT_CLICK_ZOOM_CONFIG,
  cursorVelocity: number = 0
): number {
  if (!activeZoom) return config.hoverScale;
  const age = videoTime - activeZoom.eventTime;
  if (age < 0) return config.hoverScale;

  const idleBeforeFadeSecs = (config.idleBeforeFadeMs ?? 800) / 1000;
  const fadeOutSecs = (config.fadeOutDuration ?? 400) / 1000;
  const VELOCITY_THRESHOLD = 0.5; // %/s — below this is considered idle

  // Session extension: if cursor is still moving, keep zoom fully active
  const cursorIsMoving = cursorVelocity > VELOCITY_THRESHOLD;

  // Hold phase: always active during minimum hold period or while cursor moves
  if (age <= config.holdDuration || cursorIsMoving) {
    return config.clickScale;
  }

  // Idle time measured from end of holdDuration
  const idleTime = age - config.holdDuration;

  if (idleTime <= idleBeforeFadeSecs) {
    // Still within idle grace period — hold at full scale
    return config.clickScale;
  }

  // Fade-out phase
  const fadeProgress = Math.min(1, (idleTime - idleBeforeFadeSecs) / fadeOutSecs);
  const eased = fadeProgress * fadeProgress; // ease-in for natural feel
  return config.clickScale + (config.hoverScale - config.clickScale) * eased;
}
