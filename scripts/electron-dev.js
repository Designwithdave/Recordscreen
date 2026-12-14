/**
 * Dev launcher — compiles the Electron main + preload with esbuild
 * then spawns Electron pointing at the Vite dev server.
 *
 * Usage (from project root):
 *   node scripts/electron-dev.js
 *
 * Requires the Vite dev server to already be running:
 *   npm run dev      (in a separate terminal)
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";

const require = createRequire(import.meta.url);
const { build } = require("esbuild");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "dist-electron");

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log("[electron-dev] Compiling main + preload...");

  await build({
    entryPoints: [
      path.join(ROOT, "electron/main.ts"),
      path.join(ROOT, "electron/preload.ts"),
    ],
    bundle: true,
    platform: "node",
    target: "node18",
    external: ["electron"],
    outdir: OUT_DIR,
    sourcemap: true,
    format: "cjs",
    // Tell esbuild where to resolve shared/
    tsconfig: path.join(ROOT, "electron/tsconfig.json"),
  });

  console.log("[electron-dev] Launching Electron...");

  const electronBin = require("electron");
  const remoteDebuggingPort = process.env.SCREENREC_CDP_PORT;
  const electronArgs = remoteDebuggingPort
    ? [`--remote-debugging-port=${remoteDebuggingPort}`, path.join(OUT_DIR, "main.js")]
    : [path.join(OUT_DIR, "main.js")];

  const child = spawn(electronBin, electronArgs, {
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: "development",
      ELECTRON_DEV: "true",
      VITE_DEV_URL: "http://localhost:5173",
    },
  });

  child.on("close", (code) => {
    console.log(`[electron-dev] Electron exited with code ${code}`);
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error("[electron-dev] Build failed:", err);
  process.exit(1);
});
