/**
 * Canvas Compositor Core
 *
 * Framework-free real-time video compositor. Owns the "ONE canvas + ONE hidden
 * <video> + ONE MediaRecorder" pipeline that lets us record a custom cursor
 * instead of the OS cursor:
 *
 *   source MediaStream
 *     → hidden <video>
 *     → requestAnimationFrame loop draws onto a fixed-size <canvas>
 *     → consumer-supplied overlay (cursor) painted on top each frame
 *     → canvas.captureStream(frameRate)
 *     → MediaRecorder records the CANVAS, never the raw source stream
 *
 * Why this lives in `src/lib` and not in a hook:
 *  - It is pure browser plumbing with no React dependency, so the export
 *    pipeline (or a Worker-driven timeline renderer) can reuse it verbatim.
 *  - Its state is genuinely mutable and imperative (rAF handle, video element,
 *    capture stream, stall-recovery timer). An object with methods models that
 *    better than a dozen refs threaded through a hook closure.
 *  - Hooks stay responsible for React concerns only: turning recorder state
 *    into state/JSX, and feeding the compositor its overlay data.
 *
 * Design invariants (relied upon by `useHybridRecorder`):
 *  - The canvas dimensions are FIXED for the lifetime of a session. A
 *    MediaRecorder that sees a mid-recording frame-size change produces a
 *    broken file, so every source is fitted (contain) into the fixed canvas.
 *  - Swapping sources re-points the hidden video's `srcObject`. The capture
 *    stream and the recorder are never stopped, so a source switch yields one
 *    continuous file.
 *  - `paintFrame` runs on EVERY composited frame — including held/frozen ones —
 *    so overlays (e.g. the cursor) keep moving while the base layer is held
 *    during a source switch.
 */

import { DEFAULT_FRAME_RATE, normalizeFrameRate } from "./frameRate";

/** Fallbacks used when a track reports no dimensions. */
const DEFAULT_WIDTH = 1920;
const DEFAULT_HEIGHT = 1080;

/** How often the stall detector re-checks the render loop. */
const DEFAULT_RECOVERY_INTERVAL_MS = 1000;

/** No frames for this long means the loop is wedged — try to recover. */
const DEFAULT_STALL_THRESHOLD_MS = 2000;

/** Upper bound on how long a source swap waits for real pixel data. */
const DEFAULT_SOURCE_READY_TIMEOUT_MS = 2000;

/** Log the loop's health every N frames so a dead loop is visible in devtools. */
const HEARTBEAT_LOG_INTERVAL_FRAMES = 300;

/** While holding a frame because the source died, warn every N frames. */
const HELD_FRAME_WARN_INTERVAL_FRAMES = 60;

/** `HTMLVideoElement.HAVE_CURRENT_DATA` — the value we can safely drawImage. */
const HAVE_CURRENT_DATA = 2;

// ---------------------------------------------------------------------------
// Pure geometry
// ---------------------------------------------------------------------------

export interface ContainedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Fit-contain geometry: the largest rect with `sourceWidth:sourceHeight`
 * aspect ratio that fits inside `targetWidth:targetHeight`, centred.
 *
 * Returns `null` for degenerate inputs rather than producing a zero-sized or
 * NaN rect, because a zero-sized `drawImage` destination throws in some
 * engines and silently no-ops in others.
 */
export function computeContainedRect(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number
): ContainedRect | null {
  if (sourceWidth <= 0 || sourceHeight <= 0 || targetWidth <= 0 || targetHeight <= 0) {
    return null;
  }
  const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const width = Math.round(sourceWidth * scale);
  const height = Math.round(sourceHeight * scale);
  return {
    x: Math.round((targetWidth - width) / 2),
    y: Math.round((targetHeight - height) / 2),
    width,
    height,
  };
}

// ---------------------------------------------------------------------------
// Compositor surface
// ---------------------------------------------------------------------------

/** Per-frame context handed to the overlay painter. Coordinates are canvas pixels. */
export interface CompositorFrameContext {
  ctx: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  video: HTMLVideoElement;
  /** `performance.now()` captured once at the top of the frame. */
  now: number;
  /** 1-based count of frames composited since `start()`. */
  frameCount: number;
  /**
   * True when the base layer came from the held snapshot rather than the live
   * source (frozen for a source switch, or the source track ended).
   */
  isHoldingFrame: boolean;
}

export type CompositorFramePainter = (frame: CompositorFrameContext) => void;

