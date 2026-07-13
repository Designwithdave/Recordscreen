/**
 * IPC Wrapper — renderer (React) side
 *
 * Thin wrapper around `window.electronBridge` that:
 *   - Provides full TypeScript types for all IPC calls
 *   - Implements browser fallbacks so the app works in plain browser
 *   - Exposes a single `ipc` singleton for the whole renderer
 *
 * Import this instead of accessing `window.electronBridge` directly.
 */

import type {
  CaptureSource,
  MonitorInfo,
  RecorderStartOptions,
  RecordingSession,
  RecordingArtifacts,
  CursorDataset,
  CursorSample,
} from "../../../shared/types";

// ---------------------------------------------------------------------------
// Bridge interface (mirrors preload.ts exposeInMainWorld call)
// ---------------------------------------------------------------------------

interface ElectronBridge {
  getSources(): Promise<CaptureSource[]>;
  getMonitors(): Promise<MonitorInfo[]>;
  startRecording(opts: RecorderStartOptions): Promise<RecordingSession>;
  stopRecording(): Promise<RecordingArtifacts>;
  pauseRecording(): Promise<void>;
  resumeRecording(): Promise<void>;
  saveBlob(sessionId: string, buffer: ArrayBuffer): Promise<{ videoPath: string; fileSizeBytes: number }>;
  loadDataset(filePath: string): Promise<CursorDataset>;
  getCursorPosition(): Promise<{ x: number; y: number; screenX: number; screenY: number; displayId: string }>;
  getMonitorDpi(): Promise<{ scaleFactor: number; displayId: string }>;
  onTelemetryBatch(cb: (batch: CursorSample[]) => void): void;
  offTelemetryBatch(cb: (batch: CursorSample[]) => void): void;
}

declare global {
  interface Window {
    electronBridge?: ElectronBridge;
  }
}

// ---------------------------------------------------------------------------
// Environment detection
// ---------------------------------------------------------------------------

export function isElectron(): boolean {
  return typeof window !== "undefined" && !!window.electronBridge;
}

// ---------------------------------------------------------------------------
// IPC class
// ---------------------------------------------------------------------------

class IPC {
  private get bridge(): ElectronBridge | undefined {
    return window.electronBridge;
  }

  // ── Source / monitor discovery ───────────────────────────────────────────

  async getSources(): Promise<CaptureSource[]> {
    if (this.bridge) return this.bridge.getSources();
    // Browser fallback
    return [
      { id: "browser:screen", name: "Full Screen", type: "screen" },
      { id: "browser:window", name: "Application Window", type: "window" },
    ];
  }

  async getMonitors(): Promise<MonitorInfo[]> {
    if (this.bridge) return this.bridge.getMonitors();
    return [
      {
        id: "primary",
        label: "Primary Display",
        bounds: { x: 0, y: 0, width: window.screen.width, height: window.screen.height },
        scaleFactor: window.devicePixelRatio || 1,
        isPrimary: true,
      },
    ];
  }

  // ── Recording lifecycle ──────────────────────────────────────────────────

  async startRecording(opts: RecorderStartOptions): Promise<RecordingSession> {
    if (this.bridge) return this.bridge.startRecording(opts);
    return { sessionId: `browser-${Date.now()}`, startedAt: Date.now() };
  }

  async stopRecording(): Promise<RecordingArtifacts | null> {
    if (this.bridge) return this.bridge.stopRecording();
    return null;
  }

  async pauseRecording(): Promise<void> {
    if (this.bridge) return this.bridge.pauseRecording();
  }

  async resumeRecording(): Promise<void> {
    if (this.bridge) return this.bridge.resumeRecording();
  }

  // ── Video blob ───────────────────────────────────────────────────────────

  async saveBlob(
    sessionId: string,
    buffer: ArrayBuffer
  ): Promise<{ videoPath: string; fileSizeBytes: number } | null> {
    if (this.bridge) return this.bridge.saveBlob(sessionId, buffer);
    return null;
  }

  // ── Dataset ──────────────────────────────────────────────────────────────

  async loadDataset(filePath: string): Promise<CursorDataset | null> {
    if (this.bridge) return this.bridge.loadDataset(filePath);
    return null;
  }

  // ── Cursor utilities ─────────────────────────────────────────────────────

  async getCursorPosition(): Promise<{ x: number; y: number } | null> {
    if (this.bridge) return this.bridge.getCursorPosition();
    return null;
  }

  async getMonitorDpi(): Promise<number> {
    if (this.bridge) {
      const result = await this.bridge.getMonitorDpi();
      return result.scaleFactor;
    }
    return window.devicePixelRatio || 1;
  }

  // ── Live telemetry ───────────────────────────────────────────────────────

  onTelemetryBatch(cb: (batch: CursorSample[]) => void): void {
    this.bridge?.onTelemetryBatch(cb);
  }

  offTelemetryBatch(cb: (batch: CursorSample[]) => void): void {
    this.bridge?.offTelemetryBatch(cb);
  }
}

/** Singleton IPC instance — import and use this everywhere in the renderer. */
export const ipc = new IPC();
