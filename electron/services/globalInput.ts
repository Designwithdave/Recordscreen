/**
 * Global Input Service — Electron main process
 *
 * Desktop-wide keyboard shortcuts + live mouse telemetry, with a hard
 * fail-safe around the native dependency.
 *
 * ── Why this file exists ──────────────────────────────────────────────────
 * `uiohook-napi` is a native addon. It can be unavailable for reasons that have
 * nothing to do with this code:
 *   - the prebuilt binary does not match the packaged Electron ABI,
 *   - electron-builder runs with `npmRebuild: false` (see package.json), so the
 *     prebuild is downloaded as-is and may not load,
 *   - macOS refuses to grant Accessibility/Input Monitoring permission,
 *   - the module is simply not installed.
 * In every one of those cases `require`/`start()` throws at runtime. An
 * unhandled throw during app init is a white screen — every recording feature
 * dies with it.
 *
 * So the native hook is treated as an *optimization*, not a dependency:
 *
 *   PRIMARY   uIOhook  — real low-level hook. Mouse position arrives as an
 *                        event; shortcuts are detected from key state.
 *   FALLBACK  Electron — `globalShortcut` for the two accelerators, and a
 *                        60Hz `screen.getCursorScreenPoint()` poll for position.
 *
 * Both paths publish the same payload on the same IPC channels
 * (`telemetry:mouse-move`, `shortcut:toggle-record`, `shortcut:toggle-pause`),
 * so the React renderer has exactly one code path and cannot tell which one is
 * live. Downgrading loses click-level fidelity in the *fallback* path only —
 * nothing else in the app changes.
 *
 * ── Performance note ───────────────────────────────────────────────────────
 * `mousemove` from uIOhook can fire far faster than the display refreshes
 * (1000+ Hz on high-polling-rate mice). Sending each event over IPC would flood
 * the renderer's event loop and starve compositing. Instead the hook only
 * updates `latestMousePos`; a single 16.6ms interval ships the newest value.
 * Cost: ~1 IPC message per frame instead of ~10-60, at the cost of ≤1 frame of
 * latency — imperceptible, because the renderer cannot draw more often anyway.
 */

import { app, globalShortcut, screen } from "electron";
import type { BrowserWindow } from "electron";
import path from "node:path";

import type { MouseMoveTelemetry } from "../../shared/types";
import { GLOBAL_INPUT_CHANNELS } from "../../shared/types";
import { createLogger } from "./logger";
import { physicalPixelsToDip } from "./screenCoords";

const log = createLogger("global-input");

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * Broadcast cadence for mouse telemetry, in ms.
 *
 * 16.6ms ≈ 60Hz, one message per display frame. Sampling faster cannot be
 * drawn by the compositor; sampling slower makes the on-screen replacement
 * cursor visibly lag the real one.
 */
const BROADCAST_INTERVAL_MS = 16.6;

/** IPC channel carrying live cursor position to the renderer. */
const MOUSE_MOVE_CHANNEL = GLOBAL_INPUT_CHANNELS.mouseMove;

/** IPC channels carrying the two global shortcuts. */
const TOGGLE_RECORD_CHANNEL = GLOBAL_INPUT_CHANNELS.toggleRecord;
const TOGGLE_PAUSE_CHANNEL = GLOBAL_INPUT_CHANNELS.togglePause;

/**
 * Accelerator strings for the fallback path.
 *
 * `CommandOrControl` maps to Cmd on macOS and Ctrl on Windows/Linux — the same
 * physical chord the uIOhook path matches.
 */
const TOGGLE_RECORD_ACCELERATOR = "CommandOrControl+Shift+R";
const TOGGLE_PAUSE_ACCELERATOR = "CommandOrControl+Shift+P";

/**
 * Enum member names for the keys that make up the two shortcuts.
 *
 * Names, not values: the values are read from the installed module's own
 * `UiohookKey` enum at load time (see `resolveKeycodes`). Hardcoding them here
 * is what this function used to do, and it was silently wrong — `UiohookKey`
 * numbers letters sequentially from 1 and assigns modifiers scancode-derived
 * ids, so the literals `R = 0x52` / `Ctrl = 0x01` never matched the real
 * `R = 19` / `Ctrl = 29` and the shortcuts did nothing at all.
 */