export interface CanvasCompositorOptions {
  /** Frame rate passed to `canvas.captureStream()`. Clamped to 1–120. */
  frameRate?: number;
  /**
   * Painted over the base layer on every frame, in canvas pixel space.
   * Set after construction with `setFramePainter()` when the overlay changes.
   */
  paintFrame?: CompositorFramePainter | null;
  /** Fired once `start()` has produced the canvas capture stream. */
  onCaptureStream?: (stream: MediaStream) => void | null;
  /** Prefix for log lines, so callers can tell pipelines apart in devtools. */
  logLabel?: string;
  /** Override canvas dimensions instead of reading them from the source track. */
  width?: number;
  height?: number;
  recoveryIntervalMs?: number;
  stallThresholdMs?: number;
  sourceReadyTimeoutMs?: number;
}

export interface SetSourceOptions {
  /**
   * Resolve only once the new source has real pixel data, so the caller can
   * unfreeze onto a frame that isn't blank. Bounded by `sourceReadyTimeoutMs`.
   */
  waitForData?: boolean;
}

interface SwitchFade {
  startTime: number;
  duration: number;
}

// ---------------------------------------------------------------------------
// CanvasCompositor
// ---------------------------------------------------------------------------

export class CanvasCompositor {
  private readonly logLabel: string;
  private readonly frameRate: number;
  private readonly explicitWidth: number | null;
  private readonly explicitHeight: number | null;
  private readonly recoveryIntervalMs: number;
  private readonly stallThresholdMs: number;
  private readonly sourceReadyTimeoutMs: number;
  private readonly onCaptureStream: CanvasCompositorOptions["onCaptureStream"];

  private framePainter: CompositorFramePainter | null;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private video: HTMLVideoElement | null = null;
  private sourceStream: MediaStream | null = null;
  private captureStream: MediaStream | null = null;

  private rafId: number | null = null;
  private recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;

  /** Most recent composited frame, used as the freeze/fade "from" image. */
  private heldFrame: HTMLCanvasElement | null = null;
  private frozen = false;
  private fade: SwitchFade | null = null;

  private frameCount = 0;
  private lastFrameTime = 0;

  constructor(options: CanvasCompositorOptions = {}) {
    this.logLabel = options.logLabel ?? "CanvasCompositor";
    this.frameRate = normalizeFrameRate(options.frameRate, DEFAULT_FRAME_RATE);
    this.explicitWidth = options.width ?? null;
    this.explicitHeight = options.height ?? null;
    this.recoveryIntervalMs = options.recoveryIntervalMs ?? DEFAULT_RECOVERY_INTERVAL_MS;
    this.stallThresholdMs = options.stallThresholdMs ?? DEFAULT_STALL_THRESHOLD_MS;
    this.sourceReadyTimeoutMs = options.sourceReadyTimeoutMs ?? DEFAULT_SOURCE_READY_TIMEOUT_MS;
    this.onCaptureStream = options.onCaptureStream;
    this.framePainter = options.paintFrame ?? null;
  }

  // ── Introspection ─────────────────────────────────────────────────────────

  get isRunning(): boolean {
    return this.running;
  }

  get size(): { width: number; height: number } {
    return {
      width: this.canvas?.width ?? this.explicitWidth ?? DEFAULT_WIDTH,
      height: this.canvas?.height ?? this.explicitHeight ?? DEFAULT_HEIGHT,
    };
  }

  get canvasElement(): HTMLCanvasElement | null {
    return this.canvas;
  }

  get videoElement(): HTMLVideoElement | null {
    return this.video;
  }

  /**
   * The stream currently being composited. Callers use this to release the
   * previous source's tracks after a successful swap — stopping them too early
   * would drop frames from the recording.
   */
  get source(): MediaStream | null {
    return this.sourceStream;
  }

  get capture(): MediaStream | null {
    return this.captureStream;
  }

  /** The capture stream's video track, or `null` when not started. */
  get captureTrack(): MediaStreamTrack | null {
    return this.captureStream?.getVideoTracks()[0] ?? null;
  }

  // ── Overlay ───────────────────────────────────────────────────────────────

  /**
   * Replace the overlay painter. Safe to call mid-session — it takes effect on
   * the next frame and does not disturb the loop, capture stream, or recorder.
   *
   * This is the seam for swapping cursor themes ("Neon" → "Minimal") without
   * restarting the compositor: only the painter's behaviour changes, so the
   * recording file stays continuous.
   */
  setFramePainter(painter: CompositorFramePainter | null): void {
    this.framePainter = painter;
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  /**
   * Begin compositing `source` into a fixed-size canvas and return the capture
   * stream's video track for a MediaRecorder to consume.
   *
   * Tears down any previous pipeline first, so it is safe to call at the start
   * of a session (when no recorder is active).
   */
  start(source: MediaStream): MediaStreamTrack | null {
    this.stop();

    const videoTrack = source.getVideoTracks()[0];
    if (!videoTrack) {
      console.warn(`[${this.logLabel}] Source stream has no video track`);
      return null;
    }

    const settings = videoTrack.getSettings();
    const width = this.explicitWidth ?? settings.width ?? DEFAULT_WIDTH;
    const height = this.explicitHeight ?? settings.height ?? DEFAULT_HEIGHT;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      console.warn(`[${this.logLabel}] 2d context unavailable — cannot composite`);
      return null;
    }

    this.canvas = canvas;
    this.ctx = ctx;
    this.running = true;
    this.frameCount = 0;
    this.lastFrameTime = performance.now();

    this.attachVideo(source);

    this.rafId = requestAnimationFrame(this.renderLoop);
    this.scheduleRecoveryCheck();

    const capture = canvas.captureStream(this.frameRate);
    this.captureStream = capture;
    this.onCaptureStream?.(capture);

    console.log(`[${this.logLabel}] Pipeline started:`, { width, height, frameRate: this.frameRate });
    return this.captureTrack;
  }

