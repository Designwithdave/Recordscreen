import { nativeBridge, type CaptureSource } from "./nativeBridge";
import { acquireDisplayStream } from "./displayCapture";

export type SourceTransition = "none" | "fade" | "crossfade" | "slide" | "zoom";

export type SourceChangeEvent = {
  type: "source-change";
  timestamp: number;
  oldSource: { id: string; name: string; type: string } | null;
  newSource: { id: string; name: string; type: string };
};

export type SourceMonitorEvent = {
  type: "source-closed" | "source-opened";
  source: { id: string; name: string; type: string };
};

export type SourceManagerListener = (event: SourceChangeEvent | SourceMonitorEvent) => void;

export interface SourceConfig {
  transition?: SourceTransition;
  transitionDuration?: number;
  monitorInterval?: number;
}

export class SourceManager {
  private availableSources: CaptureSource[] = [];
  private currentSource: CaptureSource | null = null;
  private listeners: Set<SourceManagerListener> = new Set();
  private monitorTimer: ReturnType<typeof setInterval> | null = null;
  private config: Required<SourceConfig>;

  constructor(config: SourceConfig = {}) {
    this.config = {
      transition: config.transition ?? "fade",
      transitionDuration: config.transitionDuration ?? 300,
      monitorInterval: config.monitorInterval ?? 2000,
    };
  }

  get transition(): SourceTransition {
    return this.config.transition;
  }

  set transition(t: SourceTransition) {
    this.config.transition = t;
  }

  get transitionDuration(): number {
    return this.config.transitionDuration;
  }

  set transitionDuration(d: number) {
    this.config.transitionDuration = d;
  }

  getCurrentSource(): CaptureSource | null {
    return this.currentSource;
  }

  getAvailableSources(): CaptureSource[] {
    return this.availableSources;
  }

  async refreshSources(): Promise<CaptureSource[]> {
    try {
      this.availableSources = await nativeBridge.getAllSources();
      return this.availableSources;
    } catch {
      console.warn("[SourceManager] Failed to refresh sources");
      return this.availableSources;
    }
  }

  setCurrentSource(source: CaptureSource): void {
    const old = this.currentSource;
    this.currentSource = source;

    if (old && old.id !== source.id) {
      this.emit({
        type: "source-change",
        timestamp: Date.now(),
        oldSource: { id: old.id, name: old.name, type: old.type },
        newSource: { id: source.id, name: source.name, type: source.type },
      });
    }
  }

  on(listener: SourceManagerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  off(listener: SourceManagerListener): void {
    this.listeners.delete(listener);
  }

  private emit(event: SourceChangeEvent | SourceMonitorEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  startMonitoring(): void {
    if (this.monitorTimer) return;
    this.monitorTimer = setInterval(async () => {
      try {
        const sources = await this.refreshSources();
        const currentStillAvailable = this.currentSource
          ? sources.some((s) => s.id === this.currentSource!.id)
          : true;

        if (!currentStillAvailable && this.currentSource) {
          this.emit({
            type: "source-closed",
            source: {
              id: this.currentSource.id,
              name: this.currentSource.name,
              type: this.currentSource.type,
            },
          });
        }
      } catch {
        // Silently continue monitoring
      }
    }, this.config.monitorInterval);
  }

  stopMonitoring(): void {
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
  }

  /**
   * Swap in a new capture source.
   *
   * Routed through `acquireDisplayStream` like every other desktop capture, which
   * makes the `cursor` constraint actually apply. This used to build its own
   * `getUserMedia({ mandatory: { chromeMediaSource: "desktop", … } })` request
   * with a comment asserting Electron honours `cursor` inside `mandatory`. It
   * does not — that constraint belongs to the Screen Capture API — so this path
   * was baking the OS cursor into the footage while claiming not to.
   */
  async acquireNewStream(
    source: CaptureSource,
    resolution: "1080p" | "4K" = "1080p",
    frameRate: number = 30,
    suppressSystemCursor: boolean = true
  ): Promise<MediaStream | null> {
    const [w, h] = resolution === "4K" ? [3840, 2160] : [1920, 1080];

    try {
      const acquired = await acquireDisplayStream({
        sourceId: source.id,
        // `ideal`, not the old `max*` limits: `getDisplayMedia` negotiates
        // standard constraints, and asking for a ceiling invites a resample the
        // caller did not ask for.
        ideal: { width: w, height: h, frameRate },
        suppressSystemCursor,
      });
      return acquired.stream;
    } catch (e) {
      console.warn("[SourceManager] Failed to acquire stream for source:", source.name, e);
      return null;
    }
  }

  replaceVideoTrack(
    combinedStream: MediaStream,
    oldTrack: MediaStreamTrack,
    newTrack: MediaStreamTrack
  ): void {
    combinedStream.removeTrack(oldTrack);
    oldTrack.stop();
    combinedStream.addTrack(newTrack);
  }

  destroy(): void {
    this.stopMonitoring();
    this.listeners.clear();
    this.availableSources = [];
    this.currentSource = null;
  }
}

export function createSourceManager(config?: SourceConfig): SourceManager {
  return new SourceManager(config);
}
