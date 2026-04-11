import { useCallback, useEffect, useRef, useState } from "react";
import { clamp } from "@/utils/interpolate";

interface UsePlaybackOptions {
  duration: number;
  onTimeUpdate?: (time: number) => void;
}

export function usePlayback({ duration, onTimeUpdate }: UsePlaybackOptions) {
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);
  const safeDuration = (() => {
    const nextDuration = Number(duration) || 0;
    return nextDuration > 0 ? nextDuration : 0;
  })();

  const seek = useCallback(
    (time: number) => {
      const next = clamp(Number(time) || 0, 0, safeDuration);
      setCurrentTime(next);
      onTimeUpdate?.(next);
    },
    [onTimeUpdate, safeDuration]
  );

  const pause = useCallback(() => {
    setIsPlaying(false);
  }, []);

  const play = useCallback(() => {
    if (safeDuration <= 0) return;
    setIsPlaying(true);
  }, [safeDuration]);

  const toggle = useCallback(() => {
    setIsPlaying((prev) => {
      if (!prev && safeDuration <= 0) return prev;
      return !prev;
    });
  }, [safeDuration]);

  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      lastTsRef.current = null;
      return;
    }

    const step = (ts: number) => {
      if (lastTsRef.current == null) lastTsRef.current = ts;
      const deltaSec = (ts - lastTsRef.current) / 1000;
      lastTsRef.current = ts;

      setCurrentTime((prev) => {
        const next = clamp(prev + deltaSec, 0, safeDuration);
        onTimeUpdate?.(next);
        if (next >= safeDuration) {
          setIsPlaying(false);
          return safeDuration;
        }
        return next;
      });

      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);

    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      lastTsRef.current = null;
    };
  }, [isPlaying, onTimeUpdate, safeDuration]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA"].includes(target.tagName)) return;
      e.preventDefault();
      toggle();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggle]);

  return {
    currentTime,
    isPlaying,
    play,
    pause,
    toggle,
    seek,
    setCurrentTime: seek,
  };
}

