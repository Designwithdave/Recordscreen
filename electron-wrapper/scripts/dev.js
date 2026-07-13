/**
 * Dev launcher script.
 *
 * Usage (from electron-wrapper/):
 *   node scripts/dev.js
 *
 * This compiles main.ts + preload.ts with esbuild (fast, no tsc needed for dev)
 * then launches Electron pointing at the Vite dev server on :5173.
 *
 * Make sure the Vite dev server is running first:
 *   cd .. && npm run dev
 */

const { execSync, spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

// ── 1. Compile main.ts and preload.ts via esbuild ─────────────────────────────
console.log("⚙️  Compiling main + preload with esbuild...");

const distDir = path.join(__dirname, "../dist");
if (!fs.existsSync(distDir)) fs.mkdirSync(distDir, { recursive: true });

execSync(
  `npx esbuild src/main.ts --bundle --platform=node --external:electron --outfile=dist/main.js --format=cjs --sourcemap`,
  { stdio: "inherit", cwd: path.join(__dirname, "..") }
);

execSync(
  `npx esbuild src/preload.ts --bundle --platform=node --external:electron --outfile=dist/preload.js --format=cjs --sourcemap`,
  { stdio: "inherit", cwd: path.join(__dirname, "..") }
);

console.log("✅  Compilation complete.\n");

// ── 2. Launch Electron ────────────────────────────────────────────────────────
console.log("🚀  Launching Electron (connecting to http://localhost:5173)...\n");

const electronBin = require.resolve("electron/cli.js");

const child = spawn(
  process.execPath,
  [electronBin, path.join(__dirname, "../dist/main.js")],
  {
    env: {
      ...process.env,
      NODE_ENV: "development",
      ELECTRON_DEV: "true",
      VITE_DEV_URL: "http://localhost:5173",
    },
    stdio: "inherit",
  }
);

child.on("close", (code) => {
  process.exit(code ?? 0);
});
