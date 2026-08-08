import type { ZoomEngineConfig, ZoomEngineState } from "./types";
import { renderSpotlightOverlay } from "./spotlight-renderer";
import { ZoomWebGLRenderer } from "./ZoomWebGLRenderer";

/**
 * Performance counters gathered by the bridge over its lifetime.
 */
export interface ZoomTelemetry {
  /** Average frame processing time, in milliseconds. */
  avgFrameTime: number;
  /** Number of rAF callbacks that arrived more than 20ms late. */
  droppedFrames: number;
  /** Average zoom level across all rendered frames. */
  avgZoom: number;
}

/** Fixed visual latency introduced by the zoom interpolation, in seconds. */
const AUDIO_DELAY_SECONDS = 0.033;

/**
 * Applies the {@link ZoomEngineState} produced by the engine to the actual video
 * stream: it composites the raw source canvas into the output canvas every
 * animation frame, applying the crop, zoom, spotlight overlay, and pan guides.
 *
 * It also owns the audio-sync delay — a Web Audio `DelayNode` that shifts the
 * system audio by {@link AUDIO_DELAY_SECONDS} so it stays in lockstep with the
 * zoomed video.
 */
export class ZoomRecordingBridge {
  private sourceCanvas: HTMLCanvasElement;
  private outputCanvas: HTMLCanvasElement;
  private engineStateRef: () => ZoomEngineState;
  private config: ZoomEngineConfig;

  private raf: number | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private webgl: ZoomWebGLRenderer | null = null;

  private audioContext: AudioContext | null = null;
  private delayNode: DelayNode | null = null;
  private captureDestination: MediaStreamAudioDestinationNode | null = null;

  private frameCount = 0;
  private frameTimeAccum = 0;
  private zoomAccum = 0;
  private droppedFrames = 0;
  private lastFrameTimestamp = 0;
  private emaFrameTime = 0;
  private degradedMs = 0;

  constructor(
    sourceCanvas: HTMLCanvasElement,
    outputCanvas: HTMLCanvasElement,
    engineStateRef: () => ZoomEngineState,
    config: ZoomEngineConfig
  ) {
    this.sourceCanvas = sourceCanvas;
    this.outputCanvas = outputCanvas;
    this.engineStateRef = engineStateRef;
    this.config = config;
  }

