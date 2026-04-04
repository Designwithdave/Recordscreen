/**
 * Recording IPC Handlers — Electron main process
 *
 * Wires the `recorder:*` IPC channels to the services layer.
 *
 * Channels:
 *   recorder:getSources  → list capturable screens/windows
 *   recorder:getMonitors → list monitors with DPI info
 *   recorder:start       → begin a recording session
 *   recorder:pause       → pause cursor telemetry
 *   recorder:resume      → resume cursor telemetry
 *   recorder:stop        → stop session, save cursor dataset
 *   recorder:saveBlob    → save the WebM video blob from the renderer
 */

import { ipcMain, app, desktopCapturer } from "electron";
import type { BrowserWindow } from "electron";
import * as path from "path";
import * as fs from "fs";

import {
  getCaptureSources,
  getMonitors,
} from "../services/screenRecorder";
import {
  startCursorTracking,
  pauseCursorTracking,
  resumeCursorTracking,
  stopCursorTracking,
} from "../services/cursorTracker";
import {
  saveRecording,
  loadCursorDataset,
} from "../services/fileWriter";
import type { RecorderStartOptions, RecordingArtifacts, RecordingSession } from "../../../shared/types";

// ---------------------------------------------------------------------------
// Session state
// ---------------------------------------------------------------------------

interface ActiveSession {
  sessionId: string;
  startTime: number;
  outputPath: string;
  datasetPath: string;
}

let activeSession: ActiveSession | null = null;
let _mainWindow: BrowserWindow | null = null;

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

/**
 * Register all recording IPC handlers.
 * Call this once from the Electron main process after the window is created.
 */