  /**
   * Tear down the render loop, hidden video, capture stream and recovery timer.
   * Releases no React state — callers own that.
   */
  stop(): void {
    this.running = false;

    if (this.recoveryTimer) {
      clearTimeout(this.recoveryTimer);
      this.recoveryTimer = null;
    }
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
      this.video = null;
    }
    this.captureStream?.getTracks().forEach((track) => track.stop());
    this.captureStream = null;

    this.canvas = null;
    this.ctx = null;
    this.sourceStream = null;
    this.heldFrame = null;
    this.frozen = false;
    this.fade = null;

    console.log(`[${this.logLabel}] Pipeline stopped`);
  }

  // ── Source switching ──────────────────────────────────────────────────────

  /**
   * Snapshot the current frame and stop drawing the live source. Call before
   * opening a source picker so the picker never appears in the recording.
   */
  freeze(): void {
    this.frozen = true;
    this.fade = null;

    const canvas = this.canvas;
    if (!canvas) return;
    const held = this.ensureHeldFrame(canvas);
    held.getContext("2d")?.drawImage(canvas, 0, 0);
  }

  /**
   * Resume drawing the live source.
   *
   * `fadeMs > 0` cross-fades from the held frame instead of hard-cutting, which
   * is what you want after a source swap. Pass `0` to resume immediately — the
   * old source is still live, so there is nothing to blend from.
   */
  unfreeze(fadeMs = 0): void {
    this.frozen = false;
    this.fade = fadeMs > 0 ? { startTime: performance.now(), duration: fadeMs } : null;
  }

  /**
   * Re-point the compositor at a new source stream. The capture stream, the
   * render loop and the caller's MediaRecorder are untouched, so the recording
   * continues uninterrupted.
   */
  async setSource(stream: MediaStream, options: SetSourceOptions = {}): Promise<boolean> {
    const video = this.video;
    if (!video) {
      console.warn(`[${this.logLabel}] Cannot swap source — compositor not started`);
      return false;
    }

    this.sourceStream = stream;
    video.srcObject = stream;

    try {
      await video.play();
    } catch (err) {
      console.warn(`[${this.logLabel}] Video play() failed for new source:`, err);
    }

    if (options.waitForData) {
      await this.waitForVideoData(video);
    }

    return true;
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private attachVideo(source: MediaStream): void {
    const video = document.createElement("video");
    video.srcObject = source;
    video.muted = true;
    video.playsInline = true;
    this.video = video;
    this.sourceStream = source;

    video.play().catch((err) => {
      console.warn(`[${this.logLabel}] Canvas video playback failed:`, err);
    });
  }

  /**
   * Resolve once the video has real pixel data, or after a timeout so a source
   * that never reports `loadeddata` can't leave the canvas permanently frozen.
   * Never rejects — callers unfreeze either way.
   */
  private waitForVideoData(video: HTMLVideoElement): Promise<boolean> {
    if (video.readyState >= HAVE_CURRENT_DATA) {
      return Promise.resolve(true);
    }

    return new Promise<boolean>((resolve) => {
      const settle = (ready: boolean) => {
        video.removeEventListener("loadeddata", onReady);
        clearTimeout(timer);
        resolve(ready);
      };
      const onReady = () => {
        if (video.readyState >= HAVE_CURRENT_DATA) settle(true);
      };

      video.addEventListener("loadeddata", onReady);
      const timer = setTimeout(() => {
        console.warn(`[${this.logLabel}] Source readyState timed out — resuming anyway`);
        settle(false);
      }, this.sourceReadyTimeoutMs);

      // Re-check: the video may have become ready between the caller's check
      // and this listener being attached.
      if (video.readyState >= HAVE_CURRENT_DATA) settle(true);
    });
  }

  private ensureHeldFrame(canvas: HTMLCanvasElement): HTMLCanvasElement {
    let held = this.heldFrame;
    if (!held) {
      held = document.createElement("canvas");
      held.width = canvas.width;
      held.height = canvas.height;
      this.heldFrame = held;
    } else if (held.width !== canvas.width || held.height !== canvas.height) {
      held.width = canvas.width;
      held.height = canvas.height;
    }
    return held;
  }

  /** Blit the held snapshot over the whole canvas. Returns false if none exists. */
  private paintHeldFrame(ctx: CanvasRenderingContext2D): boolean {
    const held = this.heldFrame;
    if (!held) return false;
    ctx.drawImage(held, 0, 0);
    return true;
  }

  /** Fit the live source into the canvas, clearing first so bars don't smear. */
  private paintSource(ctx: CanvasRenderingContext2D, video: HTMLVideoElement, canvas: HTMLCanvasElement): void {
    const rect = computeContainedRect(
      video.videoWidth || canvas.width,
      video.videoHeight || canvas.height,
      canvas.width,
      canvas.height
    );
    if (!rect) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(video, rect.x, rect.y, rect.width, rect.height);
  }

  private renderLoop = (): void => {
    if (!this.running) return;

    const now = performance.now();
    this.frameCount += 1;
    this.lastFrameTime = now;

    const canvas = this.canvas;
    const ctx = this.ctx;
    const video = this.video;

    if (canvas && ctx && video) {
      if (this.frameCount % HEARTBEAT_LOG_INTERVAL_FRAMES === 0) {
        console.log(`[${this.logLabel}] Frame ${this.frameCount}`, {
          readyState: video.readyState,
          frozen: this.frozen,
          fading: this.fade !== null,
          holding: this.frozen,
        });
      }

      let isHoldingFrame = false;

      // Detect a dead source so we never drawImage from a video whose
      // underlying track is gone.
      const srcObj = video.srcObject instanceof MediaStream ? video.srcObject : null;
      const srcTrack = srcObj?.getVideoTracks()[0];
      const ended = !!srcTrack && srcTrack.readyState === "ended";
      const lost = !!srcObj && !srcTrack;

      if (ended || lost) {
        isHoldingFrame = this.paintHeldFrame(ctx);
        if (this.frameCount % HELD_FRAME_WARN_INTERVAL_FRAMES === 0) {
          console.warn(`[${this.logLabel}] Source track ended — holding last frame`, {
            track: srcTrack?.readyState ?? null,
          });
        }
      } else if (this.frozen) {
        isHoldingFrame = this.paintHeldFrame(ctx);
      } else if (video.readyState >= HAVE_CURRENT_DATA) {
        const fade = this.fade;
        if (fade) {
          const alpha = Math.min(1, (now - fade.startTime) / fade.duration);
          // Blend the new source over the held frame. Clearing first and then
          // drawing the held frame means globalAlpha composites against it
          // rather than against whatever the previous frame left behind.
          const hasHeld = this.paintHeldFrame(ctx);
          if (hasHeld && alpha < 1) {
            ctx.globalAlpha = alpha;
            this.paintSource(ctx, video, canvas);
            ctx.globalAlpha = 1;
          } else {
            this.paintSource(ctx, video, canvas);
            this.fade = null;
          }
        } else {
          this.paintSource(ctx, video, canvas);
        }

        // Keep the snapshot fresh during normal playback so the next freeze
        // captures current content.
        if (!this.fade) {
          this.ensureHeldFrame(canvas).getContext("2d")?.drawImage(canvas, 0, 0);
        }
      } else {
        // Source video not ready yet (early frames) — hold the last frame
        // rather than drawing an empty video.
        isHoldingFrame = this.paintHeldFrame(ctx);
      }

      // Overlays (cursor, click ripple, …) run on every frame — including
      // held ones — so they stay live while the base layer is frozen.
      this.framePainter?.({ ctx, canvas, video, now, frameCount: this.frameCount, isHoldingFrame });
    }

    this.rafId = requestAnimationFrame(this.renderLoop);
  };

  /**
   * Periodically confirm the loop is producing frames. Chromium can silently
   * stop delivering video frames when a source stalls; re-attaching the stream
   * or resuming playback revives it without dropping the recording.
   */
  private scheduleRecoveryCheck(): void {
    if (this.recoveryTimer) clearTimeout(this.recoveryTimer);

    this.recoveryTimer = setTimeout(() => {
      if (!this.running) return;

      const elapsed = performance.now() - this.lastFrameTime;
      const video = this.video;

      if (elapsed > this.stallThresholdMs && video) {
        console.warn(`[${this.logLabel}] No frames for ${elapsed.toFixed(0)}ms — attempting recovery`);
        const active = this.sourceStream;
        if (active && video.srcObject !== active) {
          video.srcObject = active;
          video.play().catch((err) => console.warn(`[${this.logLabel}] Recovery play() failed:`, err));
        } else if (video.paused) {
          video.play().catch((err) => console.warn(`[${this.logLabel}] Recovery play() failed:`, err));
        }
      }

      this.scheduleRecoveryCheck();
    }, this.recoveryIntervalMs);
  }
}
