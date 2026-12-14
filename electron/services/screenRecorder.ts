/**
 * Screen Recorder Service — Electron main process
 *
 * Manages the video recording lifecycle using desktopCapturer + MediaRecorder
 * (renderer-side). The main process handles source enumeration and session
 * lifecycle. The actual video encoding happens in the renderer via MediaRecorder
 * and the resulting WebM blob is sent back via `recorder:saveBlob`.
 *
 * For production: replace the renderer MediaRecorder path with an FFmpeg
 * subprocess spawned here (gdigrab on Windows / avfoundation on macOS).
 */

import { desktopCapturer, screen } from "electron";
import type { CaptureSource, MonitorInfo } from "../../shared/types";

/** ScreenRec must never be offered as a window capture source. */
export function isScreenRecWindowName(name: string): boolean {
  return name.toLowerCase().includes("screenrec");
}

// ---------------------------------------------------------------------------
// Source / monitor enumeration
// ---------------------------------------------------------------------------

/**
 * List all available screen / window capture sources.
 * Returns thumbnail DataURLs for the source picker UI.
 */
export async function getCaptureSources(): Promise<CaptureSource[]> {
  const sources = await desktopCapturer.getSources({
    types: ["screen", "window"],
    thumbnailSize: { width: 320, height: 180 },
  });

  return sources.filter((src) => !isScreenRecWindowName(src.name)).map((src) => ({
    id: src.id,
    name: src.name,
    type: src.id.startsWith("screen") ? "screen" : "window",
    thumbnailDataUrl: src.thumbnail.toDataURL(),
    ...(src.display_id ? { monitorId: src.display_id } : {}),
  }));
}

/**
 * List all connected displays with DPI information.
 */
export function getMonitors(): MonitorInfo[] {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();

  return displays.map((d) => ({
    id: String(d.id),
    label: d.id === primary.id ? "Primary Display" : `Display ${d.id}`,
    bounds: d.bounds,
    scaleFactor: d.scaleFactor,
    isPrimary: d.id === primary.id,
  }));
}

// ---------------------------------------------------------------------------
// Session helpers — the actual MediaRecorder runs in the renderer.
// The main process only needs to manage session metadata and paths.
// ---------------------------------------------------------------------------

export interface RecorderSessionMeta {
  sessionId: string;
  startTime: number;
  outputPath: string;
  datasetPath: string;
}

/**
 * Generate a new session ID and derive output file paths.
 * Call this when the renderer invokes `recorder:start`.
 */
export function createSessionMeta(outputDir: string): RecorderSessionMeta {
  const sessionId = `session-${Date.now()}`;
  const path = require("path") as typeof import("path");
  return {
    sessionId,
    startTime: Date.now(),
    outputPath: path.join(outputDir, `${sessionId}.webm`),
    datasetPath: path.join(outputDir, `${sessionId}-cursor.json`),
  };
}
