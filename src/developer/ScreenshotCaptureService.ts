import type { ScreenshotData } from "./types";
import { nativeBridge, isElectron } from "@/lib/nativeBridge";

export type ScreenshotTrigger = "click" | "error" | "navigation" | "modal" | "formsubmit" | "custom";

export class ScreenshotCaptureService {
  private screenshots: ScreenshotData[] = [];
  private startTime = 0;
  private lastCaptureTime = 0;
  private minInterval = 1000;

  start(): void {
    this.startTime = Date.now();
    this.screenshots = [];
    this.lastCaptureTime = 0;
  }

  stop(): ScreenshotData[] {
    return [...this.screenshots];
  }

  reset(): void {
    this.screenshots = [];
    this.startTime = 0;
  }

  async capture(trigger: ScreenshotTrigger, triggerEvent?: string): Promise<ScreenshotData | null> {
    const now = Date.now();
    if (now - this.lastCaptureTime < this.minInterval) return null;
    this.lastCaptureTime = now;

    const timestamp = now - this.startTime;

    try {
      const dataUrl = await this.captureViewport();
      if (!dataUrl) return null;

      const thumbnailDataUrl = await this.createThumbnail(dataUrl);

      const screenshot: ScreenshotData = {
        id: `screenshot_${this.screenshots.length + 1}`,
        timestamp,
        dataUrl,
        triggerEvent,
        thumbnailDataUrl,
      };

      this.screenshots.push(screenshot);
      return screenshot;
    } catch {
      return null;
    }
  }

  getScreenshots(): ScreenshotData[] {
    return [...this.screenshots];
  }

  private async captureViewport(): Promise<string | null> {
    if (typeof document === "undefined") return null;

    try {
      if (isElectron()) {
        return await nativeBridge.capturePage();
      }

      const canvas = document.createElement("canvas");
      const dpr = window.devicePixelRatio || 1;
      canvas.width = window.innerWidth * dpr * 0.5;
      canvas.height = window.innerHeight * dpr * 0.5;
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) return null;

      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Browser fallback: keep the capture contract explicit. Native Electron
      // capture is the supported path because it can include WebGL and video.
      return canvas.toDataURL("image/png");
    } catch {
      return null;
    }
  }

  private async createThumbnail(dataUrl: string): Promise<string | undefined> {
    if (!dataUrl) return undefined;
    return new Promise<string | undefined>((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const maxW = 160;
        const scale = maxW / img.width;
        canvas.width = maxW;
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) { resolve(undefined); return; }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.5));
      };
      img.onerror = () => resolve(undefined);
      img.src = dataUrl;
    });
  }
}
