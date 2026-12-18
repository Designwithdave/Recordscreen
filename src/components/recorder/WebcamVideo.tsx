import { useRef, useEffect } from "react";

/** Largest drift tolerated during playback before the camera is re-seeked. */
const PLAYING_DRIFT_SECS = 0.2;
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
    const drift = Math.abs(v.currentTime - target);
    if (drift > (playing ? PLAYING_DRIFT_SECS : PAUSED_DRIFT_SECS)) {
      try {
        v.currentTime = target;
      } catch {
        /* ignore */
      }
    }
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
