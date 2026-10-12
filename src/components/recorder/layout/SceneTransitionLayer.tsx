/**
 * SceneTransitionLayer — animates a cut between two capture scenes.
 *
 * `sceneStore.activateScene` was a synchronous `set({ activeSceneId })`, so
 * switching scenes was an instant swap with a spring toast over the top. The
 * seven `SceneTransitionType` values existed and were never read.
 *
 * This layer gives them a renderer. Both layers stay mounted for the duration
 * and the transforms come from `evaluateSceneTransition` — the same function an
 * export pass uses, so the animation on screen and the one in the file match.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import {
  evaluateSceneTransition,
  isTransitionComplete,
  clampTransitionDuration,
  type SceneTransitionState,
} from "@/lib/sceneTransitions";
import type { SceneTransitionType } from "@/types/scene";

/**
 * How often the transition is re-evaluated.
 *
 * The animation is driven by an interval rather than CSS or framer-motion
 * springs because the *export* needs the same curve sampled at arbitrary times,
 * and driving both from one clock is the only way to keep them honest.
 */
const FRAME_MS = 1000 / 60;

export interface SceneTransitionLayerProps {
  /** Scene currently being shown. A change starts a transition. */
  sceneId: string;
  transitionType: SceneTransitionType;
  transitionDuration: number;
  /** Renders one scene's content. Called with the scene id being rendered. */
  children: (sceneId: string) => React.ReactNode;
  className?: string;
}

export default function SceneTransitionLayer({
  sceneId,
  transitionType,
  transitionDuration,
  children,
  className,
}: SceneTransitionLayerProps) {
  const reducedMotion = useReducedMotion();
  const duration = clampTransitionDuration(transitionDuration);

  // The outgoing scene stays rendered for the length of the transition, which is
  // the whole reason this needs two layers: a crossfade or slide cannot be
  // expressed once the previous element has been unmounted.
  const [previousSceneId, setPreviousSceneId] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(duration);
  const startedAtRef = useRef<number | null>(null);

  const previousRef = useRef(sceneId);
  previousRef.current = sceneId;

  useEffect(() => {
    if (previousRef.current === sceneId) return;

    const from = previousRef.current;
    previousRef.current = sceneId;

    // A cut (or reduced motion) skips the two-layer dance entirely — holding a
    // stale scene on screen for 250ms with nothing crossfading into it is worse
    // than an instant swap.
    if (transitionType === "none" || reducedMotion) {
      setPreviousSceneId(null);
      setElapsed(duration);
      return;
    }

    setPreviousSceneId(from);
    setElapsed(0);
    startedAtRef.current = null;
  }, [sceneId, transitionType, reducedMotion, duration]);

  useEffect(() => {
    if (previousSceneId === null) return;

    const timer = window.setInterval(() => {
      const now = performance.now();
      if (startedAtRef.current === null) startedAtRef.current = now;
      const next = now - startedAtRef.current;

      if (isTransitionComplete(transitionType, duration, next)) {
        window.clearInterval(timer);
        // Drop the outgoing layer only once it is fully faded, or the swap shows
        // through as a hard cut at the end of the animation.
        setPreviousSceneId(null);
        setElapsed(duration);
        return;
      }
      setElapsed(next);
    }, FRAME_MS);

    return () => window.clearInterval(timer);
  }, [previousSceneId, transitionType, duration]);

  const state: SceneTransitionState = useMemo(
    () =>
      evaluateSceneTransition(
        transitionType,
        duration,
        // With no outgoing layer the incoming scene is simply settled.
        previousSceneId === null ? duration : elapsed
      ),
    [transitionType, duration, elapsed, previousSceneId]
  );

  const transitioning = previousSceneId !== null;

  return (
    <div className={cn("relative size-full overflow-hidden", className)}>
      {/* Outgoing. `pointer-events-none` so a half-transparent scene cannot
          swallow clicks meant for the one fading in. */}
      <AnimatePresence>
        {previousSceneId !== null && (
          <motion.div
            key={previousSceneId}
            className="absolute inset-0 pointer-events-none"
            style={{
              opacity: state.outgoing.opacity,
              x: `${state.outgoing.offsetX * 100}%`,
              scale: state.outgoing.scale,
            }}
          >
            {children(previousSceneId)}
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div
        className="absolute inset-0"
        style={{
          opacity: state.incoming.opacity,
          x: `${state.incoming.offsetX * 100}%`,
          scale: state.incoming.scale,
        }}
      >
        {children(sceneId)}
      </motion.div>

      {/* The black wash sits above both layers — it is the transition's own
          surface, not a property of either scene. */}
      {state.blackOverlay > 0 && (
        <div
          className="absolute inset-0 pointer-events-none z-10 bg-black"
          style={{ opacity: state.blackOverlay }}
        />
      )}

      {/* Exposed for the recorder's own gating: whether a swap is still in
          flight, so it can hold the "scene switched" toast until it lands. */}
      <span hidden data-transitioning={transitioning} />
    </div>
  );
}