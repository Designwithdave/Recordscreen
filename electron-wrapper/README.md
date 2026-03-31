# Screen Recorder — Electron Wrapper

This is the native Electron shell that wraps the React (Tempo Lab) UI and provides:

- **Desktop capture** via `desktopCapturer`
- **Windows cursor telemetry** at ~120Hz via `screen.getCursorScreenPoint()`
- **IPC bridge** matching `window.electronBridge` expected by `src/lib/nativeBridge.ts`
- **FFmpeg video muxing** (gdigrab or MediaRecorder WebM → MP4)

---

## Quick Start

```bash
cd electron-wrapper
npm install
npm run dev          # starts Electron pointing at http://localhost:5173
```

Then in a separate terminal, from the project root:

```bash
npm run dev          # starts the Vite dev server on :5173
```

---

## Production Build

```bash
# 1. Build the React app
cd ..                # project root
npm run build        # outputs to dist/

# 2. Package Electron
cd electron-wrapper
npm run build        # bundles main + preload with esbuild
npm run dist         # runs electron-builder → produces installer in electron-wrapper/release/
```

---

## File Structure

```
electron-wrapper/
├── package.json          ← Electron + electron-builder config
├── tsconfig.json
├── scripts/
│   └── dev.js            ← esbuild + electron launcher for development
├── src/
│   ├── main.ts           ← Electron main process (IPC handlers, cursor telemetry)
│   └── preload.ts        ← contextBridge exposing electronBridge to the renderer
└── assets/
    └── icon.ico          ← App icon (replace with your own, Windows .ico)
```

---

## Architecture

```
React UI (Tempo Lab — Vite)          Electron Main Process
┌─────────────────────────────┐      ┌────────────────────────────────┐
│  nativeBridge.ts            │      │  main.ts                       │
│  window.electronBridge      │◄────►│  ipcMain handlers              │
│  · getSources()             │  IPC │  · recorder:getSources         │
│  · startRecording()         │      │  · recorder:start              │
│  · stopRecording()          │      │  · recorder:stop               │
│  · onTelemetryBatch()       │      │  · telemetry:batch (push)      │
└─────────────────────────────┘      │  · desktopCapturer             │
                                     │  · screen.getCursorScreenPoint │
                                     └────────────────────────────────┘
```

---

## Capability Flags (what gets unlocked)

Once running inside this Electron wrapper, `getCaptureCapabilities()` in the React app returns:

| Flag | Browser | Electron |
|------|---------|----------|
| `mode` | `browser_fallback` | `native_windows` |
| `hasDesktopTelemetry` | ❌ | ✅ |
| `hasDpiAwareCursorMapping` | ❌ | ✅ |
| `supportsSmartZoom` | ❌ | ✅ |
| `supportsCursorReplacement` | ❌ | ✅ |
| `supportsCursorSuppression` | ❌ | ✅ |
| `supportsDeterministicReplay` | ❌ | ✅ |

The React app detects Electron via `window.electronBridge !== undefined`.
