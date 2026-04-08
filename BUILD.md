# Windows Production Build Guide

## Prerequisites

- Node.js 18+
- npm 9+
- Windows (or cross-compile from Linux/macOS — requires Wine for NSIS)

## Setup

```bash
npm install
```

This automatically runs `copy-ffmpeg.cjs` (postinstall) to copy the FFmpeg binary into `dist-electron/`.

## Build for Windows (.exe)

```bash
npm run electron:build:win
```

This runs three steps in sequence:
1. **`vite build`** — compiles React app → `dist/`
2. **`node scripts/electron-build.cjs`** — compiles Electron main + preload → `dist-electron/main.js` + `dist-electron/preload.js`
3. **`electron-builder --win`** — packages everything → `release/Screen Recorder Setup.exe`

## Output

```
release/
  Screen Recorder Setup.exe   ← Windows NSIS installer
  win-unpacked/               ← Unpacked app (for testing without install)
```

## Project Structure (Build Artifacts)

```
dist/              ← Vite-built React frontend (loaded via file:// in production)
dist-electron/
  main.js          ← Compiled Electron main process (entry point)
  preload.js       ← Compiled Electron preload script
release/           ← electron-builder output
resources/
  ffmpeg/
    ffmpeg.exe     ← FFmpeg binary (via extraResources)
```

## Icons

Place icon files in `public/images/`:
- `public/images/icon.ico` — Windows (256x256 recommended) ✅ already present
- `public/icon.icns` — macOS
- `public/icon.png` — Linux (512x512 recommended)

## Key Architecture Decisions

### 1. `"main": "dist-electron/main.js"`
The `main` field in `package.json` tells Electron where to find the entry point.

### 2. `base: "./"` in Vite config
Critical for `file://` protocol in Electron production. Without this, assets use absolute `/` paths which break when loaded from the filesystem.

### 3. FFmpeg in production
FFmpeg binary is placed in `resources/ffmpeg/ffmpeg.exe` via `extraResources` in electron-builder config.
The `getFFmpegPath()` function in `electron/ipc/export.ts` uses `process.resourcesPath` when `app.isPackaged` is true.

### 4. Preload: `.cjs` in dev, `.js` in prod
- Dev build (`electron-dev.cjs`): outputs `preload.cjs` (avoids ESM conflicts in development)
- Prod build (`electron-build.cjs`): outputs `preload.js` (required by electron-builder)
- `main.ts` auto-detects which file exists at runtime

## Troubleshooting

### Blank screen after build
- Ensure `dist/index.html` exists before running electron-builder
- Check that `vite.config.ts` has `base: "./"` for production
- Open DevTools in the packaged app: add `mainWindow.webContents.openDevTools()` temporarily

### FFmpeg not found
- Verify `extraResources` config in `package.json`
- Check `release/win-unpacked/resources/ffmpeg/ffmpeg.exe` exists after build

### `dist-electron/main.js` missing
- Run `node scripts/electron-build.cjs` manually to diagnose esbuild errors

## electron-wrapper/ — Legacy Reference Only

The `electron-wrapper/` directory contains an earlier standalone Electron wrapper project.
It is **not used** by any of the `npm run electron:build*` scripts in the root `package.json`.

The production build pipeline is entirely driven from the root:
1. `vite build` → `dist/`
2. `node scripts/electron-build.cjs` → `dist-electron/`
3. `electron-builder --win` → `release/`

Do not run `npm run dist` inside `electron-wrapper/` expecting it to produce the same output.
