/**
 * Dev launcher — compiles the Electron main + preload with esbuild
 * then spawns Electron pointing at the Vite dev server.
 *
 * Usage (from project root):
 *   node scripts/electron-dev.cjs
 *
 * Requires the Vite dev server to already be running:
 *   npm run dev      (in a separate terminal)
 */

const { build } = require("esbuild");
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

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
    // Force .cjs extension so Node (with "type":"module") treats them as CommonJS
    outExtension: { ".js": ".cjs" },
    // Tell esbuild where to resolve shared/
    tsconfig: path.join(ROOT, "electron/tsconfig.json"),
  });

  console.log("[electron-dev] Launching Electron...");

  // require("electron") returns the actual binary path (e.g. electron.exe on Windows)
  // require.resolve("electron") returns the JS entry file — DO NOT use that for spawn
  const electronBin = require("electron");
  console.log("[electron-dev] Electron binary:", electronBin);

  const chromiumArgs = process.env.SCREENREC_DEVTOOLS_CDP_PORT
    ? [`--remote-debugging-port=${process.env.SCREENREC_DEVTOOLS_CDP_PORT}`]
    : [];
  const child = spawn(electronBin, [...chromiumArgs, path.join(OUT_DIR, "main.cjs")], {
    stdio: "inherit",
    shell: false,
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
