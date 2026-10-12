/**
 * useEventDrivenCursor
 *
 * React hook that drives the event-driven cursor replay system.
 *
 * Responsibilities:
 *  1. During PLAYBACK: replay stored CursorReplayEvents, interpolate position frame-by-frame,
 *     fire click zoom triggers at exact click event timestamps.
 *  2. During LIVE PREVIEW (no recording): track live pointer inside canvas, trigger zoom on click.
 *  3. Expose spring-animated MotionValues for cursor position + zoom transform (preview == export).
 *  4. Hide OS cursor inside video zone (injected CSS).
 *
 * Two position engines, deliberately different:
 *
 *  - Playback reads a *finished* dataset, so it may look ahead and does, via
 *    `interpolateReplayAtTime`. That is the single source of truth shared with
 *    every export path.
 *  - Live pointer tracking has no future to look at, so it runs the causal
 *    `LiveCursorTracker` instead — the same filter the recording compositor
 *    uses in `useHybridRecorder.paintCursorFrame`. Feeding raw DOM positions
 *    straight to a MotionValue left the live preview as the one cursor model in
 *    the codebase with no spring, no velocity estimate and no off-frame hold.
 *
 * Both derive their spring from `cursorSpringConfig.ts`, so the live preview, the
 * live recording overlay and the exported video describe one cursor.
 *
 * Windows-specific hardening:
 *  - Uses pointermove / pointerdown (not mousemove / click) — normalises touch/pen/mouse
 *  - setPointerCapture prevents event loss on rapid movement (Windows Chromium quirk)
 *  - isClickZoomActive is read from a ref inside callbacks (never stale closure)
 *  - Interaction state machine prevents hover/click/zoom from fighting
 *  - Pointer capture is released cleanly on pointerup / pointercancel / pointerleave
 */

import { useRef, useCallback, useEffect, useMemo, useState } from "react";
import {
  useMotionValue,
  useSpring,
  useTransform,
  type MotionValue,
} from "framer-motion";
import {
  type CursorReplayEvent,
  type ClickZoomTrigger,
  type ClickZoomConfig,
  type CursorInteractionState,
  DEFAULT_CLICK_ZOOM_CONFIG,
  interpolateReplayAtTime,
  resolveClickZoomScale,
  legacyEventsToReplay,
} from "@/lib/cursorReplay";
import { clampZoomOrigin } from "../../shared/utils/interpolation";
import { resolveReplayTrack } from "@/lib/cursor/sprungSmoother";
import { CursorSmoothingEngine } from "@/motion/CursorSmoothingEngine";
import type { CursorSmoothingConfigInput } from "@/motion/motionTypes";
import { normalizeConfig } from "@/motion/motionTypes";
import { LiveCursorTracker } from "@/lib/liveCursorTracker";
import { computeSpeedCursorScale, CLICK_ANIMATION_DURATION } from "@/lib/cursorSettings";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface EventDrivenCursorOptions {
  /** Recorded cursor events to replay during playback */
  events?: CursorReplayEvent[];
  /**
   * Legacy format support: if provided instead of `events`,
   * will be auto-converted to CursorReplayEvent[]
   */
  legacyEvents?: Array<{ t: number; x: number; y: number; click?: boolean }>;
  /** Whether we have a recording to replay (vs. live mouse preview) */
  hasRecording?: boolean;
  /**
   * Whether the video is currently playing.
   * When true, live-mouse handlers are blocked — cursor/zoom data comes
   * exclusively from the recorded timeline (playback loop).
   */
  isPlaying?: boolean;
  /** Enable cursor-driven zoom */
  autoZoom?: boolean;
  /** Smooth cursor movement with spring */
  smooth?: boolean;
  /**
   * Read positions from a spring-smoothed replay track.
   *
   * Distinct from `smooth`, which drives the Framer Motion spring on the *live
   * pointer* path. This one selects which recorded track playback reads, and must
   * match the export setting or the preview will not show the exported cursor.
   *
   * Defaults to false. Left off deliberately: the smoothed trajectory lags the
   * recorded one slightly, which is a look to choose rather than inherit, and no
   * existing project should change appearance because a flag was flipped.
   */
  smoothMotion?: boolean;
  /**
   * Cursor smoothing strength in [0,100], matching `CursorSettings`.
   *
   * Drives both engines: the offline replay track (when `smoothMotion` is on)
   * and the live pointer tracker. Feeds the same `getCursorSpringConfig` law the
   * recording compositor uses, so one slider drives one spring across every path.
   */
  smoothingStrength?: number;
  /**
   * Shrink the cursor while it moves fast — `CursorSettings.speedScaleEnabled`.
   *
   * Both export paths already read this, from `ReplayCursorState.velocity`. The
   * live pointer path gets the same treatment from
   * `LiveCursorTracker.speed`, which is what makes the preview match the export
   * instead of only doing so during playback.
   */
  speedScale?: boolean;
  /** Apply the same timestamped path used by export before MotionValues update. */
  smoothingConfig?: CursorSmoothingConfigInput;
  /** Override zoom config */
  zoomConfig?: Partial<ClickZoomConfig>;
  /** The <div> wrapping the video canvas (for live mouse coordinate mapping) */
  canvasRef: React.RefObject<HTMLDivElement>;
  /** The <video> element (for time-based replay) */
  videoRef: React.RefObject<HTMLVideoElement>;
}

/**
 * Live view of the cursor engine, readable without triggering a render.
 * Consumed by the dev-only CursorDebugHUD.
 */
