/**
 * Cursor Input Events — cross-platform click and scroll capture
 *
 * ── Why this file exists ──────────────────────────────────────────────────
 * Cursor *position* has always been available everywhere: Electron's
 * `screen.getCursorScreenPoint()` works on all three platforms. Discrete input
 * did not. `windowsInputHook.ts` spawns a PowerShell child running a
 * `WH_MOUSE_LL` hook, and returns `null` on anything that is not win32 — so
 * macOS and Linux recordings were written with **zero** click and **zero** scroll
 * events.
 *
 * That is not a cosmetic gap. Clicks are the primary trigger for Smart Zoom
 * (`motionIntent: "approach_stop"` and the 1.65× keyframes), so on those
 * platforms the feature that most needs the cursor data had none of it.
 *
 * uIOhook already reports `mousedown`/`mouseup`/`wheel` on all three platforms,
 * with the coordinates the OS gave the hook and a timestamp taken at the event
 * rather than at poll time. So the native hook is now the preferred source and
 * the PowerShell hook is the fallback, chosen only when the native one is
 * unavailable.
 *
 * Only ONE source is ever attached. Running both would double every click.
 *
 * ── Event vs. position ─────────────────────────────────────────────────────
 * Like the Windows hook it replaces, this reports discrete events only. The
 * continuous position stream stays owned by `cursorTracker.ts`'s 60Hz poller,
 * which is what the compositor needs for frame-rate fidelity. A native hook
 * delivers mousemove at the mouse's hardware polling rate (125–8000Hz), which
 * would be several hundred times more IPC traffic for no visual gain.
 */

import type { UIOhookInstance, UIOhookPointerEvent } from "./globalInput";
import { ensureUiohookStarted, getUiohookInstance } from "./globalInput";
import { startWindowsInputHook, type WindowsInputEvent } from "./windowsInputHook";
import { physicalPixelsToDip } from "./screenCoords";
import { createLogger } from "./logger";

const log = createLogger("cursor-input-events");

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/**
 * A discrete input event, in DIP screen coordinates and Unix milliseconds.
 *
 * Deliberately a different shape from `WindowsInputEvent`: `button` is required
 * to be a number when present (the native path always supplies it) and
 * `timestamp` is required rather than optional, so consumers never have to
 * re-derive what the source could have told them.
 */
export interface CursorInputEvent {
  type: "click" | "scroll";
  /** X in DIP screen pixels — same space as `Display.bounds` and the capture region. */
  x: number;
  /** Y in DIP screen pixels. */
  y: number;
  /** Scroll distance, positive = down. Only set for `type: "scroll"`. */
  delta?: number;
  /** 1 = left, 2 = right, 3 = middle. Absent when the source cannot report it. */
  button?: number;
  /** Unix milliseconds. */
  timestamp: number;
}

/**
 * Which backend produced the events.
 *
 * - `uiohook`       native hook, all platforms, hardware timestamps
 * - `windows-hook`  PowerShell WH_MOUSE_LL child, win32 only, no button detail
 * - `none`          no discrete input available; clicks/scrolls cannot be captured
 */
export type CursorInputSource = "uiohook" | "windows-hook" | "none";

export interface CursorInputSubscription {
  /** Detach listeners and release the backend. Safe to call more than once. */
  stop: () => void;
  /** Which backend was actually attached. */
  source: CursorInputSource;
}

type EventHandler = (event: CursorInputEvent) => void;

// ---------------------------------------------------------------------------
// Timestamp resolution
// ---------------------------------------------------------------------------

/**
 * How far `event.time` may sit from wall-clock receipt and still be believed to
 * be epoch milliseconds.
 *
 * Five minutes is far longer than any plausible IPC/queue delay and far shorter
 * than the gap to any monotonic-clock reading on a machine that has been up for
 * more than ~5.7 million seconds, so the two interpretations cannot be confused.
 */
const EPOCH_PLAUSIBILITY_WINDOW_MS = 5 * 60 * 1000;

/**
 * `event.time` has been observed to be wall-clock milliseconds on some builds
 * and a monotonic/relative reading on others. It is typed a bare `number` in
 * uiohook-napi's own definitions, with no documented unit anywhere in the
 * package, so it cannot be assumed.
 *
 * Getting it wrong is not loud: click samples would simply be stamped at the
 * wrong point in the recording, and since the resulting dataset still validates
 * there is nothing to notice. Guessing is therefore the wrong move — and
 * hardcoding a guess is exactly the failure mode that put the wrong keycodes in
 * the shortcut detector.
 *
 * So the value is *calibrated at runtime* against wall-clock receipt: believed
 * when it agrees with `Date.now()` to within the plausibility window, discarded
 * in favour of receipt time when it does not. Receipt time is always available
 * and always monotone with respect to the position stream, so the fallback
 * degrades precision without ever corrupting ordering.
 */
