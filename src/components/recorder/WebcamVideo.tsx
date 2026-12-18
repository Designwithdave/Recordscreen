import { useRef, useEffect } from "react";

/** Drift during playback beyond which the camera is re-seeked. */
const PLAYING_SEEK_SECS = 0.35;
/** Drift during playback that is closed by nudging the camera's speed. */
const PLAYING_NUDGE_SECS = 0.015;
/** Largest speed nudge (±8%: invisible on a face, closes 0.1 s in ~1.3 s). */
const MAX_NUDGE = 0.08;
/** While paused, the camera shows the exact frame under the playhead. */
const PAUSED_DRIFT_SECS = 0.03;

/**
 * Webcam video component — isolated so its ref never conflicts with the main video.
 *
 * With a recorded `src`, pass `syncTime` and `playing` to keep the camera on the
 * editor's clock: it plays and pauses with the recording and follows seeks and
 * scrubbing. The export reads the camera at the same source time, so this is
 * what keeps the preview's camera in step with the exported one. Without
 * `syncTime` it autoplays freely (live stream / legacy behaviour).
 */
export default function WebcamVideo({
  stream,
  src,
  className,
  syncTime,
  playing,
  onAspect,
}: {
  stream: MediaStream | null | undefined;
  src?: string | null;
  className?: string;
  syncTime?: number;
  /** Reports the camera's width / height once known (for the Original shape). */
  onAspect?: (aspect: number) => void;
  playing?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const synced = syncTime !== undefined && !stream && !!src;
  const syncTimeRef = useRef(syncTime);
  syncTimeRef.current = syncTime;
  const playingRef = useRef(playing);
  playingRef.current = playing;

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (stream) {
      v.srcObject = stream;
      if (src) v.src = "";
      v.play().catch(() => {});
      return;
    }
    v.srcObject = null;
    if (src) {
      v.src = src;
      if (!synced) v.play().catch(() => {});
    } else {
      v.removeAttribute("src");
      v.load();
    }
  }, [stream, src, synced]);

  // Once metadata is in, jump to the playhead (a freshly mounted camera, e.g.
  // when a layout change moves it, would otherwise start from 0).
  useEffect(() => {
    const v = ref.current;
    if (!v || !synced) return;
    const onReady = () => {
      const t = syncTimeRef.current;
      if (t !== undefined && Number.isFinite(t)) {
        try {
          v.currentTime = Math.min(t, Number.isFinite(v.duration) ? v.duration : t);
        } catch {
          /* not seekable yet */
        }
      }
      if (playingRef.current) v.play().catch(() => {});
    };
    v.addEventListener("loadedmetadata", onReady);
    if (v.readyState >= 1) onReady();
    return () => v.removeEventListener("loadedmetadata", onReady);
  }, [synced, src]);

  useEffect(() => {
    const v = ref.current;
    if (!v || !synced) return;
    if (playing) {
      if (v.paused) v.play().catch(() => {});
    } else if (!v.paused) {
      v.pause();
    }
  }, [playing, synced]);

  useEffect(() => {
    const v = ref.current;
    if (!v || !synced || syncTime === undefined || !Number.isFinite(syncTime)) return;
    if (v.readyState < 1) return;
    const target = Number.isFinite(v.duration) ? Math.min(syncTime, v.duration) : syncTime;
    // Positive: the camera is behind the recording.
    const behind = target - v.currentTime;
    const drift = Math.abs(behind);
    if (!playing) {
      if (v.playbackRate !== 1) v.playbackRate = 1;
      if (drift > PAUSED_DRIFT_SECS) {
        try {
          v.currentTime = target;
        } catch {
          /* ignore */
        }
      }
      return;
    }
    if (drift > PLAYING_SEEK_SECS) {
      if (v.playbackRate !== 1) v.playbackRate = 1;
      try {
        v.currentTime = target;
      } catch {
        /* ignore */
      }
      return;
    }
    // Small drift (e.g. the camera's start-up delay after play or a seek):
    // speed it up or slow it down a touch until it lines up, instead of
    // leaving it a few frames out of sync or jumping it with a seek.
    const rate =
      drift > PLAYING_NUDGE_SECS
        ? 1 + Math.max(-MAX_NUDGE, Math.min(MAX_NUDGE, behind * 0.8))
        : 1;
    if (Math.abs(v.playbackRate - rate) > 0.005) v.playbackRate = rate;
  }, [syncTime, playing, synced]);

  return (
    <video
      ref={ref}
      autoPlay={!synced}
      playsInline
      muted
      className={className}
      onLoadedMetadata={(event) => {
        const v = event.currentTarget;
        if (onAspect && v.videoWidth > 0 && v.videoHeight > 0) onAspect(v.videoWidth / v.videoHeight);
      }}
      onResize={(event) => {
        const v = event.currentTarget;
        if (onAspect && v.videoWidth > 0 && v.videoHeight > 0) onAspect(v.videoWidth / v.videoHeight);
      }}
    />
  );
}
