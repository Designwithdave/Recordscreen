/**
 * A smooth clock for animating the editor preview while a video plays.
 *
 * `video.currentTime` read from requestAnimationFrame does not advance evenly:
 * it moves in decoded-frame steps and with timer jitter, so from one painted
 * frame to the next it can advance anywhere from a fifth to twice the real
 * time (measured in Chrome). Zoom and layout motion driven straight from it
 * stutters even when every frame is painted on time.
 *
 * This clock runs on the frame timestamps instead (perfectly even) and is
 * steered gently toward the video's own time, so it stays within a few
 * milliseconds of the picture without inheriting the jitter:
 *
 *  - every frame it predicts `anchor + elapsed × playbackRate`,
 *  - nudges the anchor a small share of the way toward the video's time,
 *  - never runs backwards while playing,
 *  - and snaps straight to the video's time after a seek, a stall or a loop
 *    (any gap larger than `snapSeconds`).
 */
export interface PlaybackClockOptions {
  /** Share of the remaining error corrected each frame (0..1). */
  gain?: number;
  /** Errors larger than this many seconds snap instead of gliding. */
  snapSeconds?: number;
}

export interface PlaybackClock {
  /** Start again from `mediaTime` (on play, seek or scrub). */
  reset(mediaTime: number, nowMs: number): void;
  /** The smoothed media time for the frame painted at `nowMs`. */
  sample(mediaTime: number, nowMs: number, playbackRate?: number): number;
}

export function createPlaybackClock(options: PlaybackClockOptions = {}): PlaybackClock {
  const gain = Math.min(1, Math.max(0, options.gain ?? 0.12));
  const snap = Math.max(0, options.snapSeconds ?? 0.25);
  let anchorMedia = Number.NaN;
  let anchorWall = 0;
  let last = Number.NaN;

  const reset = (mediaTime: number, nowMs: number) => {
    anchorMedia = mediaTime;
    anchorWall = nowMs;
    last = mediaTime;
  };

  return {
    reset,
    sample(mediaTime, nowMs, playbackRate = 1) {
      if (!Number.isFinite(mediaTime)) return Number.isFinite(last) ? last : 0;
      const rate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
      if (!Number.isFinite(anchorMedia) || nowMs < anchorWall) {
        reset(mediaTime, nowMs);
        return mediaTime;
      }
      // Re-anchor at this frame so the nudge below is a share of the error now.
      anchorMedia += ((nowMs - anchorWall) / 1000) * rate;
      anchorWall = nowMs;
      const error = mediaTime - anchorMedia;
      if (Math.abs(error) > snap) {
        reset(mediaTime, nowMs);
        return mediaTime;
      }
      anchorMedia += error * gain;
      const t = Math.max(anchorMedia, last);
      last = t;
      return t;
    },
  };
}