let timestampModeLogged = false;

export function resolveEventTimestampMs(rawTime: unknown, receivedAtMs: number): number {
  const isPlausibleEpoch =
    typeof rawTime === "number" &&
    Number.isFinite(rawTime) &&
    Math.abs(rawTime - receivedAtMs) <= EPOCH_PLAUSIBILITY_WINDOW_MS;

  if (!timestampModeLogged) {
    timestampModeLogged = true;
    if (isPlausibleEpoch && rawTime !== receivedAtMs) {
      log.info("uIOhook event.time is epoch milliseconds — using hardware timestamps", {
        sampleTime: rawTime,
        receivedAt: receivedAtMs,
        deliveryLagMs: receivedAtMs - (rawTime as number),
      });
    } else {
      log.warn(
        "uIOhook event.time is not epoch milliseconds — falling back to receipt time. " +
          "Click placement is accurate to the event loop rather than the hardware."
      );
    }
  }

  return isPlausibleEpoch ? (rawTime as number) : receivedAtMs;
}

// ---------------------------------------------------------------------------
// Button normalization
// ---------------------------------------------------------------------------

/**
 * Normalize uIOhook's `button` to 1 / 2 / 3.
 *
 * The field is typed `unknown` in uiohook-napi's definitions — the binding maps
 * a C `int` through N-API without declaring what it is — so it cannot be cast
 * blindly. Unknown or out-of-range values become `undefined` rather than a
 * confident wrong number, and the click is still recorded: *that* a click
 * happened matters more than which button produced it.
 */
