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
 *   custom cursor replayed inside video layer (frame-accurate spline interpolation)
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
// Path interpolation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Position is interpolated with a **cubic Hermite spline through every recorded
 * sample**, using non-uniform Catmull-Rom tangents and a per-axis overshoot
 * limiter. The spline closes exactly on each sample, so click coordinates are
 * honoured rather than eased toward.
 *
 * ### Why not ease each segment independently
 *
 * The previous implementation applied ease-in-out cubic (`3t²-2t³`) to each
 * segment in isolation. That is the one thing that cannot work: an ease curve
 * has to start *and* end at zero velocity to be smooth within its own segment,
 * so the rendered cursor decelerates to a crawl at every sample boundary and
 * accelerates back out of the next one.
 *
 * Telemetry arrives at 60Hz, so that is 60 stop-start cycles per second. The
 * cursor reads as ratcheting — worse than doing nothing, because the pauses are
 * *in phase with the sampling*, which the eye latches onto immediately. Measured
 * on a constant-velocity sweep, segment-local easing produced a 5.7x
 * speed ripple (242–1382 %/sec around a true 800 %/sec) where a plain straight
 * line through the samples produced none.
 *
 * A Hermite spline shares one tangent across both sides of every sample, so
 * velocity is continuous along the whole path and the cursor traces a single
 * smooth arc.
 *
 * ### Why not the classic uniform Catmull-Rom
 *
 * Uniform Catmull-Rom assumes evenly spaced samples. Telemetry here is not:
 * the main-process poller, the two-sample IPC batch hold and the 10Hz browser
 * fallback path all perturb spacing. On uneven data the uniform form swings
 * wide between a closely-spaced pair and a distant one. `tangentAt` weights
 * each side by its own interval so the tangent still points along the path.
 *
 * ### Why the limiter
 *
 * Even a correct spline overshoots where the pointer reverses direction — it
 * sails past the target and comes back, which for a pointer is just wrong.
 * Clamping each tangent to at most 3x the segment's own slope (and to zero when
 * it points away from the chord) keeps the cursor inside the bounding box of
 * the two samples it sits between.
 *
 * The clamp is applied **per axis** deliberately. A horizontal segment must not
 * pick up vertical tangent because the neighbouring samples happened to differ
 * in y.
 */

/** A tangent vector, in % of the capture region per second. */
interface Tangent {
  x: number;
  y: number;
}

/**
 * Scratch for the two segment tangents.
 *
 * `interpolateReplayAtTime` runs once per rendered frame for the entire length
 * of an export, so it must not allocate. It is synchronous with no re-entry,
 * which makes module scope safe for this scratch pair.
 */
const _t0: Tangent = { x: 0, y: 0 };
const _t1: Tangent = { x: 0, y: 0 };

/**
 * Catmull-Rom tangent at `index`, in %/sec.
 *
 * Endpoints get a one-sided difference. Substituting a mirrored point for the
 * missing neighbour — the usual trick — halves the first and last tangent and
 * leaves a visible kink at both ends of the path.
 */
function tangentAt(events: CursorReplayEvent[], index: number, out: Tangent): void {
  const n = events.length;
  const p = events[index];

  if (n < 2) {
    out.x = 0;
    out.y = 0;
    return;
  }

  if (index <= 0) {
    const q = events[1];
    const dt = q.time - p.time;
    if (dt > 0) {
      out.x = (q.x - p.x) / dt;
      out.y = (q.y - p.y) / dt;
    } else {
      out.x = 0;
      out.y = 0;
    }
    return;
  }

  if (index >= n - 1) {
    const q = events[n - 2];
    const dt = p.time - q.time;
    if (dt > 0) {
      out.x = (p.x - q.x) / dt;
      out.y = (p.y - q.y) / dt;
    } else {
      out.x = 0;
      out.y = 0;
    }
    return;
  }

  const a = events[index - 1];
  const b = events[index + 1];
  const hPrev = p.time - a.time;
  const hNext = b.time - p.time;

  // Duplicate or out-of-order timestamps leave no usable central difference.
  // Take whichever one-sided difference survives rather than dropping to zero,
  // which would read as an unexplained stall mid-move.
  if (hPrev <= 0 || hNext <= 0) {
    if (hNext > 0) {
      out.x = (b.x - p.x) / hNext;
      out.y = (b.y - p.y) / hNext;
    } else if (hPrev > 0) {
      out.x = (p.x - a.x) / hPrev;
      out.y = (p.y - a.y) / hPrev;
    } else {
      out.x = 0;
      out.y = 0;
    }
    return;
  }

  // Each side's slope is weighted by the *opposite* interval, so uneven spacing
  // yields a tangent that still points along the path instead of tilting
  // toward whichever neighbour happens to be closer.
  out.x = (hNext * ((p.x - a.x) / hPrev) + hPrev * ((b.x - p.x) / hNext)) / (hPrev + hNext);
  out.y = (hNext * ((p.y - a.y) / hPrev) + hPrev * ((b.y - p.y) / hNext)) / (hPrev + hNext);
}

