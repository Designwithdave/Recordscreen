import type { CursorFollowConfig } from "./types";

export class CursorTrackingEngine {
  private config: CursorFollowConfig = { strength: "medium", smoothing: 1.0 };
  private enabled = false;
  private currentTarget = { x: 0, y: 0 };
  private currentPosition = { x: 0, y: 0 };
  private animationId = 0;
  private onUpdate: ((x: number, y: number) => void) | null = null;

  configure(config: CursorFollowConfig): void {
    this.config = config;
  }

  setUpdateCallback(cb: (x: number, y: number) => void): void {
    this.onUpdate = cb;
  }

  start(): void {
    this.enabled = true;
    const handler = (e: MouseEvent) => {
      if (!this.enabled) return;
      this.currentTarget = { x: e.clientX, y: e.clientY };
    };
    document.addEventListener("mousemove", handler);
    (this as unknown as Record<string, unknown>)._handler = handler;
    this.animate();
  }

  stop(): void {
    this.enabled = false;
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
      this.animationId = 0;
    }
    const handler = (this as unknown as Record<string, unknown>)._handler as EventListener;
    if (handler) {
      document.removeEventListener("mousemove", handler);
    }
  }

  getTargetPosition(): { x: number; y: number } {
    return { ...this.currentTarget };
  }

  private animate(): void {
    if (!this.enabled) return;

    const smoothingFactors: Record<string, number> = {
      low: 0.05,
      medium: 0.1,
      high: 0.2,
    };

    const baseFactor = smoothingFactors[this.config.strength] ?? 0.1;
    const factor = baseFactor * (1 / Math.max(0.1, this.config.smoothing));

    this.currentPosition.x += (this.currentTarget.x - this.currentPosition.x) * factor;
    this.currentPosition.y += (this.currentTarget.y - this.currentPosition.y) * factor;

    this.onUpdate?.(this.currentPosition.x, this.currentPosition.y);

    this.animationId = requestAnimationFrame(() => this.animate());
  }
}
