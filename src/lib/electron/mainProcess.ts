/**
 * Electron Main Process — Native Windows Recorder Service
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Architecture
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  This file runs in the Electron main process (Node.js, not the browser).
 *  It is NOT bundled with the React app — it lives in a separate Electron project.
 *
 *  Copy this file into your Electron project's src/main.ts
 *  and add the native add-on reference (see nativeHook section below).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  IPC Channels
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   renderer → main:
 *     recorder:getSources    → list capturable windows/screens
 *     recorder:getMonitors   → list monitors with DPI info
 *     recorder:start         → begin capture session
 *     recorder:stop          → end capture, flush dataset to disk
 *     recorder:pause         → pause capture
 *     recorder:resume        → resume capture
 *     dataset:load           → read cursor.json from disk
 *
 *   main → renderer:
 *     telemetry:batch        → live cursor samples (~60fps)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Native Add-on (Windows only)
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  For production-quality Windows cursor telemetry you need a native Node.js
 *  add-on that:
 *    1. Calls SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)
 *    2. Installs a WH_MOUSE_LL global hook (or uses Raw Input)
 *    3. Calls GetCursorPos() at 240Hz in a dedicated thread
 *    4. Emits batches of NativeCursorSample via N-API callbacks
 *
 *  Recommended open-source foundation: @nodegui/win32-api or a custom NAPI module.
 *
 *  For development/testing, this file falls back to polling GetCursorPos via
 *  Electron's screen API which gives ~60Hz without Raw Input.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  IMPORTANT: This is a TEMPLATE — not executed in the browser.
 *  The React app communicates with this via window.electronBridge (nativeBridge.ts).
 * ─────────────────────────────────────────────────────────────────────────────
 */

// ============================================================================
// TYPE DEFINITIONS (mirrored from nativeBridge.ts)
// ============================================================================

interface NativeCursorSample {
  t: number;
  x: number;
  y: number;
  click?: boolean;
  scroll?: boolean;
  scrollDelta?: number;
  dpi?: number;
}

interface RecorderStartOptions {
  sourceId: string;
  width: number;
  height: number;
  frameRate: number;
  captureAudio: boolean;
  micDeviceId?: string;
  captureTelemetry: boolean;
}

interface RecordingArtifacts {
  sessionId: string;
  videoPath: string;
  cursorDatasetPath: string;
  duration: number;
  fileSizeBytes: number;
}

// ============================================================================
// ELECTRON MAIN PROCESS (Template)
// ============================================================================

