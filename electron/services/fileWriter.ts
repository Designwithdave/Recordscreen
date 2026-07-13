/**
 * File Writer Service — Electron main process
 *
 * Saves the recorded video (WebM blob from renderer) and cursor telemetry
 * dataset (cursor.json) to disk under a session-specific folder.
 *
 * Output structure:
 *   recordings/
 *   └── session-<timestamp>/
 *       ├── video.webm
 *       ├── cursor.json
 *       └── metadata.json
 */

import * as fs from "fs";
import * as path from "path";
import type { CursorSample, CursorDataset, RecordingMetadata } from "../../../shared/types";
import { screen } from "electron";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface SaveRecordingOptions {
  sessionId: string;
  videoBuffer: Buffer;
  samples: CursorSample[];
  duration: number;
  frameRate: number;
  /** Resolution actually captured */
  resolution?: { width: number; height: number };
  sourceName?: string;
  sourceType?: "screen" | "window" | "region";
  /** Base directory to save recordings. Defaults to ~/recordings */
  baseDir?: string;
}

export interface SavedRecordingPaths {
  sessionDir: string;
  videoPath: string;
  cursorDatasetPath: string;
  metadataPath: string;
  fileSizeBytes: number;
}

/**
 * Save the full recording bundle (video + cursor dataset + metadata) to disk.
 * Returns the paths of the saved files.
 */
export async function saveRecording(
  opts: SaveRecordingOptions
): Promise<SavedRecordingPaths> {
  const {
    sessionId,
    videoBuffer,
    samples,
    duration,
    frameRate,
    resolution = { width: 1920, height: 1080 },
    sourceName = "Screen",
    sourceType = "screen",
    baseDir,
  } = opts;

  // Determine output directory
  const recordingsBase =
    baseDir ??
    path.join(
      process.env.HOME ?? process.env.USERPROFILE ?? ".",
      "recordings"
    );
  const sessionDir = path.join(recordingsBase, sessionId);
  fs.mkdirSync(sessionDir, { recursive: true });

  const videoPath = path.join(sessionDir, "video.webm");
  const cursorDatasetPath = path.join(sessionDir, "cursor.json");
  const metadataPath = path.join(sessionDir, "metadata.json");

  // ── 1. Save video ──────────────────────────────────────────────────────────
  fs.writeFileSync(videoPath, videoBuffer);
  const fileSizeBytes = fs.statSync(videoPath).size;

  // ── 2. Build and save cursor dataset ──────────────────────────────────────
  const primaryDisplay = screen.getPrimaryDisplay();
  const bounds = primaryDisplay.bounds;

  const dataset: CursorDataset = {
    version: 2,
    sessionId,
    duration,
    sampleRate: 120,
    dpi: primaryDisplay.scaleFactor,
    region: {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    },
    samples,
    clicks: samples.filter((s) => s.click),
    scrolls: samples.filter((s) => s.scroll),
    source: { type: sourceType, name: sourceName },
  };

  fs.writeFileSync(cursorDatasetPath, JSON.stringify(dataset, null, 2), "utf8");

  // ── 3. Save metadata ───────────────────────────────────────────────────────
  const metadata: RecordingMetadata = {
    sessionId,
    startedAt: Date.now() - duration * 1000,
    duration,
    resolution,
    frameRate,
    source: { type: sourceType, name: sourceName },
    videoPath,
    cursorDatasetPath,
  };

  fs.writeFileSync(metadataPath, JSON.stringify(metadata, null, 2), "utf8");

  console.log(`[FileWriter] Saved recording to ${sessionDir}`);

  return { sessionDir, videoPath, cursorDatasetPath, metadataPath, fileSizeBytes };
}

/**
 * Save only the cursor dataset (e.g. if video was saved separately).
 */
export function saveCursorDataset(
  dataset: CursorDataset,
  outputPath: string
): void {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(dataset, null, 2), "utf8");
}

/**
 * Load a cursor dataset from disk.
 */
export function loadCursorDataset(filePath: string): CursorDataset {
  const json = fs.readFileSync(filePath, "utf8");
  return JSON.parse(json) as CursorDataset;
}

/**
 * List all recording sessions in the base recordings directory.
 */
export function listRecordings(baseDir?: string): RecordingMetadata[] {
  const recordingsBase =
    baseDir ??
    path.join(
      process.env.HOME ?? process.env.USERPROFILE ?? ".",
      "recordings"
    );

  if (!fs.existsSync(recordingsBase)) return [];

  const sessions = fs
    .readdirSync(recordingsBase)
    .filter((name) =>
      fs.statSync(path.join(recordingsBase, name)).isDirectory()
    );

  const results: RecordingMetadata[] = [];
  for (const session of sessions) {
    const metaPath = path.join(recordingsBase, session, "metadata.json");
    if (fs.existsSync(metaPath)) {
      try {
        results.push(JSON.parse(fs.readFileSync(metaPath, "utf8")));
      } catch {
        // Corrupt metadata — skip
      }
    }
  }

  return results.sort((a, b) => b.startedAt - a.startedAt);
}