export function registerRecordingHandlers(mainWindow: BrowserWindow): void {
  _mainWindow = mainWindow;

  // ── Source / monitor discovery ───────────────────────────────────────────

  ipcMain.handle("recorder:getSources", async () => {
    return getCaptureSources();
  });

  ipcMain.handle("recorder:getMonitors", async () => {
    return getMonitors();
  });

  // ── desktopCapturer — return primary screen source ID for getUserMedia ───

  ipcMain.handle("recorder:getScreenSourceId", async () => {
    const sources = await desktopCapturer.getSources({ types: ["screen"] });
    // Prefer "Entire Screen" or the first screen source
    const primary =
      sources.find((s) => s.name === "Entire Screen" || s.name === "Screen 1") ??
      sources[0];
    console.log(
      "[IPC] getScreenSourceId — sources:",
      sources.map((s) => s.name),
      "→ selected:",
      primary?.name
    );
    return primary?.id ?? null;
  });

  /**
   * Region capture: same as getScreenSourceId but the renderer will apply
   * a client-side crop using the bounds it passes back.
   * We capture the full screen; region cropping is done in the renderer/compositor.
   */
  ipcMain.handle("recorder:getScreenSourceIdForRegion", async () => {
    const sources = await desktopCapturer.getSources({ types: ["screen"] });
    const primary =
      sources.find((s) => s.name === "Entire Screen" || s.name === "Screen 1") ??
      sources[0];
    console.log(
      "[IPC] getScreenSourceIdForRegion — selected source:",
      primary?.name
    );
    return primary?.id ?? null;
  });

  // ── Session lifecycle ────────────────────────────────────────────────────

  ipcMain.handle(
    "recorder:start",
    async (_event, opts: RecorderStartOptions): Promise<RecordingSession> => {
      console.log("[IPC] recorder:start called — opts:", JSON.stringify(opts));
      const sessionId = `session-${Date.now()}`;
      const outputDir = path.join(
        process.env.HOME ?? process.env.USERPROFILE ?? app.getPath("videos"),
        "recordings",
        sessionId
      );
      fs.mkdirSync(outputDir, { recursive: true });

      const outputPath = path.join(outputDir, "video.webm");
      const datasetPath = path.join(outputDir, "cursor.json");

      activeSession = {
        sessionId,
        startTime: Date.now(),
        outputPath,
        datasetPath,
      };

      if (opts.captureTelemetry) {
        startCursorTracking(mainWindow);
        console.log("[IPC] Cursor tracker started");
      }

      console.log("[IPC] Session created:", sessionId, "→", outputDir);
      return { sessionId, startedAt: activeSession.startTime };
    }
  );

  ipcMain.handle("recorder:pause", async () => {
    pauseCursorTracking();
  });

  ipcMain.handle("recorder:resume", async () => {
    resumeCursorTracking();
  });

  ipcMain.handle("recorder:stop", async (): Promise<RecordingArtifacts> => {
    console.log("[IPC] recorder:stop called");
    if (!activeSession) throw new Error("No active recording session");

    const { sessionId, startTime, outputPath, datasetPath } = activeSession;
    const duration = (Date.now() - startTime) / 1000;

    // Stop cursor telemetry and retrieve samples
    const samples = stopCursorTracking();
    console.log("[IPC] Cursor samples collected:", samples.length);

    // Persist cursor dataset
    const { screen } = await import("electron");
    const primaryDisplay = screen.getPrimaryDisplay();
    const bounds = primaryDisplay.bounds;

    const dataset = {
      version: 2 as const,
      sessionId,
      duration,
      sampleRate: 120,
      dpi: primaryDisplay.scaleFactor,
      region: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
      samples,
      clicks: samples.filter((s) => s.click),
      scrolls: samples.filter((s) => s.scroll),
      source: { type: "screen" as const, name: "Primary Display" },
    };

    fs.writeFileSync(datasetPath, JSON.stringify(dataset, null, 2), "utf8");
    console.log("[IPC] cursor.json saved to:", datasetPath);

    // Write metadata.json
    const metadataPath = path.join(path.dirname(datasetPath), "metadata.json");
    const metadata = {
      sessionId,
      startedAt: startTime,
      duration,
      frameRate: 60,
      resolution: { width: bounds.width, height: bounds.height },
      source: { type: "screen", name: "Primary Display" },
      videoPath: outputPath,
      cursorDatasetPath: datasetPath,
    };
    fs.writeFileSync(metadataPath, JSON.stringify(metadata, null, 2), "utf8");
    console.log("[IPC] metadata.json saved to:", metadataPath);

    let fileSizeBytes = 0;
    if (fs.existsSync(outputPath)) {
      fileSizeBytes = fs.statSync(outputPath).size;
    }

    activeSession = null;

    console.log("[IPC] Recording artifacts:", { sessionId, videoPath: outputPath, cursorDatasetPath: datasetPath, duration: duration.toFixed(2) });
    return { sessionId, videoPath: outputPath, cursorDatasetPath: datasetPath, duration, fileSizeBytes };
  });

  // ── Video blob persistence ───────────────────────────────────────────────

  ipcMain.handle(
    "recorder:saveBlob",
    async (
      _event,
      sessionId: string,
      buffer: ArrayBuffer
    ): Promise<{ videoPath: string; fileSizeBytes: number }> => {
      // Derive output path from sessionId
      const outputDir = path.join(
        process.env.HOME ?? process.env.USERPROFILE ?? app.getPath("videos"),
        "recordings",
        sessionId
      );
      fs.mkdirSync(outputDir, { recursive: true });
      const videoPath = path.join(outputDir, "video.webm");
      fs.writeFileSync(videoPath, Buffer.from(buffer));
      const { size } = fs.statSync(videoPath);
      console.log("[IPC] video.webm saved to:", videoPath, "(", size, "bytes)");
      return { videoPath, fileSizeBytes: size };
    }
  );

  // ── Dataset I/O ──────────────────────────────────────────────────────────

  ipcMain.handle("dataset:load", async (_event, filePath: string) => {
    return loadCursorDataset(filePath);
  });
}