export interface CursorDebugSnapshot {
  cursorX: number;
  cursorY: number;
  zoomX: number;
  zoomY: number;
  scale: number;
  speed: number;
  source: "playback" | "live" | "synthetic";
  interactionState: CursorInteractionState;
}

export interface EventDrivenCursorReturn {
  /** CSS `left` value as MotionValue<string> — "50%" format */
  cursorLeft: MotionValue<string>;
  /** CSS `top` value as MotionValue<string> — "50%" format */
  cursorTop: MotionValue<string>;
  /**
   * Cursor position as a 0..100 percentage of the card, unwrapped.
   *
   * For consumers that need a number rather than a CSS length — a canvas overlay,
   * or anything computing pixels. Derived from the same source as `cursorLeft`,
   * so the two cannot disagree.
   */
  cursorXPct: MotionValue<number>;
  cursorYPct: MotionValue<number>;
  /** Zoom origin X as MotionValue<number> in [0, 1] — for Framer originX */
  zoomOriginX: MotionValue<number>;
  /** Zoom origin Y as MotionValue<number> in [0, 1] — for Framer originY */
  zoomOriginY: MotionValue<number>;
  /** Spring-animated zoom scale MotionValue — pass directly to `scale` */
  zoomScaleMV: MotionValue<number>;
  /** Whether a click zoom is currently active (for UI indicators) */
  isClickZoomActive: boolean;
  /** Active click zoom trigger (for ripple effect placement) */
  activeZoomTrigger: ClickZoomTrigger | null;
  /** Current zoom scale (plain number — for labels only, use zoomScaleMV for transform) */
zoomScale: number;
  /** Cursor type at the current playback position. */
  cursorType: string;
  /**
   * Live pointer speed as a size multiplier, or 1 when idle.
   *
   * Driven by `LiveCursorTracker.speed` through the shared
   * `computeSpeedCursorScale`, so the preview shrinks the cursor on a fast sweep
   * exactly as the export does. 1 during playback and while no pointer sample
   * has arrived — the replay path has its own speed handling in the canvas
   * renderers.
   */
  cursorSpeedScale: MotionValue<number>;
  /**
   * Click-ripple progress in [0,1], or -1 when no ripple is active.
   *
   * Mirrors `computeClickAnimationProgress` (which the export paths call), but
   * driven by the live tracker rather than a recorded click timestamp. Unlike
   * the previous zoom-coupled ripple this is independent of `autoZoom`, so
   * turning auto-zoom off no longer removes the click animation.
   */
  cursorClickProgress: MotionValue<number>;
  /**
   * 1 while the live path has a position it believes in, 0 once the pointer has
   * left the canvas.
   *
   * Mirrors `LiveCursorFrame.visible`. Off-canvas there is nothing truthful to
   * draw, so the overlay hides rather than parking somewhere plausible — which is
   * what the recorded video shows.
   */
  cursorVisible: MotionValue<number>;
  /** Start the playback rAF loop — call when video.play() */
  startPlayback: () => void;
  /** Stop the playback rAF loop — call when video.pause() / ended */
  stopPlayback: () => void;
  /**
   * Sample the recorded cursor track at the video's current time.
   *
   * The rAF loop only runs while the video is playing, so this is what keeps
   * the overlay truthful while paused or scrubbing. Safe to call often.
   */
  syncToVideoTime: () => void;
  /**
   * Pointer move handler — use onPointerMove on the canvas div.
   * Windows-safe: handles touch/pen/mouse via Pointer Events API.
   */
  onCanvasPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  /** Pointer leave handler — releases cursor lock and resets state */
  onCanvasPointerLeave: (e: React.PointerEvent<HTMLDivElement>) => void;
  /**
   * Pointer down handler — fires zoom trigger + sets pointer capture.
   * Use onPointerDown for reliable Windows behaviour.
   */
  onCanvasPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  /** Pointer up handler — releases pointer capture */
  onCanvasPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
  /** Legacy mouse move handler — kept for compatibility */
  onCanvasMouseMove: (e: React.MouseEvent<HTMLDivElement>) => void;
  /** Legacy mouse leave handler */
  onCanvasMouseLeave: () => void;
  /** Legacy click handler — kept for compatibility */
  onCanvasClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  /** Debug snapshot ref — read current state without causing re-renders */
  debugSnapshot: React.MutableRefObject<CursorDebugSnapshot>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper: get pointer position relative to container
// ─────────────────────────────────────────────────────────────────────────────

function getRelativePos(
  clientX: number,
  clientY: number,
  rect: DOMRect
): { x: number; y: number } {
  return {
    x: Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)),
    y: Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100)),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Hook
// ─────────────────────────────────────────────────────────────────────────────

