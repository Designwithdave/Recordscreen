# ScreenStudio — Screen Recorder

A professional screen recording app with automatic cursor-driven Smart Zoom, custom cursor overlay, and a cinematic post-recording editor. Inspired by Focusee / Screen Studio.

---

## Architecture Overview

The app runs in two modes depending on whether `window.electronBridge` is detected at runtime:

| Mode | Trigger | Features |
|------|---------|----------|
| **`native_windows`** | Running inside Electron | Full feature set |
| **`browser_fallback`** | Plain browser / Vite dev server | Preview-only, Smart Zoom disabled |

The single source of truth for capability gating is `getCaptureCapabilities()` in `src/lib/nativeBridge.ts`. **Never check `isElectron()` directly in feature code — always use `getCaptureCapabilities()`.**

---

## Full Recording Pipeline

```
┌─────────────────── Electron main process ───────────────────┐
│                                                              │
│  recorder:start  ──►  cursor tracking starts (~120Hz)        │
│                        screen.getCursorScreenPoint()         │
│                        → NativeCursorSample[]               │
│                        → telemetry:batch IPC push           │
│                                                              │
│  recorder:stop   ──►  cursor dataset serialized              │
│                        → cursor.json                         │
│                                                              │
│  recorder:saveBlob ►  WebM ArrayBuffer from renderer        │
│                        → video.webm                          │
│                                                              │
└──────────────────────────────────────────────────────────────┘
              ▲ IPC (contextBridge) ▼
┌─────────────────── React renderer (Vite) ────────────────────┐
│                                                              │
│  ScreenRecorder.tsx                                          │
│    ├── selectScreenSource()  → MediaStream via getDisplayMedia│
│    ├── startMediaRecorder()  → WebM chunks via MediaRecorder │
│    ├── startMouseTracking()  → DOM events + rAF heartbeat    │
│    │   (browser fallback only — Electron uses IPC telemetry) │
│    └── stopScreenCapture()                                   │
│         ├── migrateLegacyEvents()                            │
│         ├── preprocessCursorDataset()                        │
│         └── generateZoomKeyframes()  ← native mode ONLY      │
│                                                              │
│  Editor.tsx                                                  │
│    ├── cursorDataset → CursorDatasetAccessor                 │
│    ├── evaluateZoomAtTime() → zoom state per frame           │
│    └── cursor overlay via useEventDrivenCursor               │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

---

## Directory Structure

```
.
├── shared/                    ← Shared types + pure utility functions
│   ├── types.ts               ← CursorSample, CursorDataset, ZoomKeyframe, etc.
│   └── utils/
│       ├── interpolation.ts   ← evaluateZoomAtTime, bisectLeft, lerp, easing
│       └── smoothing.ts       ← EMA, Gaussian, Savitzky-Golay smoothing
│
├── electron/                  ← Electron main process (modular architecture)
│   ├── main.ts                ← Window bootstrap, IPC registration
│   ├── preload.ts             ← contextBridge → window.electronBridge
│   ├── tsconfig.json
│   ├── ipc/
│   │   ├── recording.ts       ← recorder:* + dataset:* IPC handlers
│   │   └── cursor.ts          ← cursor:getPosition, cursor:getMonitorDpi
│   └── services/
│       ├── cursorTracker.ts   ← ~120Hz cursor polling, pause/resume/stop
│       ├── fileWriter.ts      ← saveRecording(), cursor.json + metadata.json
│       └── screenRecorder.ts  ← desktopCapturer source enumeration
│
├── electron-wrapper/          ← Self-contained Electron app (alternative entry)
│   ├── src/main.ts            ← All IPC handlers + cursor telemetry in one file
│   ├── src/preload.ts         ← contextBridge (matches nativeBridge interface)
│   ├── scripts/dev.js         ← esbuild + Electron launcher for dev
│   └── package.json           ← electron + electron-builder config
│
└── src/                       ← React app (Vite)
    ├── lib/
    │   ├── nativeBridge.ts        ← CaptureMode, getCaptureCapabilities(), NativeBridge
    │   ├── cursorDataset.ts       ← CursorDatasetAccessor, migrateLegacyEvents
    │   ├── cursorPreprocessor.ts  ← preprocessCursorDataset() (5-stage pipeline)
    │   ├── cursorEngine.ts        ← DOM event tracking, region mapping
    │   ├── zoomKeyframes.ts       ← generateZoomKeyframes() (click/hover/dwell/motion/follow)
    │   ├── zoomSettings.ts         ← User-facing zoom settings → generator options
    │   └── videoExportCompositor.ts ← Export pipeline (canvas compositor)
    ├── hooks/
    │   ├── useHybridRecorder.ts   ← Full recording state machine
    │   └── useEventDrivenCursor.ts ← Cursor replay during video playback
    └── components/
        ├── ScreenRecorder.tsx     ← Main app component (orchestrates all state)
        └── recorder/
            ├── RecorderControls.tsx   ← Record/Pause/Stop button
            ├── SourceSelector.tsx     ← Screen/Webcam/Mic selection
            ├── QuickSettings.tsx      ← Resolution/FPS/Webcam position
            ├── PreviewWindow.tsx      ← Live preview with overlays
            ├── PostRecordingActions.tsx ← Trim/Export/Discard
            ├── Editor.tsx             ← Full-screen video editor
            ├── ExportModal.tsx        ← Export dialog + progress
            ├── ZoomKeyframeTimeline.tsx ← Visual zoom keyframe editor
            └── NativePipelineStatus.tsx ← Capability badge (native vs browser)