  /** Begins the rAF render loop and initializes the audio delay. */
  start(): void {
    if (this.raf !== null) return;
    this.ensureAudio();
    this.setupRenderer();
    this.frameCount = 0;
    this.frameTimeAccum = 0;
    this.zoomAccum = 0;
    this.droppedFrames = 0;
    this.emaFrameTime = 0;
    this.degradedMs = 0;
    this.lastFrameTimestamp = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  /** Cancels the render loop, restores the output to a 1:1 copy, and closes audio. */
  stop(): void {
    if (this.raf !== null) {
      cancelAnimationFrame(this.raf);
      this.raf = null;
    }
    this.resetOutput();
    this.webgl?.dispose();
    this.webgl = null;
    this.ctx = null;
    this.closeAudio();
  }

  /** Whether the render loop is currently active. */
  isRunning(): boolean {
    return this.raf !== null;
  }

  /** Applies a new config live; overlay parameters take effect next frame. */
  setConfig(config: ZoomEngineConfig): void {
    this.config = config;
  }

  /**
   * Returns the `DelayNode` that the main recorder should route system audio
   * through before it reaches the encoder. Connect your
   * `MediaStreamAudioSourceNode` here and capture from
   * {@link getDelayedAudioStream}.
   */
  getAudioDestinationNode(): AudioNode | null {
    return this.delayNode;
  }

  /** A `MediaStream` carrying the delayed audio, for the encoder/`MediaRecorder`. */
  getDelayedAudioStream(): MediaStream | null {
    return this.captureDestination ? this.captureDestination.stream : null;
  }

  /** Current telemetry snapshot. */
  getTelemetry(): ZoomTelemetry {
    return {
      avgFrameTime: this.frameCount > 0 ? this.frameTimeAccum / this.frameCount : 0,
      droppedFrames: this.droppedFrames,
      avgZoom: this.frameCount > 0 ? this.zoomAccum / this.frameCount : 1,
    };
  }

  private setupRenderer(): void {
    this.ctx = null;
    this.webgl = null;
    if (this.config.gpuAcceleration && ZoomWebGLRenderer.isSupported()) {
      const renderer = new ZoomWebGLRenderer(this.outputCanvas);
      if (renderer.init()) {
        this.webgl = renderer;
        return;
      }
    }
    this.ctx = this.outputCanvas.getContext("2d", { willReadFrequently: false });
  }

  private loop = (): void => {
    if (this.raf === null) return;
    const frameStart = performance.now();

    const state = this.engineStateRef();
    const source = this.sourceCanvas;
    const outputW = this.outputCanvas.width;
    const outputH = this.outputCanvas.height;

    const elapsed = frameStart - this.lastFrameTimestamp;
    if (this.frameCount > 0 && elapsed > 20) this.droppedFrames++;
    this.lastFrameTimestamp = frameStart;

    const zoom = state.zoom;
    this.zoomAccum += zoom;

    if (outputW > 0 && outputH > 0 && source.width > 0 && source.height > 0) {
      // Spotlight pins zoom at 1.0, so it must never take the fast path —
      // the overlay still has to be composited on top of the 1:1 frame.
      const fastPath = state.activePreset === "off" || (zoom <= 1.001 && state.activePreset !== "spotlight");

      if (fastPath) {
        if (this.webgl) {
          this.webgl.draw({
            source,
            crop: { x: 0, y: 0, w: source.width, h: source.height },
            outputWidth: outputW,
            outputHeight: outputH,
          });
        } else if (this.ctx) {
          this.ctx.drawImage(source, 0, 0, outputW, outputH);
        }
      } else if (this.webgl) {
        const spotlight = state.activePreset === "spotlight"
          ? {
              cursorX: state.cursorScreenX,
              cursorY: state.cursorScreenY,
              radius: this.config.spotlightRadius,
              dim: this.config.spotlightDim,
            }
          : null;
        const grid = state.activePreset === "cinematic-pan" && state.isPanning
          ? { opacity: 0.1, cellsX: 3, cellsY: 3 }
          : null;
        this.webgl.draw({
          source,
          crop: {
            x: state.viewportX,
            y: state.viewportY,
            w: source.width / zoom,
            h: source.height / zoom,
          },
          outputWidth: outputW,
          outputHeight: outputH,
          spotlight,
          grid,
        });
      } else if (this.ctx) {
        this.ctx.clearRect(0, 0, outputW, outputH);
        this.ctx.drawImage(
          source,
          state.viewportX,
          state.viewportY,
          source.width / zoom,
          source.height / zoom,
          0,
          0,
          outputW,
          outputH
        );
        if (state.activePreset === "spotlight") {
          renderSpotlightOverlay(
            this.ctx,
            state.cursorScreenX,
            state.cursorScreenY,
            this.config.spotlightRadius,
            this.config.spotlightDim,
            outputW,
            outputH
          );
        }
        if (state.activePreset === "cinematic-pan" && state.isPanning) {
          this.renderGridGuides(this.ctx, outputW, outputH);
        }
      }
    }

    const frameTime = performance.now() - frameStart;
    this.frameCount++;
    this.frameTimeAccum += frameTime;
    this.emaFrameTime = this.frameCount === 1 ? frameTime : this.emaFrameTime * 0.95 + frameTime * 0.05;

    if (this.emaFrameTime > 12) {
      this.degradedMs += elapsed;
      if (this.degradedMs >= 5000) {
        console.warn("[ZoomEngine] Performance degraded. Consider disabling GPU effects or lowering output resolution.");
        this.degradedMs = 0;
      }
    } else {
      this.degradedMs = 0;
    }

    this.raf = requestAnimationFrame(this.loop);
  };

  /** Draws 10%-opacity guide lines splitting the frame into thirds. */
  private renderGridGuides(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    ctx.globalAlpha = 0.1;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < 3; i++) {
      const x = (width * i) / 3;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      const y = (height * i) / 3;
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  private resetOutput(): void {
    const ctx = this.outputCanvas.getContext("2d", { willReadFrequently: false });
    if (ctx && this.sourceCanvas.width > 0) {
      ctx.drawImage(this.sourceCanvas, 0, 0, this.outputCanvas.width, this.outputCanvas.height);
    }
  }

  private ensureAudio(): void {
    if (this.audioContext) return;
    try {
      type AudioContextConstructor = typeof AudioContext;
      const windowWithWebkit = window as Window & { webkitAudioContext?: AudioContextConstructor };
      const Ctor: AudioContextConstructor | undefined = window.AudioContext ?? windowWithWebkit.webkitAudioContext;
      if (!Ctor) return;
      const context = new Ctor();
      const delay = context.createDelay(2);
      delay.delayTime.value = AUDIO_DELAY_SECONDS;
      const capture = context.createMediaStreamDestination();
      delay.connect(capture);
      if (context.state === "suspended") void context.resume();
      this.audioContext = context;
      this.delayNode = delay;
      this.captureDestination = capture;
    } catch {
      // Audio is unavailable (e.g. non-browser environment); record without sync.
    }
  }

  private closeAudio(): void {
    try {
      this.delayNode?.disconnect();
    } catch {
      // noop
    }
    try {
      this.captureDestination?.disconnect();
    } catch {
      // noop
    }
    this.delayNode = null;
    this.captureDestination = null;
    if (this.audioContext && this.audioContext.state !== "closed") {
      void this.audioContext.close();
    }
    this.audioContext = null;
  }
}