const KEY_CTRL_LEFT = "Ctrl";
const KEY_CTRL_RIGHT = "CtrlRight";
const KEY_SHIFT_LEFT = "Shift";
const KEY_SHIFT_RIGHT = "ShiftRight";
const KEY_TOGGLE_RECORD = "R";
const KEY_TOGGLE_PAUSE = "P";

/**
 * Last-resort literals, used only if the loaded module exposes no enum.
 *
 * Correct for uiohook-napi 1.5.x. Kept so a build that somehow loses the enum
 * still detects the chord instead of failing open; `resolveKeycodes` warns when
 * it falls back to these.
 */
const FALLBACK_KEYCODES = {
  [KEY_CTRL_LEFT]: 29,
  [KEY_CTRL_RIGHT]: 3613,
  [KEY_SHIFT_LEFT]: 42,
  [KEY_SHIFT_RIGHT]: 54,
  [KEY_TOGGLE_RECORD]: 19,
  [KEY_TOGGLE_PAUSE]: 25,
} as const;

/**
 * Whether uIOhook reports OS-native physical pixels on this platform.
 *
 * Lives in screenCoords.ts, shared with cursorInputEvents.ts so the telemetry
 * and click/scroll streams cannot disagree about where the cursor is.
 */

// ---------------------------------------------------------------------------
// uIOhook module shape
// ---------------------------------------------------------------------------

/** Subset of `uIOhookKeyEvent` this service reads. */
interface UIOhookKeyEvent {
  keycode: number;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}

/** Subset of `uIOhookMouseEvent` this service reads. */
interface UIOhookMouseEvent {
  x: number;
  y: number;
}

/**
 * Subset of the native mouse and wheel events this service reads.
 *
 * Declared structurally for the same reason as the others: the native module is
 * an optional dependency, so there is nothing to import from when it is absent.
 * Upstream's `UiohookMouseEvent` and `UiohookWheelEvent` are merged into one
 * because `cursorInputEvents.ts` subscribes to both `mousedown` and `wheel` and
 * reads whichever fields the delivered event carries.
 *
 * Fields are optional or `unknown` because that is genuinely how upstream types
 * them: `button` is `unknown` in uiohook-napi's own definitions, and `time`
 * carries no documented unit anywhere in the package.
 */
export interface UIOhookPointerEvent {
  x: number;
  y: number;
  /** Which button was pressed. Untyped upstream; normalized by the consumer. */
  button?: unknown;
  /** Notch count, on wheel events. */
  clicks?: number;
  /** Event timestamp. Unit undocumented upstream; calibrated by the consumer. */
  time?: number;
  /** Signed wheel delta, on wheel events. */
  amount?: number;
  /** Wheel angle in degrees, on wheel events. */
  rotation?: number;
  /** `WheelDirection` value, on wheel events. */
  direction?: number;
}

/**
 * The hook instance itself.
 *
 * `uiohook-napi` exports this as `EventEmitter` subclass `UiohookNapi`, which is
 * why it has an `off` method for detaching listeners during teardown.
 */
export interface UIOhookInstance {
  start(): void;
  stop(): void;
  on(event: "keydown", handler: (e: UIOhookKeyEvent) => void): void;
  on(event: "keyup", handler: (e: UIOhookKeyEvent) => void): void;
  on(event: "mousemove", handler: (e: UIOhookMouseEvent) => void): void;
  /** Button press — consumed by cursorInputEvents.ts for click capture. */
  on(event: "mousedown", handler: (e: UIOhookPointerEvent) => void): void;
  /** Wheel rotation — consumed by cursorInputEvents.ts for scroll capture. */
  on(event: "wheel", handler: (e: UIOhookPointerEvent) => void): void;
  off(event: string, handler: (...args: any[]) => void): void;
}

/**
 * Structural type for the `require("uiohook-napi")` namespace object.
 *
 * Note the hook is reached through `.uIOhook`; the module root is *not* the
 * hook. Requiring the root and calling `start()` on it throws
 * "start is not a function", which the old code silently swallowed into the
 * fallback path — meaning the native engine never ran even when installed.
 * `resolveHook` still tolerates a root-exported hook so both layouts work.
 */
