/**
 * Playback Timeline — renderer feature
 *
 * React hook that manages video playback state and timeline scrubbing.
 *
 * Responsibilities:
 *   - Sync HTMLVideoElement with React state (currentTime, duration, playing)
 *   - Provide seek/play/pause/step controls
 *   - Expose a normalized playhead position [0–1] for the timeline UI
 *   - Drive per-frame callbacks (used by cursor renderer + zoom evaluator)
 */

import { useState, useRef, useCallback, useEffect } from "react";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TimelineState {
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  /** Normalized playhead position [0–1] */
  progress: number;
  /** True while user is dragging the timeline scrubber */
  isScrubbing: boolean;
}

export interface TimelineControls {
  play(): void;
  pause(): void;
  togglePlay(): void;
  seek(time: number): void;
  seekByProgress(progress: number): void;
  stepForward(seconds?: number): void;
  stepBackward(seconds?: number): void;
  /** Attach a video element to the timeline */
  attachVideo(el: HTMLVideoElement | null): void;
  /** Called on every animation frame with currentTime */
  onFrame?: (time: number) => void;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function usePlaybackTimeline(
  onFrame?: (time: number) => void
): TimelineState & TimelineControls {
  const [state, setState] = useState<TimelineState>({
    currentTime: 0,
    duration: 0,
    isPlaying: false,
    progress: 0,
    isScrubbing: false,
  });

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const onFrameRef = useRef(onFrame);
  useEffect(() => { onFrameRef.current = onFrame; }, [onFrame]);

  // ── rAF loop — syncs state with video element ──────────────────────────────

  const startRaf = useCallback(() => {
    const tick = () => {
      const video = videoRef.current;
      if (!video) return;
      const t = video.currentTime;
      const d = video.duration || 0;
      setState((prev) => ({
        ...prev,
        currentTime: t,
        duration: d,
        progress: d > 0 ? t / d : 0,
        isPlaying: !video.paused && !video.ended,
      }));
      onFrameRef.current?.(t);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  const stopRaf = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  // ── Attach video element ───────────────────────────────────────────────────

  const attachVideo = useCallback(
    (el: HTMLVideoElement | null) => {
      // Detach old listeners
      if (videoRef.current) {
        stopRaf();
        videoRef.current.removeEventListener("loadedmetadata", onMeta);
        videoRef.current.removeEventListener("play", onPlay);
        videoRef.current.removeEventListener("pause", onPause);
        videoRef.current.removeEventListener("ended", onEnded);
      }

      videoRef.current = el;

      if (!el) return;

      const onMeta = () => {
        setState((prev) => ({ ...prev, duration: el.duration || 0 }));
      };
      const onPlay = () => {
        startRaf();
        setState((prev) => ({ ...prev, isPlaying: true }));
      };
      const onPause = () => {
        stopRaf();
        setState((prev) => ({ ...prev, isPlaying: false }));
      };
      const onEnded = () => {
        stopRaf();
        setState((prev) => ({ ...prev, isPlaying: false, currentTime: prev.duration }));
      };

      el.addEventListener("loadedmetadata", onMeta);
      el.addEventListener("play", onPlay);
      el.addEventListener("pause", onPause);
      el.addEventListener("ended", onEnded);
    },
    [startRaf, stopRaf]
  );

  // ── Playback controls ──────────────────────────────────────────────────────

  const play = useCallback(() => {
    videoRef.current?.play().catch(() => {});
  }, []);

  const pause = useCallback(() => {
    videoRef.current?.pause();
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }, []);

  const seek = useCallback((time: number) => {
    const v = videoRef.current;
    if (!v) return;
    const clamped = Math.max(0, Math.min(v.duration || 0, time));
    v.currentTime = clamped;
    setState((prev) => ({
      ...prev,
      currentTime: clamped,
      progress: prev.duration > 0 ? clamped / prev.duration : 0,
    }));
    onFrameRef.current?.(clamped);
  }, []);

  const seekByProgress = useCallback(
    (progress: number) => {
      const v = videoRef.current;
      if (!v) return;
      seek(progress * (v.duration || 0));
    },
    [seek]
  );

  const stepForward = useCallback(
    (seconds = 1 / 30) => {
      const v = videoRef.current;
      if (v) seek(v.currentTime + seconds);
    },
    [seek]
  );

  const stepBackward = useCallback(
    (seconds = 1 / 30) => {
      const v = videoRef.current;
      if (v) seek(v.currentTime - seconds);
    },
    [seek]
  );

  // ── Cleanup ────────────────────────────────────────────────────────────────

  useEffect(() => {
    return () => stopRaf();
  }, [stopRaf]);

  return {
    ...state,
    play,
    pause,
    togglePlay,
    seek,
    seekByProgress,
    stepForward,
    stepBackward,
    attachVideo,
  };
}