export function useEventDrivenCursor({
  events: rawEvents,
  legacyEvents,
  hasRecording = false,
  isPlaying = false,
  autoZoom = true,
  smooth = true,
  smoothMotion = false,
  smoothingStrength = 50,
  speedScale = false,
  smoothingConfig,
  zoomConfig: zoomConfigOverride,
  canvasRef,
  videoRef,
}: EventDrivenCursorOptions): EventDrivenCursorReturn {
  const zoomConfig: ClickZoomConfig = {
    ...DEFAULT_CLICK_ZOOM_CONFIG,
    ...zoomConfigOverride,
  };

  // Resolve final event list — prefer rawEvents, fall back to converted legacy.
  //
  // Memoized on `legacyEvents`, not recomputed unconditionally: `resolveReplayTrack`
  // caches its spring simulation in a WeakMap keyed on array identity, so
  // producing a fresh array each render defeated the cache and re-simulated the
  // entire recorded track on every render of the host component.
  const sourceEvents: CursorReplayEvent[] = useMemo(
    () =>
      rawEvents
        ? rawEvents
        : legacyEvents
        ? legacyEventsToReplay(legacyEvents)
        : [],
    [rawEvents, legacyEvents]
  );

  // `smoothingConfig` is passed as an object literal by callers, so its identity
  // changes on every render even when nothing about it did. Depend on its
  // serialized contents instead, so the memo below only recomputes when the
  // smoothing settings actually change.
  const smoothingConfigKey = useMemo(
    () => JSON.stringify(smoothingConfig ?? null),
    [smoothingConfig]
  );

  // This is intentionally inside the playback hook: the values below are the
  // values the renderer consumes. Keeping the transform here prevents a raw
  // event stream from bypassing the post-process path generated by the editor.
  const smoothingEngineRef = useRef<CursorSmoothingEngine | null>(null);
  if (!smoothingEngineRef.current) smoothingEngineRef.current = new CursorSmoothingEngine();
  const events = useMemo<CursorReplayEvent[]>(() => {
    if (!smoothingConfig?.enabled || sourceEvents.length < 2) return sourceEvents;
    const resolved = normalizeConfig(smoothingConfig);
    if (resolved.physics.intensity <= 0) return sourceEvents;
    const result = smoothingEngineRef.current!.generateSmoothedPath(
      sourceEvents.map((event) => ({ t: event.time, x: event.x, y: event.y, click: event.type === "click" })),
      smoothingConfig,
    );
    const metadata = [...sourceEvents].sort((a, b) => a.time - b.time);

    // Pre-built O(1) click lookups (exact + epsilon-rounded keys) so we never
    // scan metadata per emitted point.
    const clickByTime = new Map<number, CursorReplayEvent>();
    const clickByRoundedTime = new Map<number, CursorReplayEvent>();
    for (const event of metadata) {
      if (event.type !== "click") continue;
      if (!clickByTime.has(event.time)) clickByTime.set(event.time, event);
      const rounded = Math.round(event.time * 100000) / 100000;
      if (!clickByRoundedTime.has(rounded)) clickByRoundedTime.set(rounded, event);
    }

    let metaIndex = 0;
    return result.smoothedPath.map((point) => {
      while (metaIndex < metadata.length && metadata[metaIndex].time <= point.timestamp + 0.00001) {
        metaIndex++;
      }
      const latest = metaIndex > 0 ? metadata[metaIndex - 1] : metadata[0];
      const click =
        clickByTime.get(point.timestamp) ??
        clickByRoundedTime.get(Math.round(point.timestamp * 100000) / 100000);
      return {
        time: point.timestamp,
        x: point.x,
        y: point.y,
        type: click ? "click" : "move",
        button: click?.button,
        cursorType: latest?.cursorType,
      };
    }) as CursorReplayEvent[];
  }, [sourceEvents, smoothingConfigKey]);

  // ── MotionValues — single source of truth ──────────────────────────────────
  const rawCursorX = useMotionValue(50);
  const rawCursorY = useMotionValue(50);
  const rawZoomX = useMotionValue(50);
  const rawZoomY = useMotionValue(50);
  const rawZoomScale = useMotionValue(1);
  // Derived live-pointer state. Both stay at their neutral value during
  // playback: the replay path gets its speed and click ripple from the recorded
  // timestamps inside the canvas renderers, so driving them here too would
  // double-apply the effects.
  const cursorSpeedScale = useMotionValue(1);
  const cursorClickProgress = useMotionValue(-1);
  // 1 while the live path has a position it believes in, 0 once the pointer has
  // left the canvas. Mirrors `LiveCursorFrame.visible`, which the recording
  // compositor uses to draw nothing rather than pin the cursor to the frame edge.
  const cursorVisible = useMotionValue(1);

  // ── Live pointer tracker ───────────────────────────────────────────────────
  //
  // The causal counterpart to `interpolateReplayAtTime`. Playback replays a
  // finished dataset and is allowed to look ahead; a live pointer has no future
  // to read, so this extrapolates from measured velocity under a bounded
  // horizon. Same class the recording compositor uses
  // (`useHybridRecorder.paintCursorFrame`), so the preview and the recorded
  // video resolve one spring via `cursorSpringConfig.ts`.
  const liveTrackerRef = useRef<LiveCursorTracker | null>(null);
  // Rebuilt when the smoothing settings change, because the spring is resolved
  // in the constructor. Rebuilding clears position state, so the effect below
  // calls `reset()` on the live path rather than springing in from the last
  // known point.
  const liveSmoothingKey = `${smoothMotion ? 1 : 0}:${smoothingStrength}`;
  const liveSmoothingKeyRef = useRef(liveSmoothingKey);
  const makeLiveTracker = useCallback(
    () =>
      new LiveCursorTracker({
        smoothing01: smoothingStrength / 100,
        // Matches the editor's offline `enabled: strength > 0` so "off" means
        // off rather than "a very stiff spring".
        smoothingDisabled: !smoothMotion || smoothingStrength <= 0,
        // DOM pointer events carry no IPC hop, so there is no unobservable
        // pipeline latency to compensate for. The default (22ms) is tuned for
        // the Electron telemetry path and would overshoot here.
        upstreamLatencyMs: 0,
      }),
    [smoothMotion, smoothingStrength]
  );
  if (liveTrackerRef.current === null) liveTrackerRef.current = makeLiveTracker();

  // ── Springs ────────────────────────────────────────────────────────────────
  //
  // `interpolateReplayAtTime` already returns a C1-continuous position every
  // frame: velocity is continuous across every recorded sample, so the position
  // arriving here has nothing left to smooth. A spring in front of it is not
  // smoothing, it is lag — and lag here is very visible, because a pointer
  // crossing the screen at 500 %/sec covers half the screen in 100ms.
  //
  // The `smooth` branch used to run at stiffness 2000 / damping 100, a ~50ms
  // time constant that peaked ~25% of the screen width behind a 500 %/sec
  // sweep. Export has no such spring, so the preview cursor visibly trailed the
  // video it was previewing, despite the "preview == export" contract these
  // files advertise.
  //
  // `smooth: false` therefore bypasses the spring outright rather than running
  // it at some other stiffness — "off" has to mean off, and the Editor (the
  // only caller) already opts out because it feeds positions straight from the
  // replay engine.
  //
  // `smooth: true` is retuned to a ~10ms lag (omega 200 rad/s, critically
  // damped) so it stays useful as a jitter absorber for the live-pointer path,
  // where the input really is bursty, without desyncing from the export.
  const cursorSpring = { stiffness: 20000, damping: 200, mass: 0.5 };

  // Hooks are called unconditionally; the `smooth` choice is applied to the
  // result so the spring's internal state is never torn down and rebuilt.
  const sprungCursorX = useSpring(rawCursorX, cursorSpring);
  const sprungCursorY = useSpring(rawCursorY, cursorSpring);

  const smoothCursorX = smooth ? sprungCursorX : rawCursorX;
  const smoothCursorY = smooth ? sprungCursorY : rawCursorY;

  // Zoom springs are a deliberate, slow transition rather than a pointer
  // follower, so they keep their original tuning.
  const zoomOriginSpring = { stiffness: 160, damping: 26 };
  const smoothZoomX = useSpring(rawZoomX, zoomOriginSpring);
  const smoothZoomY = useSpring(rawZoomY, zoomOriginSpring);

  const zoomScaleMV = useSpring(rawZoomScale, {
    stiffness: 160,
    damping: 26,
  });

  // ── Derived MotionValues ───────────────────────────────────────────────────
  const cursorLeft = useTransform(smoothCursorX, (v) => `${v}%`);
  const cursorTop = useTransform(smoothCursorY, (v) => `${v}%`);
  const zoomOriginX = useTransform(smoothZoomX, (v) => v / 100);
  const zoomOriginY = useTransform(smoothZoomY, (v) => v / 100);

  // ── React state (UI indicators only — low frequency) ──────────────────────
  const [isClickZoomActive, setIsClickZoomActive] = useState(false);
  const [activeZoomTrigger, setActiveZoomTrigger] = useState<ClickZoomTrigger | null>(null);
  const [zoomScale, setZoomScale] = useState(1);
  const [cursorType, setCursorType] = useState("default");

  // ── Live pointer rAF loop ──────────────────────────────────────────────────
  //
  // Pointer events arrive at whatever rate the OS reports, which is neither the
  // display's refresh rate nor steady. Sampling the tracker on rAF is what turns
  // that into one position per painted frame, with the spring filling the gaps.
  // Idle when there is a recording or during playback — those paths own the
  // position — so this costs nothing while reviewing a take.
  const liveRafRef = useRef<number | null>(null);
  const speedScaleRef = useRef(speedScale);
  useEffect(() => { speedScaleRef.current = speedScale; }, [speedScale]);

  // ── Refs ──────────────────────────────────────────────────────────────────
  const playbackRafRef = useRef<number | null>(null);
  const prevVideoTimeRef = useRef<number>(-1);
  /** Video time (s) at which the last recorded click fired, for the replay ripple. */
  const lastClickTimeRef = useRef<number>(-1);
  const clickZoomTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoZoomRef = useRef(autoZoom);
  const eventsRef = useRef(events);
  const hasRecordingRef = useRef(hasRecording);
  const isPlayingRef = useRef(isPlaying);
  const zoomConfigRef = useRef(zoomConfig);

  // Swap in a tracker built for the new smoothing setting. `reset()` on the old
  // one is what prevents the first sample after a slider drag from springing
  // across the canvas from wherever the cursor used to be.
  useEffect(() => {
    if (liveSmoothingKeyRef.current === liveSmoothingKey) return;
    liveSmoothingKeyRef.current = liveSmoothingKey;
    liveTrackerRef.current?.reset();
    liveTrackerRef.current = makeLiveTracker();
  }, [liveSmoothingKey, makeLiveTracker]);

  // ── WINDOWS FIX: refs for zoom active state — never stale inside callbacks ──
  const isClickZoomActiveRef = useRef(false);
  const activeZoomTriggerRef = useRef<ClickZoomTrigger | null>(null);
  const cursorTypeRef = useRef("default");

  const updateCursorType = useCallback((nextType: string | null) => {
    const next = nextType || "default";
    if (cursorTypeRef.current === next) return;
    cursorTypeRef.current = next;
    setCursorType(next);
  }, []);

  // ── Interaction state machine ──────────────────────────────────────────────
  const interactionStateRef = useRef<CursorInteractionState>("idle");
  const capturedPointerIdRef = useRef<number | null>(null);
  // Last position the live loop published. `pointerleave` carries no coordinates,
  // so this is what gets stamped as the off-canvas sample.
  const lastXRef = useRef(50);
  const lastYRef = useRef(50);

  useEffect(() => { autoZoomRef.current = autoZoom; }, [autoZoom]);
  useEffect(() => { eventsRef.current = events; }, [events]);

  // The track playback actually reads. Identical to `events` unless spring
  // smoothing is on, in which case it is the same precomputed array every export
  // path renders — so the preview cursor and the exported cursor are the same
  // cursor, which is the whole point of resolving this through
  // `resolveReplayTrack` rather than adding a spring in front of the position.
  const replayTrack = useMemo(
    () => resolveReplayTrack(events, smoothMotion, smoothingStrength / 100),
    [events, smoothMotion, smoothingStrength],
  );
  const replayTrackRef = useRef(replayTrack);
  useEffect(() => { replayTrackRef.current = replayTrack; }, [replayTrack]);
  useEffect(() => { hasRecordingRef.current = hasRecording; }, [hasRecording]);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
  useEffect(() => { zoomConfigRef.current = zoomConfig; }, [zoomConfig]);

  // ── Debug snapshot ─────────────────────────────────────────────────────────
  const resetLiveInteractionState = useCallback(() => {
    // The pointer is gone, so there is nothing left to sample — stop the loop
    // rather than leaving an idle rAF running for the rest of the session. The
    // next `pointermove` re-arms it.
    if (liveRafRef.current !== null) {
      cancelAnimationFrame(liveRafRef.current);
      liveRafRef.current = null;
    }
    rawZoomX.set(50);
    rawZoomY.set(50);
    rawZoomScale.set(1);
    // Only hide the overlay for a live pointer. The Editor hides the OS cursor
    // over the whole canvas zone whenever replacement is on, so clearing this
    // during playback left the user with no cursor at all while the replay ran
    // — and the debug HUD still reported the overlay as active.
    if (!hasRecordingRef.current) {
      cursorVisible.set(0);
    }
    cursorSpeedScale.set(1);
    cursorClickProgress.set(-1);
    isClickZoomActiveRef.current = false;
    activeZoomTriggerRef.current = null;
    setIsClickZoomActive(false);
    setActiveZoomTrigger(null);
    setZoomScale(1);
    interactionStateRef.current = "idle";
  }, [rawZoomX, rawZoomY, rawZoomScale, cursorVisible, cursorSpeedScale, cursorClickProgress]);

  const debugSnapshot = useRef<CursorDebugSnapshot>({
    cursorX: 50,
    cursorY: 50,
    zoomX: 50,
    zoomY: 50,
    scale: 1,
    speed: 0,
    source: "synthetic" as "playback" | "live" | "synthetic",
    interactionState: "idle" as CursorInteractionState,
  });

  // ── Core updater — single point where cursor + zoom are set together ───────
  const applyState = useCallback(
    (
      cursorX: number,
      cursorY: number,
      zoomX: number,
      zoomY: number,
      scale: number,
      trigger: ClickZoomTrigger | null,
      source: "playback" | "live" | "synthetic"
    ) => {
      rawCursorX.set(cursorX);
      rawCursorY.set(cursorY);
      rawZoomX.set(zoomX);
      rawZoomY.set(zoomY);
      rawZoomScale.set(scale);

      debugSnapshot.current = {
        cursorX, cursorY, zoomX, zoomY, scale,
        speed: 0,
        source,
        interactionState: interactionStateRef.current,
      };

      // Update refs FIRST (synchronous — no stale closure risk in callbacks)
      isClickZoomActiveRef.current = !!trigger;
      activeZoomTriggerRef.current = trigger;

      // Schedule React state updates (batched, triggers UI re-render)
      setIsClickZoomActive(!!trigger);
      setActiveZoomTrigger(trigger);
      setZoomScale(scale);
    },
    [rawCursorX, rawCursorY, rawZoomX, rawZoomY, rawZoomScale]
  );

  // ── Playback loop ──────────────────────────────────────────────────────────
  const startPlayback = useCallback(() => {
    // Idempotent by design: the host re-arms on the video's own `play` event,
    // which can fire more than once per gesture. Never stack rAF loops.
    if (playbackRafRef.current !== null) {
      cancelAnimationFrame(playbackRafRef.current);
      playbackRafRef.current = null;
    }
    if (liveRafRef.current !== null) {
      cancelAnimationFrame(liveRafRef.current);
      liveRafRef.current = null;
    }
    prevVideoTimeRef.current = -1;
    lastClickTimeRef.current = -1;

    // Playback owns the pointer from here: there is no live interaction to
    // report, so reset the state machine instead of leaving the last
    // pointer-interaction value latched for the whole replay.
    interactionStateRef.current = "hovering";

    // A loaded take has a cursor in it. `resetLiveInteractionState` hides the
    // overlay when the pointer leaves the canvas, and the Editor hides the OS
    // cursor over the canvas zone — so without re-arming here, pressing play
    // with the pointer outside the card replayed with no cursor at all.
    if (hasRecordingRef.current) {
      cursorVisible.set(1);
    }

    if (eventsRef.current.length > 0) {
      const first = eventsRef.current[0];
      rawCursorX.set(first.x);
      rawCursorY.set(first.y);
      rawZoomX.set(first.x);
      rawZoomY.set(first.y);
    }

    const tick = () => {
      const video = videoRef.current;
      if (!video || video.paused || video.ended) return;

      const vt = video.currentTime;
      const prevVt = prevVideoTimeRef.current;
      prevVideoTimeRef.current = vt;

      const state = interpolateReplayAtTime(replayTrackRef.current, vt, prevVt);

      if (autoZoomRef.current) {
        const targetScale = resolveClickZoomScale(
          state.activeZoom,
          vt,
          zoomConfigRef.current,
          state.velocity
        );

        const zoomX = state.activeZoom ? state.activeZoom.centerX : state.x;
        const zoomY = state.activeZoom ? state.activeZoom.centerY : state.y;

        // During an active session, smoothly follow the cursor so the zoom
        // tracks ongoing movement rather than staying locked on the original click point.
        // We lerp between the click center and current cursor pos based on velocity.
        let effectiveZoomX = zoomX;
        let effectiveZoomY = zoomY;
        if (state.activeZoom && state.velocity > 0.5) {
          const followStrength = Math.min(1, (state.velocity - 0.5) / 10); // 0–1
          effectiveZoomX = zoomX + (state.x - zoomX) * followStrength * 0.45;
          effectiveZoomY = zoomY + (state.y - zoomY) * followStrength * 0.45;
        }

        effectiveZoomX = clampZoomOrigin(effectiveZoomX, targetScale);
        effectiveZoomY = clampZoomOrigin(effectiveZoomY, targetScale);

        applyState(
          state.x, state.y,
          effectiveZoomX, effectiveZoomY,
          targetScale,
          state.activeZoom,
          eventsRef.current.length > 0 ? "playback" : "synthetic"
        );
} else {
        rawCursorX.set(state.x);
        rawCursorY.set(state.y);
        rawZoomScale.set(1);
        debugSnapshot.current = {
          cursorX: state.x, cursorY: state.y,
          zoomX: state.x, zoomY: state.y,
          scale: 1,
          speed: state.velocity,
          source: eventsRef.current.length > 0 ? "playback" : "synthetic",
          interactionState: interactionStateRef.current,
        };
      }
// Visibility, speed scale and the click ripple are all derivable from the
      // recorded track, and the Editor's overlay `<motion.div>`s are their
      // consumers. They used to be pinned to 1 / -1 here on the assumption that
      // "the canvas renderers draw them instead" — true for the export path,
      // false for the Editor, which showed no ripple and no speed scaling for
      // the whole replay. Deriving them from `state` keeps preview == export.
      cursorVisible.set(1);
      cursorSpeedScale.set(
        computeSpeedCursorScale(state.velocity, speedScaleRef.current)
      );

      if (state.clickFired) {
        lastClickTimeRef.current = vt;
        cursorClickProgress.set(0);
      } else if (cursorClickProgress.get() >= 0) {
        // Advance the ripple on the video clock so it lasts exactly
        // CLICK_ANIMATION_DURATION of recorded time rather than wall-clock time.
        // -1 means "no ripple", matching `LiveCursorTracker.clickProgressAt`.
        const elapsed = (vt - lastClickTimeRef.current) / CLICK_ANIMATION_DURATION;
        cursorClickProgress.set(elapsed > 1 ? -1 : elapsed);
      }

      updateCursorType(state.cursorType);

      playbackRafRef.current = requestAnimationFrame(tick);
    };

    playbackRafRef.current = requestAnimationFrame(tick);
  }, [videoRef, rawCursorX, rawCursorY, rawZoomX, rawZoomY, rawZoomScale, cursorSpeedScale, cursorClickProgress, cursorVisible, applyState, updateCursorType]);

  const stopPlayback = useCallback(() => {
    if (playbackRafRef.current !== null) {
      cancelAnimationFrame(playbackRafRef.current);
      playbackRafRef.current = null;
    }
    // The live loop must not run alongside playback — both would write
    // `rawCursorX/Y` and the last writer per frame would win.
    if (liveRafRef.current !== null) {
      cancelAnimationFrame(liveRafRef.current);
      liveRafRef.current = null;
    }
    cursorSpeedScale.set(1);
    cursorClickProgress.set(-1);
    rawZoomScale.set(1);
    isClickZoomActiveRef.current = false;
    activeZoomTriggerRef.current = null;
    setIsClickZoomActive(false);
    setActiveZoomTrigger(null);
    setZoomScale(1);
  }, [rawZoomScale, cursorSpeedScale, cursorClickProgress]);

  // ── Live pointer loop ──────────────────────────────────────────────────────
  //
  // Reads the tracker on the frame clock and publishes one position per painted
  // frame. `sample()` is a pure read for a repeated timestamp, so a stalled
  // telemetry-equivalent (no pointer movement) holds instead of drifting.
  const startLiveLoop = useCallback(() => {
    if (liveRafRef.current !== null) return;
    // Idempotent by design: pointer handlers can fire several times before the
    // first frame, and `startPlayback` re-arms on every `play` event.
    if (hasRecordingRef.current || isPlayingRef.current) return;

    const tick = () => {
      liveRafRef.current = null;
      if (hasRecordingRef.current || isPlayingRef.current) return;

      const tracker = liveTrackerRef.current;
      if (!tracker) return;

      const frame = tracker.sample(performance.now());

      if (frame.hasTarget) {
        rawCursorX.set(frame.x);
        rawCursorY.set(frame.y);
        lastXRef.current = frame.x;
        lastYRef.current = frame.y;
        cursorVisible.set(frame.visible ? 1 : 0);
        cursorClickProgress.set(frame.clickProgress);
        cursorSpeedScale.set(
          computeSpeedCursorScale(frame.speed, speedScaleRef.current)
        );

        // The pointer left the canvas. There is nothing truthful to draw and no
        // position to interpolate toward, so hold — mirroring `paintCursorFrame`,
        // where the recorded video shows no cursor and the painter draws nothing.
        if (frame.visible && autoZoomRef.current && !isClickZoomActiveRef.current) {
          rawZoomX.set(frame.x);
          rawZoomY.set(frame.y);
          rawZoomScale.set(zoomConfigRef.current.hoverScale);
        }

        debugSnapshot.current = {
          cursorX: frame.x,
          cursorY: frame.y,
          zoomX: rawZoomX.get(),
          zoomY: rawZoomY.get(),
          scale: rawZoomScale.get(),
          speed: frame.speed,
          source: "live",
          interactionState: interactionStateRef.current,
        };
      }

      liveRafRef.current = requestAnimationFrame(tick);
    };

    liveRafRef.current = requestAnimationFrame(tick);
  }, [rawCursorX, rawCursorY, rawZoomX, rawZoomY, rawZoomScale, cursorSpeedScale, cursorClickProgress]);

  // ── Paused / scrubbed sampler ─────────────────────────────────────────────
  // tick() only runs while the video is playing, so without this the overlay
  // stays frozen on the last played frame whenever playback is paused or the
  // playhead is dragged. Sampling on demand keeps preview == recorded timeline.
  const syncToVideoTime = useCallback(() => {
    const video = videoRef.current;
    // With no recorded track the live pointer handlers own the position; there
    // is nothing to scrub to, and interpolateReplayAtTime would otherwise
    // substitute its synthetic drift path.
    if (!video || eventsRef.current.length === 0) return;

    const state = interpolateReplayAtTime(replayTrackRef.current, video.currentTime, -1);
    rawCursorX.set(state.x);
    rawCursorY.set(state.y);
    // A scrubbed or paused frame is a recorded frame, so the cursor belongs on
    // screen. `startPlayback` re-arms this too; scrubbing without ever pressing
    // play goes through here instead.
    cursorVisible.set(1);
    cursorSpeedScale.set(
      computeSpeedCursorScale(state.velocity, speedScaleRef.current)
    );
    updateCursorType(state.cursorType);
    debugSnapshot.current = {
      cursorX: state.x,
      cursorY: state.y,
      zoomX: rawZoomX.get(),
      zoomY: rawZoomY.get(),
      scale: rawZoomScale.get(),
      speed: state.velocity,
      source: eventsRef.current.length > 0 ? "playback" : "synthetic",
      interactionState: interactionStateRef.current,
    };
  }, [videoRef, rawCursorX, rawCursorY, rawZoomX, rawZoomY, rawZoomScale, cursorVisible, cursorSpeedScale, updateCursorType]);

  // ─────────────────────────────────────────────────────────────────────────
  // Zoom trigger — single function, called from both pointer and legacy handlers
  // ─────────────────────────────────────────────────────────────────────────

  const fireZoomTrigger = useCallback(
    (x: number, y: number) => {
      // Stamp the click into the tracker before the `autoZoom` bail-out. The
      // ripple is a click effect, not a zoom effect: gating it on auto-zoom meant
      // turning zoom off silently removed it, while the export paths draw it from
      // `clickAnimationEnabled` regardless.
      //
      // Skipped when playback owns the position — there the ripple comes from the
      // recorded click timestamp, and the playback loop resets this MotionValue
      // every frame anyway.
      if (!hasRecordingRef.current && !isPlayingRef.current) {
        liveTrackerRef.current?.push({ x, y, at: performance.now(), click: true });
        cursorClickProgress.set(0);
      }

      // A click while the replay is running must not create a wall-clock trigger:
      // the rAF loop is already writing `rawZoomScale` from the recorded track,
      // so this would fight it for the length of the whole zoom session. Live
      // clicks come from the pointer handlers, which return early when playing.
      if (hasRecordingRef.current || isPlayingRef.current) return;

      if (!autoZoomRef.current) return;

      // For live interactions, create a fresh trigger with wall-clock key
      const liveTrigger: ClickZoomTrigger = {
        centerX: x,
        centerY: y,
        triggeredAt: Date.now(),
        eventTime: 0,
      };

      interactionStateRef.current = "zoomTriggered";
      const clickScale = zoomConfigRef.current.clickScale;
      applyState(
        x,
        y,
        clampZoomOrigin(x, clickScale),
        clampZoomOrigin(y, clickScale),
        clickScale,
        liveTrigger,
        "live"
      );

      if (clickZoomTimeoutRef.current) clearTimeout(clickZoomTimeoutRef.current);

      // Session total duration: holdDuration + idleBeforeFade + fadeOut
      const holdMs = zoomConfigRef.current.holdDuration * 1000;
      const idleMs = zoomConfigRef.current.idleBeforeFadeMs ?? 800;
      const fadeMs = zoomConfigRef.current.fadeOutDuration ?? 400;
      const totalSessionMs = holdMs + idleMs + fadeMs;

      clickZoomTimeoutRef.current = setTimeout(() => {
        rawZoomScale.set(hasRecordingRef.current ? 1 : zoomConfigRef.current.hoverScale);
        isClickZoomActiveRef.current = false;
        activeZoomTriggerRef.current = null;
        setIsClickZoomActive(false);
        setActiveZoomTrigger(null);
        interactionStateRef.current = "hovering";
      }, totalSessionMs);
    },
    [applyState, rawZoomScale, cursorClickProgress]
  );

  // ─────────────────────────────────────────────────────────────────────────
  // Pointer event handlers (Windows-safe)
  // ─────────────────────────────────────────────────────────────────────────

  const onCanvasPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (hasRecordingRef.current) return;
      // FIX: Block live-mouse updates during playback — cursor data comes from
      // the recorded timeline (startPlayback RAF loop), not live mouse position.
      if (isPlayingRef.current) return;
      if (!e.isPrimary) return;

      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;

      const { x, y } = getRelativePos(e.clientX, e.clientY, rect);

      // Hand the raw position to the tracker and let the rAF loop decide what
      // gets painted. Writing `rawCursorX` here instead would give the live path
      // no spring, no velocity estimate and no off-frame hold — and the preview
      // would disagree with the recorded video at the same cursor settings.
      liveTrackerRef.current?.push({ x, y, at: performance.now() });
      startLiveLoop();

      if (interactionStateRef.current === "idle") {
        interactionStateRef.current = "hovering";
      }
      cursorVisible.set(1);
    },
    [canvasRef, startLiveLoop, cursorVisible]
  );

  const onCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!e.isPrimary) return;

      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;

      const { x, y } = getRelativePos(e.clientX, e.clientY, rect);

      // Set pointer capture — critical on Windows to prevent event loss
      // when the pointer moves rapidly outside the container boundary
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
        capturedPointerIdRef.current = e.pointerId;
        interactionStateRef.current = "zoomArmed";
      } catch {
        // setPointerCapture can fail in sandboxed environments — graceful fallback
      }

      fireZoomTrigger(x, y);
    },
    [canvasRef, fireZoomTrigger]
  );

  const onCanvasPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!e.isPrimary) return;
      try {
        if (capturedPointerIdRef.current !== null) {
          e.currentTarget.releasePointerCapture(capturedPointerIdRef.current);
          capturedPointerIdRef.current = null;
        }
      } catch {
        // Ignore
      }
      if (
        interactionStateRef.current === "zoomArmed" ||
        interactionStateRef.current === "zoomTriggered"
      ) {
        interactionStateRef.current = "keyframeCommitted";
      }
    },
    []
  );

  const onCanvasPointerLeave = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!e.isPrimary) return;
      if (hasRecordingRef.current) return;

      try {
        if (capturedPointerIdRef.current !== null) {
          e.currentTarget.releasePointerCapture(capturedPointerIdRef.current);
          capturedPointerIdRef.current = null;
        }
      } catch {
        // Ignore
      }

      // Off-canvas, not "back to the middle". The tracker holds the last real
      // position and reports `visible: false`, which is what `paintCursorFrame`
      // draws for a cursor that has left the captured region — nothing. Snapping
      // to 50/50 was the same border-slide artifact the tracker exists to prevent,
      // just pointed at the centre instead of the edge.
      const last = liveTrackerRef.current;
      if (last?.hasTarget) {
        last.push({ x: lastXRef.current, y: lastYRef.current, at: performance.now(), visible: false });
      }

      resetLiveInteractionState();
    },
    [resetLiveInteractionState]
  );

  // ─────────────────────────────────────────────────────────────────────────
  // Legacy mouse handlers — delegate to pointer logic, stale-closure safe
  // ─────────────────────────────────────────────────────────────────────────

  const onCanvasMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (hasRecordingRef.current) return;
      // FIX: Block live-mouse updates during playback.
      if (isPlayingRef.current) return;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      const { x, y } = getRelativePos(e.clientX, e.clientY, rect);

      // Same tracker as the pointer path. Writing the MotionValue directly here
      // would leave the legacy path on a different cursor model than the primary
      // one, which is how the two drifted apart in the first place.
      liveTrackerRef.current?.push({ x, y, at: performance.now() });
      startLiveLoop();
      cursorVisible.set(1);
    },
    [canvasRef, startLiveLoop, cursorVisible]
  );

  const onCanvasMouseLeave = useCallback(() => {
    if (hasRecordingRef.current) return;

    const last = liveTrackerRef.current;
    if (last?.hasTarget) {
      last.push({ x: lastXRef.current, y: lastYRef.current, at: performance.now(), visible: false });
    }

    resetLiveInteractionState();
  }, [resetLiveInteractionState]);

  const onCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!autoZoomRef.current) return;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      const { x, y } = getRelativePos(e.clientX, e.clientY, rect);
      // Avoid double-trigger: onPointerDown already fires in normal flow
      // Only fire if the state machine hasn't already processed this interaction
      if (
        interactionStateRef.current !== "zoomTriggered" &&
        interactionStateRef.current !== "keyframeCommitted"
      ) {
        fireZoomTrigger(x, y);
      }
    },
    [canvasRef, fireZoomTrigger]
  );

  // ── Cleanup ────────────────────────────────────────────────────────────────
  useEffect(() => {
    return () => {
      stopPlayback();
      smoothingEngineRef.current?.dispose();
      if (clickZoomTimeoutRef.current) clearTimeout(clickZoomTimeoutRef.current);
    };
  }, [stopPlayback]);

  return {
    cursorLeft,
    cursorTop,
    // Raw numeric position, as a 0..100 percentage of the card.
    //
    // `cursorLeft`/`cursorTop` are `useTransform`s that stringify to `"42%"`
    // because that is what a DOM `left` wants. A canvas overlay needs the number,
    // and re-parsing the string every animation frame would be both wasteful and
    // a place for the two representations to drift.
    cursorXPct: rawCursorX,
    cursorYPct: rawCursorY,
    zoomOriginX,
    zoomOriginY,
    zoomScaleMV,
    isClickZoomActive,
    activeZoomTrigger,
zoomScale,
    cursorType,
    cursorSpeedScale,
    cursorClickProgress,
    cursorVisible,
    startPlayback,
    stopPlayback,
    syncToVideoTime,
    onCanvasPointerMove,
    onCanvasPointerLeave,
    onCanvasPointerDown,
    onCanvasPointerUp,
    onCanvasMouseMove,
    onCanvasMouseLeave,
    onCanvasClick,
    debugSnapshot,
  };
}