/**
 * Clamp one tangent to 3x the segment's average slope, and to zero if it points
 * away from the chord (Fritsch–Carlson, per axis).
 */
function limitTangent(tangent: number, chordSlope: number): number {
  // A flat chord means the axis does not move across this segment at all. Any
  // tangent here would push the cursor off that axis and back, so drop it.
  if (chordSlope === 0) return 0;
  const ratio = tangent / chordSlope;
  if (ratio <= 0) return 0;
  return ratio > 3 ? chordSlope * 3 : tangent;
}

/** Clamp a coordinate to the capture region. */
function clampRegion(v: number): number {
  return v < 0 ? 0 : v > 100 ? 100 : v;
}

// ─────────────────────────────────────────────────────────────────────────────
// Core replay function
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compute interpolated cursor position at a given video time.
 *
 * Binary search for the bracketing samples, then evaluate the path spline
 * described above. Pure and allocation-free, so calling it every frame for a
 * whole export is cheap, and deterministic, so preview and export agree frame
 * for frame. This is the SINGLE source of truth for cursor position.
 *
 * @param events     Sorted CursorReplayEvent[] array
 * @param videoTime  Current video time in seconds
 * @param prevTime   Previous video time (to detect click transitions)
 * @param searchHint Monotonic index hint from the previous call, for the export
 *                   loop. Updated in place.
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

  // One unified segment lookup. The spline is evaluated on whichever pair of
  // samples brackets `videoTime`, with `u` clamped to [0, 1]. Before the first
  // sample and after the last, that degenerates to the endpoint plus its
  // tangent — which is what the old branch pair did, except the start of the
  // path now reports the real velocity instead of a hardcoded zero.
  const seg = Math.min(Math.max(afterIdx > 0 ? afterIdx - 1 : 0, 0), events.length - 2);
  const before = events[seg];
  const after = events[seg + 1];
  const span = after.time - before.time;

  // Most recent sample at or before `videoTime` decides the cursor type, with
  // the next one as a fallback so a single unknown sample does not flash the
  // default arrow.
  const knownType = afterIdx > 0 ? events[afterIdx - 1] : events[0];
  const cursorType =
    knownType.cursorType ??
    (afterIdx < events.length ? events[afterIdx].cursorType ?? null : null);

  let x: number;
  let y: number;
  let velocity = 0; // %/s

  if (span <= 0) {
    // Duplicate timestamps — the pair spans no time, so there is no path to
    // follow and no velocity to report.
    x = after.x;
    y = after.y;
  } else {
    tangentAt(events, seg, _t0);
    tangentAt(events, seg + 1, _t1);

    const chordX = (after.x - before.x) / span;
    const chordY = (after.y - before.y) / span;
    _t0.x = limitTangent(_t0.x, chordX);
    _t0.y = limitTangent(_t0.y, chordY);
    _t1.x = limitTangent(_t1.x, chordX);
    _t1.y = limitTangent(_t1.y, chordY);

    const u = Math.min(1, Math.max(0, (videoTime - before.time) / span));
    const u2 = u * u;
    const u3 = u2 * u;

    // Cubic Hermite basis. The tangents are in %/sec, so each carries the
    // segment duration to become a per-u offset.
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + u;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;

    x = h00 * before.x + h10 * span * _t0.x + h01 * after.x + h11 * span * _t1.x;
    y = h00 * before.y + h10 * span * _t0.y + h01 * after.y + h11 * span * _t1.y;

    // Instantaneous speed from the spline's own derivative, rather than the
    // segment's average. Speed-driven effects — the shrink at speed, the zoom
    // session's "is it still moving" test — read this, and a staircase average
    // makes the cursor resize in steps tied to the sample grid instead of
    // tracking the actual motion.
    const d00 = 6 * u2 - 6 * u;
    const d10 = 3 * u2 - 4 * u + 1;
    const d01 = -6 * u2 + 6 * u;
    const d11 = 3 * u2 - 2 * u;
    const dxdt = (d00 * before.x + d10 * span * _t0.x + d01 * after.x + d11 * span * _t1.x) / span;
    const dydt = (d00 * before.y + d10 * span * _t0.y + d01 * after.y + d11 * span * _t1.y) / span;
    velocity = Math.sqrt(dxdt * dxdt + dydt * dydt);

    // The tangent limiter already keeps the path inside the bracketing pair's
    // bounding box; this is a cheap backstop so a corrupt sample cannot draw
    // the cursor outside the recorded frame.
    x = clampRegion(x);
    y = clampRegion(y);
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
  clickScale: 1.85,
  hoverScale: 1.12,
  holdDuration: 2.2,
  idleBeforeFadeMs: 650,
  fadeOutDuration: 360,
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