export function normalizeButton(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= 3) {
    return raw;
  }
  // Some builds hand the button over as its numeric string.
  if (typeof raw === "string" && /^[123]$/.test(raw.trim())) {
    return Number(raw.trim());
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Wheel normalization
// ---------------------------------------------------------------------------

/**
 * Logical scroll distance for one wheel notch.
 *
 * `CursorSample.scrollDelta` is documented as "logical pixels", but nothing in
 * the codebase consumes its magnitude — only the presence of a scroll and its
 * sign matter for zoom and cursor effects. So this is a documented convention
 * rather than a calibrated conversion: 100 ≈ one Chromium wheel line.
 */
const SCROLL_NOTCH_DELTA = 100;

/** libuiohook reports 120 degrees per conventional wheel notch. */
const WHEEL_ROTATION_PER_NOTCH = 120;

export interface RawWheelEvent {
  /** Signed wheel delta from the binding; positive means away from the user. */
  amount?: number;
  /** Wheel angle in degrees. */
  rotation?: number;
  /** Notch count, when the binding reports one. */
  clicks?: number;
  /** 3 = VERTICAL, 4 = HORIZONTAL in uiohook-napi 1.5.x. */
  direction?: number;
}

/** Axis value for a vertical wheel in uiohook-napi's `WheelDirection`. */
const WHEEL_DIRECTION_VERTICAL = 3;

/**
 * Convert a raw uIOhook wheel event into a signed `scrollDelta`, positive = down.
 *
 * Sign comes from the OS convention that a positive wheel delta rotates *away*
 * from the user, which scrolls content up — the opposite of this field's
 * convention — hence the negation. Magnitude prefers the reported notch count
 * and falls back to the rotation angle.
 *
 * Horizontal wheels still produce a scroll event, with a zero delta: horizontal
 * scrolling has no vertical equivalent to report, but suppressing the event
 * entirely would lose the fact that the user scrolled at all.
 */
export function mapWheelToScrollDelta(wheel: RawWheelEvent): number {
  const raw = typeof wheel.amount === "number" && Number.isFinite(wheel.amount) ? wheel.amount : 0;

  // `amount` is absent or zero on some builds; the rotation angle still carries
  // the direction there.
  const signedSource =
    raw !== 0
      ? raw
      : typeof wheel.rotation === "number" && Number.isFinite(wheel.rotation)
        ? wheel.rotation
        : 0;

  if (signedSource === 0) return 0;

  const notches =
    typeof wheel.clicks === "number" && wheel.clicks !== 0
      ? Math.abs(wheel.clicks)
      : Math.abs(signedSource) / WHEEL_ROTATION_PER_NOTCH;

  const magnitude = Math.max(1, Math.round(notches)) * SCROLL_NOTCH_DELTA;

  // Horizontal wheels report a delta too; it is not vertical distance.
  if (wheel.direction !== undefined && wheel.direction !== WHEEL_DIRECTION_VERTICAL) {
    return 0;
  }

  return signedSource > 0 ? -magnitude : magnitude;
}

// ---------------------------------------------------------------------------
// Subscription
// ---------------------------------------------------------------------------

/**
 * Translate one native mouse event into a click.
 *
 * Emitted on button *down* to match the Windows hook it replaces, which also
 * reported only the button-down messages — so click timing does not shift when
 * the backend changes underneath a recording.
 */
function toClickEvent(event: UIOhookPointerEvent, receivedAtMs: number): CursorInputEvent {
  const { x, y } = physicalPixelsToDip(event.x, event.y);
  return {
    type: "click",
    x,
    y,
    button: normalizeButton(event.button),
    timestamp: resolveEventTimestampMs(event.time, receivedAtMs),
  };
}

function toWheelEvent(event: UIOhookPointerEvent, receivedAtMs: number): CursorInputEvent {
  const { x, y } = physicalPixelsToDip(event.x, event.y);
  return {
    type: "scroll",
    x,
    y,
    delta: mapWheelToScrollDelta({
      amount: event.amount,
      rotation: event.rotation,
      clicks: event.clicks,
      direction: event.direction,
    }),
    timestamp: resolveEventTimestampMs(event.time, receivedAtMs),
  };
}

/** Adapt the Windows hook's coarser event shape to `CursorInputEvent`. */
function fromWindowsEvent(event: WindowsInputEvent): CursorInputEvent {
  return {
    type: event.type,
    x: event.x,
    y: event.y,
    ...(event.type === "scroll" ? { delta: event.delta } : {}),
    timestamp: event.timestamp ?? Date.now(),
  };
}

function attachUiohook(hook: UIOhookInstance, onEvent: EventHandler): () => void {
  const handleMouseDown = (event: UIOhookPointerEvent) => {
    try {
      onEvent(toClickEvent(event, Date.now()));
    } catch (err) {
      log.error("Click event handler threw — event dropped", err);
    }
  };

  const handleWheel = (event: UIOhookPointerEvent) => {
    try {
      onEvent(toWheelEvent(event, Date.now()));
    } catch (err) {
      log.error("Scroll event handler threw — event dropped", err);
    }
  };

  hook.on("mousedown", handleMouseDown);
  hook.on("wheel", handleWheel);

  return () => {
    hook.off("mousedown", handleMouseDown);
    hook.off("wheel", handleWheel);
  };
}

/**
 * Subscribe to desktop-wide clicks and scrolls, preferring the native hook.
 *
 * Returns a subscription whose `source` says what was actually attached, so the
 * caller can log or surface the degraded case rather than silently recording a
 * session with no input events.
 *
 * Never throws: a recording must still start when no discrete input source is
 * available, it just cannot record clicks.
 */
export function startCursorInputEvents(onEvent: EventHandler): CursorInputSubscription {
  // Ask globalInput to bring the hook up if it is not already running. It
  // refuses when the Electron fallback engine owns the app, because both
  // engines register the same global shortcuts.
  const hook = ensureUiohookStarted() ? getUiohookInstance() : null;

  if (hook) {
    const detach = attachUiohook(hook, onEvent);
    log.info("Discrete cursor input via native uIOhook (clicks + scroll, all platforms)");
    return {
      stop: detach,
      source: "uiohook",
    };
  }

  const stopWindows = startWindowsInputHook((event) => {
    try {
      onEvent(fromWindowsEvent(event));
    } catch (err) {
      log.error("Windows input handler threw — event dropped", err);
    }
  });

  if (stopWindows) {
    log.info("Discrete cursor input via WH_MOUSE_LL hook (clicks + scroll, no button detail)");
    return { stop: stopWindows, source: "windows-hook" };
  }

  log.warn(
    "No discrete cursor input source available — clicks and scrolls will not be recorded. " +
      "Position tracking is unaffected."
  );
  return { stop: () => {}, source: "none" };
}

/** Reset the one-shot timestamp calibration log. Test seam. */
export function resetTimestampCalibrationLog(): void {
  timestampModeLogged = false;
}