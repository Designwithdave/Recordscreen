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

  const seek = useCallback(
    (time: number) => {
      const next = clamp(time, 0, duration);
      setCurrentTime(next);
      onTimeUpdate?.(next);
    },
    [duration, onTimeUpdate]
  );

  const pause = useCallback(() => {
    setIsPlaying(false);
  }, []);

  const play = useCallback(() => {
    if (duration <= 0) return;
    setIsPlaying(true);
  }, [duration]);

  const toggle = useCallback(() => {
    setIsPlaying((prev) => !prev);
  }, []);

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
        const next = clamp(prev + deltaSec, 0, duration);
        onTimeUpdate?.(next);
        if (next >= duration) {
          setIsPlaying(false);
          return duration;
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
  }, [duration, isPlaying, onTimeUpdate]);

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

