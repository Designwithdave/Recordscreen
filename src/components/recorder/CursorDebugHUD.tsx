/**
 * CursorDebugHUD — dev-only live view of the custom-cursor engine.
 *
 * The overlay itself is invisible when it is broken: if nothing writes
 * `rawCursorX/Y` the replacement cursor silently sits at its 50%/50% default
 * while the OS cursor stays hidden. This panel makes that state observable so
 * a regression is diagnosed in one frame instead of by guessing.
 *
 * Reads `debugSnapshot` through its own rAF loop and writes straight to
 * `textContent` — the engine updates at playback frame rate, so routing it
 * through React state would re-render the editor for no reason.
 *
 * The `frozen` badge is the important one: playback is running but the sampled
 * position has not moved for >400ms, which is exactly what a detached replay
 * loop looks like.
 *
 * Gated at the call site with `import.meta.env.DEV`; this file is never
 * rendered in a production build.
 */

import { Fragment, useEffect, useRef, type MutableRefObject } from "react";
import type { CursorDebugSnapshot } from "@/hooks/useEventDrivenCursor";

const ROW_LABELS = [
  "overlay",
  "os cursor",
  "source",
  "has recording",
  "playing",
  "events",
  "cursor %",
  "speed %/s",
  "zoom origin %",
  "zoom scale",
  "state",
] as const;

const BADGE_INDEX = ROW_LABELS.length;

export interface CursorDebugHUDProps {
  snapshot: MutableRefObject<CursorDebugSnapshot>;
  /** `useEventDrivenCursor({ hasRecording })` — blocks live pointer tracking */
  hasRecording: boolean;
  isPlaying: boolean;
  /** Inspector "Replace OS Cursor" toggle */
  customCursorOn: boolean;
  /** Recorded replay events available to the engine */
  eventCount: number;
}

export function CursorDebugHUD({
  snapshot,
  hasRecording,
  isPlaying,
  customCursorOn,
  eventCount,
}: CursorDebugHUDProps) {
  const valueRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const lastPosRef = useRef<{ x: number; y: number } | null>(null);
  const frozenSinceRef = useRef<number | null>(null);

  useEffect(() => {
    let raf = 0;

    const tick = (ts: number) => {
      const state = snapshot.current;
      const els = valueRefs.current;

      const prev = lastPosRef.current;
      if (!prev || prev.x !== state.cursorX || prev.y !== state.cursorY) {
        lastPosRef.current = { x: state.cursorX, y: state.cursorY };
        frozenSinceRef.current = null;
      } else if (frozenSinceRef.current === null) {
        frozenSinceRef.current = ts;
      }
      const frozenMs = frozenSinceRef.current === null ? 0 : ts - frozenSinceRef.current;
      const isFrozen = isPlaying && frozenMs > 400;

      const values = [
        customCursorOn ? "on" : "off",
        customCursorOn ? "hidden" : "visible",
        state.source,
        hasRecording ? "yes" : "no",
        isPlaying ? "yes" : "no",
        String(eventCount),
        `${state.cursorX.toFixed(2)}, ${state.cursorY.toFixed(2)}`,
        // Non-zero here with `source: live` is the check that the pointer path is
        // running the tracker rather than writing raw DOM positions — the old
        // path had no velocity to report at all.
        state.speed.toFixed(1),
        `${state.zoomX.toFixed(2)}, ${state.zoomY.toFixed(2)}`,
        state.scale.toFixed(3),
        state.interactionState,
      ];

      for (let i = 0; i < values.length; i++) {
        const el = els[i];
        if (el && el.textContent !== values[i]) el.textContent = values[i];
      }

      const badge = els[BADGE_INDEX];
      if (badge) {
        const text = isFrozen ? `frozen ${Math.round(frozenMs)}ms` : "live";
        if (badge.textContent !== text) badge.textContent = text;
        const tone = isFrozen
          ? "font-semibold text-rose-300"
          : "font-semibold text-emerald-300";
        if (badge.className !== tone) badge.className = tone;
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [snapshot, hasRecording, isPlaying, customCursorOn, eventCount]);

  return (
    <div className="pointer-events-none fixed bottom-3 right-3 z-[9999] w-[236px] rounded-lg border border-white/15 bg-black/85 p-2 font-mono text-[10px] leading-[1.5] text-white/80 shadow-2xl backdrop-blur">
      <div className="mb-1.5 flex items-center justify-between border-b border-white/10 pb-1">
        <span className="text-[9px] uppercase tracking-[0.16em] text-white/45">
          cursor debug · dev
        </span>
        <span ref={(el) => { valueRefs.current[BADGE_INDEX] = el; }}>live</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-2">
        {ROW_LABELS.map((label, index) => (
          <Fragment key={label}>
            <dt className="text-white/45">{label}</dt>
            <dd
              className="truncate text-right tabular-nums"
              ref={(el) => { valueRefs.current[index] = el; }}
            />
          </Fragment>
        ))}
      </dl>
    </div>
  );
}

export default CursorDebugHUD;