```

---

## Output Files

When recording stops (Electron mode), three files are written:

```
~/Videos/recordings/session-<timestamp>/
├── video.webm          ← Raw WebM recording from MediaRecorder
├── cursor.json         ← Full cursor telemetry dataset (CursorDataset v2)
└── metadata.json       ← RecordingMetadata (duration, FPS, source info)
```

`cursor.json` schema:
```json
{
  "version": 2,
  "sessionId": "session-1234567890",
  "duration": 42.7,
  "sampleRate": 120,
  "dpi": 1.5,
  "region": { "x": 0, "y": 0, "width": 1920, "height": 1080 },
  "samples": [{ "t": 0.0, "x": 48.2, "y": 61.7, "dpi": 1.5 }],
  "clicks":  [{ "t": 3.1, "x": 52.0, "y": 48.3, "click": true }],
  "scrolls": [],
  "source":  { "type": "screen", "name": "Primary Display" }
}
```

---

## Capability Gating (Single Source of Truth)

```ts
import { getCaptureCapabilities } from '@/lib/nativeBridge';

const caps = getCaptureCapabilities();

// ✅ Correct — use the caps object everywhere
if (caps.supportsSmartZoom) {
  const keyframes = generateZoomKeyframes(dataset);
}

// ❌ Wrong — never gate on isElectron() directly in feature code
if (isElectron()) { ... }
```

| Capability | Browser | Electron |
|-----------|---------|----------|
| `hasDesktopTelemetry` | ❌ DOM only | ✅ 120Hz OS |
| `hasDpiAwareCursorMapping` | ❌ | ✅ |
| `supportsSmartZoom` | ❌ | ✅ |
| `supportsCursorReplacement` | ❌ | ✅ |
| `supportsCursorSuppression` | ❌ | ✅ |
| `supportsDeterministicReplay` | ❌ | ✅ |

---

## AI Agent

Press **Ctrl/Cmd+J**, or click **Agent** in the title bar, and tell ScreenRec what you want: "record my screen for 15 seconds, make it vertical and add captions." The agent records, edits and opens the export dialog for you. It works with Claude, OpenAI, Gemini, OpenRouter, Ollama, LM Studio, or any OpenAI-compatible server. See [docs/AGENT.md](docs/AGENT.md).

## AI Control (MCP)

ScreenRec has a built-in MCP server, so AI assistants such as Claude Desktop, Claude Code and Cursor can start and stop recordings, take screenshots and find saved files. Turn it on from **Window > AI Control (MCP)**, then use **Window > Copy MCP Setup** to connect a client. See [docs/MCP.md](docs/MCP.md) for setup, the list of tools and the security model.

---

## Development

### Browser mode (Tempo / Vite):
```bash
npm run dev
```
Opens at `http://localhost:5173`. Full UI works. Smart Zoom disabled (browser fallback mode). Useful for UI development.

### Electron mode (native Windows recording):
```bash
# Terminal 1 — Vite dev server
npm run dev

# Terminal 2 — Electron wrapper
cd electron-wrapper
npm install
npm run dev
```

---

## Production Build (Windows installer)

```bash
# 1. Build React app
npm run build           # → dist/

# 2. Package with Electron Builder
cd electron-wrapper
npm run build           # esbuild compile
npm run dist            # electron-builder → release/Screen Recorder Setup.exe
```

---

## Smart Zoom Algorithm

Zoom keyframes are generated from `cursor.json` **after recording** — never from the live browser cursor.

Trigger priority (highest → lowest):
1. **CLICK LOCK** — 1.85× zoom on click events, held for 2s
2. **HOVER PAUSE** — 1.35× zoom when cursor velocity < 8%/sec for ≥ 350ms
3. **DWELL** — 1.35× on sustained stationary pauses (radius-based)
4. **MOTION INTENT** — 1.20× zoom on direction reversal / approach-stop
5. **SCROLL ZOOM** — 1.25× mild zoom on scroll bursts
6. **CURSOR FOLLOW** — 1.10× soft follow, every 500ms (opt-in, off by default)
7. **RETURN** — 1.0× (no zoom) between triggers, smooth transition out

**Timing model.** A keyframe owns the transition that starts at its own `time`
and lasts its own `duration`. Before that transition starts the previous state
holds, and once it completes the new state holds until the next keyframe — so a
click's 0.4s push-in takes 0.4s and its 2s hold is a real hold at peak zoom
rather than a slow drift back out. Transitions compress if a later keyframe
interrupts them, so playback stays continuous when triggers stack.

**Preview and export share one evaluator.** `evaluateZoomAtTime()` in
`shared/utils/interpolation.ts` is the only zoom evaluator in the codebase; the
preview (`timelineState.getTransformAtTime`), the editor timeline
(`editorTimeline.evaluateTimelineTransform`) and both export renderers
(`export-engine/frameRenderer.ts`, `lib/videoExportCompositor.ts`) all call it,
so a scrubbed frame and a rendered frame resolve to the same transform.

**User-facing settings** live in `src/lib/zoomSettings.ts` and are translated
into generator options by `toGeneratorOptions()`. They are what the Zoom
section of Advanced Settings edits, and they are persisted to local storage.
