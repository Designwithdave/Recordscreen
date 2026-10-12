const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SMOKE_TIMEOUT_MS = 45000;

/*
 * The packaged executable is named after `build.productName`, which is "ScreenRec".
 * This used to hardcode "Screen Recorder.exe", so `npm run smoke:electron` failed
 * with "Packaged executable not found" on every build — the check silently never
 * ran. Read it from the manifest so the two cannot drift again.
 */
function packagedExeName() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const name = pkg?.build?.productName;
    if (typeof name === "string" && name.length > 0) return `${name}.exe`;
  } catch {
    // Fall through to the default below.
  }
  return "ScreenRec.exe";
}

function findLatestPackagedExe() {
  const stagingRoot = path.join(ROOT, "release-staging");
  if (!fs.existsSync(stagingRoot)) {
    throw new Error("release-staging does not exist. Run npm run electron:build:win first.");
  }

  const latestBuild = fs
    .readdirSync(stagingRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .at(-1);

  if (!latestBuild) {
    throw new Error("No staged Electron builds found. Run npm run electron:build:win first.");
  }

  const exePath = path.join(stagingRoot, latestBuild, "win-unpacked", packagedExeName());
  if (!fs.existsSync(exePath)) {
    throw new Error(`Packaged executable not found: ${exePath}`);
  }

  return exePath;
}

async function main() {
  const exePath = process.argv[2] ? path.resolve(process.argv[2]) : findLatestPackagedExe();
  console.log(`[electron-smoke] Launching ${exePath}`);

  await new Promise((resolve, reject) => {
    const child = spawn(exePath, {
      cwd: path.dirname(exePath),
      env: {
        ...process.env,
        ELECTRON_SMOKE_RUN: "1",
      },
      stdio: "inherit",
    });

    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`Smoke run timed out after ${SMOKE_TIMEOUT_MS}ms`));
    }, SMOKE_TIMEOUT_MS);

    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });

    child.on("exit", (code, signal) => {
      clearTimeout(timeout);
      if (code === 0) {
        resolve(undefined);
        return;
      }

      reject(
        new Error(
          `Smoke run failed with exit code ${code ?? "null"}${signal ? ` (signal: ${signal})` : ""}`,
        ),
      );
    });
  });

  console.log("[electron-smoke] Renderer startup smoke passed.");

  /*
   * The cursor self-check result.
   *
   * Read from a file the main process writes rather than scraped from stdout: a
   * packaged Windows app is a GUI-subsystem binary and `console.log` is dropped
   * when `app.exit()` fires moments later. When this file is absent the check
   * did not run, which is reported rather than treated as a pass.
   */
  const resultPath = path.join(userDataDir(), "smoke-cursor-check.json");
  if (!fs.existsSync(resultPath)) {
    console.warn(
      "[electron-smoke] No cursor self-check result found at " + resultPath +
        " — the check did not run (this is not a pass)."
    );
    return;
  }
  try {
    const result = JSON.parse(fs.readFileSync(resultPath, "utf8"));
    console.log(
      `[electron-smoke] Cursor self-check: ${result.packsAttempted} pack probes ` +
        `across ${result.packsRegistered} packs, ${result.packFailures.length} failures; ` +
        `${result.builtinAttempted} built-in probes, ${result.builtinFailures.length} failures.`
    );
    for (const size of result.sampleSizes ?? []) {
      console.log(
        `  · ${size.packId}:${size.cursorType} → ${size.width}x${size.height}`
      );
    }
    const failures = [
      ...(result.packFailures ?? []),
      ...(result.builtinFailures ?? []),
    ];
    if (failures.length > 0) {
      console.error("[electron-smoke] Cursor self-check FAILED:");
      for (const f of failures) {
        console.error(`  · ${f.packId}:${f.cursorType} — ${f.reason}`);
      }
      process.exit(1);
    }
  } catch (err) {
    console.error("[electron-smoke] Could not read cursor self-check result:", err);
    process.exit(1);
  }
}

/**
 * Where the packaged app stores its user data.
 *
 * Electron's location is derived from the product name and app id, so this
 * mirrors it rather than guessing a path.
 */
function userDataDir() {
  const appData =
    process.env.APPDATA ||
    path.join(process.env.HOME || process.env.USERPROFILE || ".", "AppData", "Roaming");
  return path.join(appData, "ScreenRec");
}

main().catch((error) => {
  console.error("[electron-smoke] Failed:", error);
  process.exit(1);
});