interface UIOhookNamespace {
  uIOhook?: UIOhookInstance;
  UiohookKey?: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------

/**
 * True when the native uIOhook path is live.
 *
 * This single flag is the source of truth for teardown: `stopGlobalInput()`
 * branches on it to run `uIOhook.stop()` instead of the Electron-only cleanup.
 */
let isUiohookActive = false;

/** Live uIOhook hook instance, held so teardown can stop it without re-requiring. */
let uiohook: UIOhookInstance | null = null;

/** Keys currently held down, by uIOhook keycode. Drives chord detection. */
const pressedKeys = new Set<number>();

/**
 * Keycodes for the shortcut chords, resolved from the loaded module's enum.
 *
 * Populated by `startUiohookPath()` once the module is known to be present, and
 * cleared on teardown. Empty means "no native path", in which case the uIOhook
 * chord handlers are never reached.
 */
const keycodes = {
  ctrl: new Set<number>(),
  shift: new Set<number>(),
  toggleRecord: -1,
  togglePause: -1,
};

/**
 * Read the shortcut keycodes out of the module's `UiohookKey` enum.
 *
 * Prefers the live enum over the fallback literals so the values always match
 * the installed version — the previous hardcoded table was wrong by design
 * (see the constant above) and nothing about the compiler would have caught it.
 */
function resolveKeycodes(enumObj: Record<string, number> | undefined): void {
  keycodes.ctrl.clear();
  keycodes.shift.clear();

  const names = [
    KEY_CTRL_LEFT,
    KEY_CTRL_RIGHT,
    KEY_SHIFT_LEFT,
    KEY_SHIFT_RIGHT,
    KEY_TOGGLE_RECORD,
    KEY_TOGGLE_PAUSE,
  ];

  const missing = names.filter((name) => enumObj?.[name] === undefined);

  if (missing.length > 0) {
    log.warn("uIOhook enum is missing key names — using fallback keycodes", {
      missing,
      hint: "shortcuts may not fire if this module version renamed them",
    });
  }

  const valueOf = (name: string): number =>
    enumObj?.[name] ?? FALLBACK_KEYCODES[name as keyof typeof FALLBACK_KEYCODES];

  keycodes.ctrl.add(valueOf(KEY_CTRL_LEFT));
  keycodes.ctrl.add(valueOf(KEY_CTRL_RIGHT));
  keycodes.shift.add(valueOf(KEY_SHIFT_LEFT));
  keycodes.shift.add(valueOf(KEY_SHIFT_RIGHT));
  keycodes.toggleRecord = valueOf(KEY_TOGGLE_RECORD);
  keycodes.togglePause = valueOf(KEY_TOGGLE_PAUSE);
}

/**
 * Pull the hook instance out of the module namespace.
 *
 * `uiohook-napi` exposes it as `.uIOhook`, but the root export has changed
 * across versions, so both layouts are accepted and the shape is validated
 * rather than assumed.
 */
function resolveHook(mod: UIOhookNamespace): UIOhookInstance {
  const candidate = mod?.uIOhook ?? (mod as unknown as UIOhookInstance | undefined);

  if (!candidate || typeof candidate.start !== "function" || typeof candidate.on !== "function") {
    throw new Error("uiohook-napi loaded but exposes no usable hook instance");
  }

  return candidate;
}

/**
 * Chords already handled for the current physical press.
 *
 * A held key generates OS auto-repeat, so `keydown` fires dozens of times per
 * second. Without this guard, holding Ctrl+Shift+R would toggle recording on
 * every repeat event.
 */
const firedCombos = new Set<string>();

/**
 * Newest mouse position, in DIP (logical) screen coordinates.
 *
 * Written by whichever path is active, read by the broadcast interval. Kept in
 * DIP on purpose so the two paths converge before normalization and the
 * renderer receives identical numbers.
 */
let latestMousePos: { x: number; y: number } | null = null;

/** The 16.6ms broadcast interval, or null when stopped. */
let broadcastInterval: ReturnType<typeof setInterval> | null = null;

/**
 * The 16.6ms `getCursorScreenPoint()` poll — fallback path only.
 *
 * Tracked separately from `broadcastInterval` because the two exist for
 * different reasons (pull the position vs. ship the position) and teardown has
 * to be able to report and stop exactly the timers it started.
 */
let fallbackPollInterval: ReturnType<typeof setInterval> | null = null;

/**
 * Whether a recording is currently running.
 *
 * Mouse telemetry is only pushed while recording: at 60Hz for the entire app
 * lifetime it is pure overhead on the renderer's main thread, and it is
 * invisible to the user when nothing is being captured.
 */
let isRecordingActive = false;

/** Resolves the BrowserWindow that receives input events. Injected by main.ts. */
let resolveTargetWindow: (() => BrowserWindow | null) | null = null;

let initialized = false;

// ---------------------------------------------------------------------------
// Window / IPC plumbing
// ---------------------------------------------------------------------------

/**
 * Tell the service which window should receive input events.
 *
 * Both paths must target the same window: whichever surface is on top while
 * recording (the floating bar, falling back to the studio window).
 */
export function configureGlobalInput(resolver: () => BrowserWindow | null): void {
  resolveTargetWindow = resolver;
}

/**
 * Push a payload to the renderer, tolerating a missing or dead window.
 *
 * Every send is guarded: a window can be destroyed between the recording gate
 * and the send (user closes the floating bar mid-recording), and
 * `webContents.send` on a destroyed window throws. One dropped frame is
 * acceptable; a thrown error inside the interval would kill the whole stream.
 */
function sendToRenderer(channel: string, payload: unknown): void {
  try {
    const win = resolveTargetWindow?.();
    if (!win || win.isDestroyed()) return;
    win.webContents.send(channel, payload);
  } catch (err) {
    log.debug(`Dropped "${channel}" — target window unavailable`, err);
  }
}

/**
 * Toggle the recording-active gate for mouse telemetry.
 *
 * Called from the recorder IPC handlers. A paused recording counts as inactive:
 * there is nothing to visualize while the capture is frozen.
 */
export function setRecordingActive(active: boolean): void {
  if (isRecordingActive === active) return;
  isRecordingActive = active;
  log.debug(`Recording gate ${active ? "opened" : "closed"} for mouse telemetry`);
  if (!active) latestMousePos = null;
}

// ---------------------------------------------------------------------------
// Coordinate normalization
// ---------------------------------------------------------------------------

/**
 * Map a raw OS point to percentage [0–100] of the primary display.
 *
 * Both input paths funnel through here, which is what guarantees the renderer
 * sees one coordinate space. The bounds *origin* is subtracted rather than the
 * raw point divided, which is what keeps this correct when the primary display
 * does not start at (0, 0) (a monitor to the left of the primary one).
 *
 * A cursor on a secondary display normalizes outside 0–100 and is clamped to
 * the edge: the primary display is the reference frame the renderer draws in,
 * so a point outside it has no meaningful in-frame position.
 */
function normalizeToPrimaryPercent(dipX: number, dipY: number): MouseMoveTelemetry {
  const bounds = screen.getPrimaryDisplay().bounds;
  const width = bounds.width || 1;
  const height = bounds.height || 1;
  return {
    x: Math.max(0, Math.min(100, ((dipX - bounds.x) / width) * 100)),
    y: Math.max(0, Math.min(100, ((dipY - bounds.y) / height) * 100)),
  };
}

// ---------------------------------------------------------------------------
// Mouse: shared broadcast interval
// ---------------------------------------------------------------------------

/**
 * One broadcast tick: normalize the newest position and ship it.
 *
 * Wrapped in try/catch for the same reason as the rest of this process's
 * intervals: an uncaught throw inside a `setInterval` callback leaves the
 * interval alive and firing while every tick dies at the same line. That is
 * exactly how a "frozen cursor with no error anywhere" bug ships.
 */
function broadcastLatestMousePosition(): void {
  if (!isRecordingActive) return;
  if (!latestMousePos) return;

  try {
    sendToRenderer(MOUSE_MOVE_CHANNEL, normalizeToPrimaryPercent(latestMousePos.x, latestMousePos.y));
  } catch (err) {
    log.error("Mouse broadcast tick failed — skipping this tick", err);
  }
}

function startBroadcastInterval(): void {
  if (broadcastInterval) return;
  broadcastInterval = setInterval(broadcastLatestMousePosition, BROADCAST_INTERVAL_MS);
}

function stopBroadcastInterval(): void {
  if (!broadcastInterval) return;
  clearInterval(broadcastInterval);
  broadcastInterval = null;
}

// ---------------------------------------------------------------------------
// PRIMARY PATH — uIOhook
// ---------------------------------------------------------------------------

function isCtrlHeld(): boolean {
  for (const code of keycodes.ctrl) if (pressedKeys.has(code)) return true;
  return false;
}

function isShiftHeld(): boolean {
  for (const code of keycodes.shift) if (pressedKeys.has(code)) return true;
  return false;
}

/**
 * Handle a `keydown` from the native hook.
 *
 * Detection is chord-based rather than flag-based on purpose: the event's
 * `ctrlKey`/`shiftKey` flags are a snapshot of the modifier state, and on some
 * IMEs/layouts the modifier is released before the final key event lands.
 * Requiring the physical keys to still be held — verified against the tracked
 * key state — is what makes the shortcut reliable.
 *
 * A key that was already held (OS auto-repeat) is dropped before any chord
 * check, so holding the shortcut toggles once, not sixty times a second.
 */
function handleUiohookKeyDown(event: UIOhookKeyEvent): void {
  const isFreshPress = !pressedKeys.has(event.keycode);
  pressedKeys.add(event.keycode);

  if (!isFreshPress) return;
  if (!isCtrlHeld() || !isShiftHeld()) return;

  // Require the terminal key itself to be held: Ctrl+Shift+R is only a shortcut
  // when R is the key that went down.
  const isRecordChord = pressedKeys.has(keycodes.toggleRecord);
  const isPauseChord = pressedKeys.has(keycodes.togglePause);
  if (!isRecordChord && !isPauseChord) return;

  const chord = isRecordChord
    ? `record:${event.keycode}`
    : `pause:${event.keycode}`;
  if (firedCombos.has(chord)) return;
  firedCombos.add(chord);

  if (isRecordChord) {
    log.debug("Shortcut (uIOhook): Ctrl+Shift+R — toggle record");
    sendToRenderer(TOGGLE_RECORD_CHANNEL, null);
  } else {
    log.debug("Shortcut (uIOhook): Ctrl+Shift+P — toggle pause");
    sendToRenderer(TOGGLE_PAUSE_CHANNEL, null);
  }
}

/**
 * Handle a `keyup`: drop the key from state and re-arm any chord it was part of.
 *
 * Re-arming is what allows the same shortcut to be used again without the user
 * having to release the modifiers in a particular order.
 */
function handleUiohookKeyUp(event: UIOhookKeyEvent): void {
  pressedKeys.delete(event.keycode);

  // Re-arm any chord whose terminal key was just released. Parsed rather than
  // string-compared so a suffix match cannot re-arm the wrong combo.
  for (const combo of Array.from(firedCombos)) {
    const terminalKeycode = Number(combo.split(":")[1]);
    if (terminalKeycode === event.keycode) firedCombos.delete(combo);
  }
}

/** Handle `mousemove`: record the newest position in DIP. Never sends. */
function handleUiohookMouseMove(event: UIOhookMouseEvent): void {
  try {
    latestMousePos = physicalPixelsToDip(event.x, event.y);
  } catch (err) {
    log.debug("mousemove conversion failed — sample dropped", err);
  }
}

/**
 * Candidate specifiers for the native hook, most specific first.
 *
 * The vendored path comes first because a bare `require("uiohook-napi")` cannot
 * work in the packaged app: the module has to ship outside the asar (Electron
 * cannot dlopen a `.node` from inside one), and it has to stay under a real
 * `node_modules` directory (uiohook-napi requires `node-gyp-build` as a bare
 * specifier). electron-builder prunes every `node_modules` path from the asar, so
 * `scripts/electron-build.cjs` stages the tree at `dist-electron/vendor/` and
 * `scripts/electron-package.cjs` copies it to `resources/vendor/`.
 *
 * The bare specifier stays in the list as a fallback for dev checkouts that have
 * the module installed at the project root.
 */
function uiohookSpecifiers(): string[] {
  // This module is bundled into dist-electron/main.js, so __dirname is already
  // the build output directory in both dev and packaged runs.
  const vendored = app.isPackaged
    ? path.join(process.resourcesPath, "vendor", "node_modules", "uiohook-napi")
    : path.join(__dirname, "vendor", "node_modules", "uiohook-napi");

  return [vendored, "uiohook-napi"];
}

/**
 * Load and start the native hook.
 *
 * Returns false on any failure so the caller can fall back. Kept separate from
 * `initializeGlobalInput` so the try/catch that owns the degradation decision
 * lives in exactly one place.
 */
function startUiohookPath(): boolean {
  // `require` through a variable specifier, not a static `import`.
  //
  // This matters for the build: `scripts/electron-build.cjs` bundles main.ts
  // with esbuild and only marks `electron` external. A literal
  // `await import("uiohook-napi")` would be resolved at build time and fail the
  // entire build whenever the optional module is absent — the opposite of
  // graceful degradation. An indirect specifier cannot be statically analysed,
  // so it survives to runtime, where the failure is catchable.
  try {
    let mod: UIOhookNamespace | undefined;
    let lastError: unknown;

    for (const specifier of uiohookSpecifiers()) {
      try {
        mod = require(specifier) as UIOhookNamespace;
        break;
      } catch (err) {
        lastError = err;
      }
    }

    if (!mod) throw lastError;

    // The hook lives at `.uIOhook`; the namespace root is not the hook.
    const hook = resolveHook(mod);
    uiohook = hook;

    // Read the shortcut keycodes from the installed version's own enum before
    // any listener can fire, so the very first chord already matches.
    resolveKeycodes(mod?.UiohookKey);

    // Attach listeners BEFORE start(): a mouse can move during start() and the
    // first sample should not be lost.
    hook.on("keydown", handleUiohookKeyDown);
    hook.on("keyup", handleUiohookKeyUp);
    hook.on("mousemove", handleUiohookMouseMove);

    // The throwing call. Covers: missing binary for this ABI, failed native
    // load, and macOS Input Monitoring permission denial.
    hook.start();

    isUiohookActive = true;
    startBroadcastInterval();
    log.info("uIOhook initialized — native hook active", {
      mousemove: "event-driven → 16.6ms broadcast",
      shortcuts: TOGGLE_RECORD_ACCELERATOR,
      keycodes: {
        ctrl: Array.from(keycodes.ctrl),
        shift: Array.from(keycodes.shift),
        record: keycodes.toggleRecord,
        pause: keycodes.togglePause,
      },
    });
    return true;
  } catch (err) {
    // Best-effort cleanup: listeners may already be attached if start() threw.
    try {
      uiohook?.off("keydown", handleUiohookKeyDown);
      uiohook?.off("keyup", handleUiohookKeyUp);
      uiohook?.off("mousemove", handleUiohookMouseMove);
      uiohook?.stop();
    } catch {
      /* the module is unusable — nothing left to detach */
    }
    uiohook = null;
    isUiohookActive = false;
    return false;
  }
}

// ---------------------------------------------------------------------------
// FALLBACK PATH — Electron native APIs only
// ---------------------------------------------------------------------------

/**
 * Register one accelerator, treating a refusal as a soft failure.
 *
 * `register` returns false when another process already owns the accelerator —
 * common, because screen recorders and screenshot tools fight over Ctrl+Shift+S
 * and friends. That must not abort the whole fallback, so it is logged and the
 * remaining accelerators still register.
 */
function registerAccelerator(accelerator: string, channel: string): void {
  try {
    const ok = globalShortcut.register(accelerator, () => {
      log.debug(`Shortcut (globalShortcut): ${accelerator}`);
      sendToRenderer(channel, null);
    });

    if (!ok) {
      log.warn(`Accelerator ${accelerator} already owned by another application`);
    }
  } catch (err) {
    log.error(`Failed to register ${accelerator} — shortcut unavailable`, err);
  }
}

/**
 * Start the fallback path: Electron accelerators + a cursor position poll.
 *
 * The poll is the direct replacement for the hook's `mousemove` event: instead
 * of being pushed to us, the position is *pulled* from the OS on a fixed
 * cadence. Sampling a moving value is all this stream needs — no per-event
 * fidelity is lost, only the ability to see a cursor that does not move.
 */
function startElectronFallbackPath(): void {
  isUiohookActive = false;

  registerAccelerator(TOGGLE_RECORD_ACCELERATOR, TOGGLE_RECORD_CHANNEL);
  registerAccelerator(TOGGLE_PAUSE_ACCELERATOR, TOGGLE_PAUSE_CHANNEL);

  startBroadcastInterval();

  if (fallbackPollInterval) clearInterval(fallbackPollInterval);
  fallbackPollInterval = setInterval(() => {
    if (!isRecordingActive) return;
    try {
      latestMousePos = screen.getCursorScreenPoint();
    } catch (err) {
      log.debug("Cursor poll failed — sample dropped", err);
    }
  }, BROADCAST_INTERVAL_MS);

  log.warn("uIOhook unavailable — running Electron fallback", {
    keyboard: "globalShortcut",
    mouse: `${BROADCAST_INTERVAL_MS}ms screen.getCursorScreenPoint() poll`,
    impact: "no global key-state hooks; shortcuts and cursor tracking still work",
  });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Initialize global input tracking, preferring the native hook.
 *
 * The whole point of this function: a native-module failure degrades the input
 * pipeline, it never prevents the app from starting.
 */
export function initializeGlobalInput(): void {
  if (initialized) return;
  initialized = true;

  try {
    if (startUiohookPath()) return;
    log.warn("uIOhook initialization failed — falling back to Electron APIs");
  } catch (err) {
    // Belt-and-braces: startUiohookPath already contains its own try/catch, so
    // reaching here means the failure was in the surrounding wiring.
    log.error("Unexpected error during uIOhook initialization — falling back", err);
  }

  try {
    startElectronFallbackPath();
  } catch (err) {
    log.error("Fallback input initialization failed — input features disabled", err);
  }
}

/**
 * Tear down whichever path is live.
 *
 * The `isUiohookActive` branch is the contract: native path → `uIOhook.stop()`,
 * Electron path → `unregisterAll()`. The broadcast interval is cleared in both
 * branches because *both* paths run one (the native path broadcasts hook-sourced
 * positions on the same 16.6ms cadence) — clearing it only in the fallback
 * branch would leave a 60Hz timer holding the process open after quit.
 */
export function stopGlobalInput(): void {
  try {
    stopBroadcastInterval();
    if (fallbackPollInterval) {
      clearInterval(fallbackPollInterval);
      fallbackPollInterval = null;
    }
    pressedKeys.clear();
    firedCombos.clear();
    keycodes.ctrl.clear();
    keycodes.shift.clear();
    keycodes.toggleRecord = -1;
    keycodes.togglePause = -1;
    latestMousePos = null;
    isRecordingActive = false;

    if (isUiohookActive) {
      uiohook?.off("keydown", handleUiohookKeyDown);
      uiohook?.off("keyup", handleUiohookKeyUp);
      uiohook?.off("mousemove", handleUiohookMouseMove);
      uiohook?.stop();
      log.info("uIOhook stopped");
    } else {
      globalShortcut.unregisterAll();
      log.info("Global shortcuts unregistered (fallback path)");
    }
  } catch (err) {
    log.error("Global input teardown failed", err);
  } finally {
    isUiohookActive = false;
    uiohook = null;
    initialized = false;
  }
}

/** True when the native uIOhook path is live. Diagnostics only. */
export function isUsingUiohook(): boolean {
  return isUiohookActive;
}

/**
 * The live uIOhook hook instance, or null when the native path is not running.
 *
 * Exposed for `cursorInputEvents.ts`, which needs the same hardware hook to
 * capture clicks and scrolls. Handing over the instance — rather than letting
 * that module require the native addon itself — keeps a single owner of the
 * hook's lifecycle: `startUIOhook()` here, `uIOhook.stop()` on `will-quit`. Two
 * independent owners is how you end up with a hook stopped out from under one
 * of them mid-recording.
 */
export function getUiohookInstance(): UIOhookInstance | null {
  return isUiohookActive ? uiohook : null;
}

/**
 * Make sure the native hook is running, starting it if this module has not
 * already committed to another engine. Idempotent.
 *
 * Returns false — without throwing — whenever the hook cannot be made available,
 * so the caller falls back to its own path. Deliberately refuses once the
 * Electron fallback engine is live: both engines register the same two global
 * shortcuts, so starting the hook at that point would make every chord fire
 * twice and toggle recording on then straight back off.
 */
export function ensureUiohookStarted(): boolean {
  if (isUiohookActive && uiohook) return true;
  if (initialized && !isUiohookActive) {
    log.debug("Native hook not started — already committed to the Electron fallback engine");
    return false;
  }
  return startUiohookPath();
}

/**
 * Re-export of the shared channel map.
 *
 * The constants now live in `shared/types.ts` because preload needs them too and
 * cannot import this module (it would drag `electron`'s `screen` module and the
 * file logger into the preload bundle). Re-exported here so existing main-process
 * callers keep a single import site.
 */
export { GLOBAL_INPUT_CHANNELS };
