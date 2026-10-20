import { useEffect, useRef } from "react";

/**
 * Calls `callback` on every rAF tick while `active` is true.
 * The callback receives the delta time in seconds since the last tick.
 * Automatically cleans up on unmount or when `active` becomes false.
 */
export function useAnimationFrame(callback: (deltaTime: number) => void, active = true): void {
  const cbRef = useRef(callback);
  cbRef.current = callback;

  useEffect(() => {
    if (!active) return;

    let raf = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;
      cbRef.current(dt);
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);
}