/*
import { app, BrowserWindow, ipcMain, screen, desktopCapturer } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { spawn, ChildProcess } from 'child_process';

// ── Session state ─────────────────────────────────────────────────────────────

let mainWindow: BrowserWindow | null = null;
let recordingSession: {
  sessionId: string;
  startTime: number;
  outputPath: string;
  datasetPath: string;
  samples: NativeCursorSample[];
  ffmpegProcess: ChildProcess | null;
  telemetryInterval: NodeJS.Timer | null;
  isPaused: boolean;
  pauseOffset: number;    // accumulated pause time
  pauseStart: number;
} | null = null;

// ── App bootstrap ─────────────────────────────────────────────────────────────

app.on('ready', () => {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Load the React app
  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
});

// ── IPC: Get capture sources ──────────────────────────────────────────────────

ipcMain.handle('recorder:getSources', async () => {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 320, height: 180 },
  });

  return sources.map((src) => ({
    id: src.id,
    name: src.name,
    type: src.id.startsWith('screen') ? 'screen' : 'window',
    thumbnailDataUrl: src.thumbnail.toDataURL(),
  }));
});

// ── IPC: Get monitors ─────────────────────────────────────────────────────────

ipcMain.handle('recorder:getMonitors', async () => {
  const displays = screen.getAllDisplays();
  return displays.map((d) => ({
    id: String(d.id),
    label: `Display ${d.id}`,
    bounds: d.bounds,
    scaleFactor: d.scaleFactor,
    isPrimary: d.id === screen.getPrimaryDisplay().id,
  }));
});

// ── IPC: Start recording ──────────────────────────────────────────────────────

ipcMain.handle('recorder:start', async (_, opts: RecorderStartOptions) => {
  const sessionId = `session-${Date.now()}`;
  const outputDir = app.getPath('videos');
  const outputPath = path.join(outputDir, `${sessionId}.mp4`);
  const datasetPath = path.join(outputDir, `${sessionId}-cursor.json`);

  // Start FFmpeg to capture from desktopCapturer stream
  // (In production: use Electron's nativeImage + MediaRecorder via renderer,
  //  or pipe from a native capture device)
  //
  // For Windows, the recommended approach:
  //   ffmpeg -f gdigrab -framerate 60 -i desktop -c:v h264_nvenc -y output.mp4
  //
  // Or using the Electron desktopCapturer stream piped to a WebM container
  // that is then remuxed to MP4 after recording stops.

  const ffmpegArgs = [
    '-f', 'gdigrab',
    '-framerate', String(opts.frameRate),
    '-i', 'desktop',
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-crf', '18',
    '-y',
    outputPath,
  ];

  const ffmpeg = spawn('ffmpeg', ffmpegArgs, { stdio: 'pipe' });

  // ── Start cursor telemetry polling ──────────────────────────────────────────
  //
  // Electron's screen.getCursorScreenPoint() polls the OS cursor at the
  // requested interval. For production quality, replace this with a native
  // add-on using WH_MOUSE_LL / Raw Input for sub-millisecond timestamps.

  const startTime = Date.now();
  const primaryDisplay = screen.getPrimaryDisplay();
  const { scaleFactor } = primaryDisplay;

  const samples: NativeCursorSample[] = [];
  let lastX = -1;
  let lastY = -1;

  const telemetryInterval = setInterval(() => {
    if (recordingSession?.isPaused) return;

    const pt = screen.getCursorScreenPoint();
    const t = (Date.now() - startTime - (recordingSession?.pauseOffset ?? 0)) / 1000;

    // Map to [0-100]% of screen
    const bounds = screen.getPrimaryDisplay().bounds;
    const x = Math.max(0, Math.min(100, ((pt.x - bounds.x) / bounds.width) * 100));
    const y = Math.max(0, Math.min(100, ((pt.y - bounds.y) / bounds.height) * 100));

    const sample: NativeCursorSample = { t, x, y, dpi: scaleFactor };
    samples.push(sample);

    lastX = x;
    lastY = y;

    // Emit batch to renderer
    mainWindow?.webContents.send('telemetry:batch', [sample]);
  }, 1000 / 60); // ~60Hz

  // ── Click tracking via global hook ─────────────────────────────────────────
  //
  // In production, use a native add-on:
  //   const hook = require('./native-hook');
  //   hook.onMouseDown((pt) => { ... });
  //
  // For now, we detect clicks via an IPC message from the renderer.

  recordingSession = {
    sessionId,
    startTime,
    outputPath,
    datasetPath,
    samples,
    ffmpegProcess: ffmpeg,
    telemetryInterval,
    isPaused: false,
    pauseOffset: 0,
    pauseStart: 0,
  };

  return { sessionId, startedAt: startTime };
});

// ── IPC: Stop recording ───────────────────────────────────────────────────────

ipcMain.handle('recorder:stop', async () => {
  if (!recordingSession) throw new Error('No active recording session');

  const { sessionId, startTime, outputPath, datasetPath, samples,
          ffmpegProcess, telemetryInterval } = recordingSession;

  // Stop telemetry polling
  clearInterval(telemetryInterval!);

  // Stop FFmpeg gracefully
  if (ffmpegProcess && !ffmpegProcess.killed) {
    ffmpegProcess.stdin?.write('q');
    await new Promise((res) => ffmpegProcess.on('close', res));
  }

  const duration = (Date.now() - startTime) / 1000;

  // Build and persist cursor dataset
  const primaryDisplay = screen.getPrimaryDisplay();
  const bounds = primaryDisplay.bounds;

  const dataset = {
    version: 2,
    sessionId,
    duration,
    sampleRate: 60,
    dpi: primaryDisplay.scaleFactor,
    region: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    samples,
    clicks: samples.filter((s) => s.click),
    scrolls: samples.filter((s) => s.scroll),
    source: { type: 'screen', name: 'Primary Display' },
  };

  fs.writeFileSync(datasetPath, JSON.stringify(dataset, null, 2), 'utf8');

  const stat = fs.statSync(outputPath);

  recordingSession = null;

  return {
    sessionId,
    videoPath: outputPath,
    cursorDatasetPath: datasetPath,
    duration,
    fileSizeBytes: stat.size,
  } as RecordingArtifacts;
});

// ── IPC: Pause / Resume ───────────────────────────────────────────────────────

ipcMain.handle('recorder:pause', async () => {
  if (recordingSession) {
    recordingSession.isPaused = true;
    recordingSession.pauseStart = Date.now();
    recordingSession.ffmpegProcess?.stdin?.write('s'); // pause FFmpeg
  }
});

ipcMain.handle('recorder:resume', async () => {
  if (recordingSession && recordingSession.isPaused) {
    recordingSession.pauseOffset += Date.now() - recordingSession.pauseStart;
    recordingSession.isPaused = false;
  }
});

// ── IPC: Load dataset from disk ───────────────────────────────────────────────

ipcMain.handle('dataset:load', async (_, filePath: string) => {
  const json = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(json);
});
*/

// ============================================================================
// PRELOAD SCRIPT TEMPLATE
// ============================================================================

/*
// src/preload.ts — contextBridge exposes electronBridge to the renderer

import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronBridge', {
  // Source discovery
  getSources:   () => ipcRenderer.invoke('recorder:getSources'),
  getMonitors:  () => ipcRenderer.invoke('recorder:getMonitors'),

  // Recording lifecycle
  startRecording:  (opts: unknown) => ipcRenderer.invoke('recorder:start', opts),
  stopRecording:   ()              => ipcRenderer.invoke('recorder:stop'),
  pauseRecording:  ()              => ipcRenderer.invoke('recorder:pause'),
  resumeRecording: ()              => ipcRenderer.invoke('recorder:resume'),

  // Dataset I/O
  loadDataset: (path: string) => ipcRenderer.invoke('dataset:load', path),

  // Live telemetry streaming
  onTelemetryBatch:  (cb: Function) => ipcRenderer.on('telemetry:batch', (_, data) => cb(data)),
  offTelemetryBatch: (cb: Function) => ipcRenderer.off('telemetry:batch', cb as any),
});
*/

export {};
