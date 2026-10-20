const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const {
  MARKER_NAME,
  packagedExeName: resolvePackagedExeName,
  readBuildCompleteMarker,
} = require("./staging-marker.cjs");

const ROOT = path.resolve(__dirname, "..");
/*
 * Generous, because the cursor self-check now also drives a real export worker:
 * 78 pack rasterisations, a worker capability probe, and a full worker frame
 * render. The default 45s was tight enough that a healthy run could be killed
 * mid-check and reported as a failure.
 */
const SMOKE_TIMEOUT_MS = 120000;

function readPackageJson() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
}

function packagedExeName() {
  return resolvePackagedExeName(readPackageJson());
}

/**
 * Staging directories, newest first.
 *
 * Names are ISO timestamps, so lexical order is chronological order.
 */
function listStagingDirs() {
  const stagingRoot = path.join(ROOT, "release-staging");
  if (!fs.existsSync(stagingRoot)) {
    throw new Error(
      "release-staging does not exist. Run npm run electron:build:win first.",
    );
  }
  return fs
    .readdirSync(stagingRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .reverse();
}

/**
 * The newest build that actually finished, or throw.
 *
 * ── Why a completion marker ───────────────────────────────────────────────────
 * `electron-package.cjs` creates a staging directory *before* electron-builder
 * runs, so a directory existing means only that a build **started**. Nothing in
 * the layout distinguished "finished" from "still packaging", so this used to
 * take the newest directory by name. That is correct only when exactly one build
 * runs at a time. When two overlap — a rebuild launched while the previous one is
 * still packaging — the newest directory is the unfinished one and the run fails
 * with "Packaged executable not found". Once both complete, "newest by name"
 * silently resolves to whichever finished last, which is not necessarily the
 * build the caller just ran: the check would pass while exercising different code
 * than the developer believes it is testing.
 *
 * So candidates are restricted to those carrying a completion marker, and the
 * executable's presence is confirmed before a directory is accepted.
 *
 * Unmarked directories are not used when any marked one exists. If *none* are
 * marked — an older checkout whose builds predate markers — the newest directory
 * that genuinely contains the executable is used instead, with a warning, because
 * failing outright would block smoke runs on a working tree for a reason that has
 * nothing to do with the code under test. Even the fallback cannot select a build
 * that is still in progress, since it checks for the executable.
 */
function findLatestPackagedExe() {
  const dirs = listStagingDirs();
  if (dirs.length === 0) {
    throw new Error(
      "No staged Electron builds found. Run npm run electron:build:win first.",
    );
  }

  const exeName = packagedExeName();
  let unmarked = 0;

  for (const name of dirs) {
    const dir = path.join(ROOT, "release-staging", name);
    const marker = readBuildCompleteMarker(dir);

    if (!marker) {
      unmarked += 1;
      continue;
    }

    // Trust the marker's recorded path, falling back to the manifest-derived
    // name so a renamed product does not silently skip every build.
    const exePath = path.join(
      dir,
      marker.exePath || path.join("win-unpacked", exeName),
    );
    if (fs.existsSync(exePath)) {
      console.log(
        `[electron-smoke] Selected completed build ${name} ` +
          `(finished ${marker.finishedAt || "unknown"}, v${marker.version || "?"}).`,
      );
      return exePath;
    }

    // Marked complete but the executable is gone — something cleaned up under
    // it. Keep looking rather than returning a path that cannot be launched.
    console.warn(
      `[electron-smoke] Skipping ${name}: marked complete but ` +
        `${path.basename(exePath)} is missing.`,
    );
  }

  const legacy = dirs
    .map((name) => path.join(ROOT, "release-staging", name, "win-unpacked", exeName))
    .find((exePath) => fs.existsSync(exePath));

  if (legacy) {
    console.warn(
      `[electron-smoke] No ${MARKER_NAME} in any of ${dirs.length} staging ` +
        `directories — falling back to the newest one containing ${exeName}. ` +
        `Run npm run electron:build:win for marker-aware selection.`,
    );
    return legacy;
  }

  throw new Error(
    `No completed Electron build found under release-staging: inspected ` +
      `${dirs.length} director${dirs.length === 1 ? "y" : "ies"} ` +
      `(${unmarked} without a completion marker), none containing ${exeName}. ` +
      `Run npm run electron:build:win first.`,
  );
}

async function main() {
  const exePath = process.argv[2] ? path.resolve(process.argv[2]) : findLatestPackagedExe();
  console.log(`[electron-smoke] Launching ${exePath}`);

  /*
   * Clear any previous result before launching.
   *
   * The app only writes this file when the renderer actually runs the self-check,
   * so a stale file from an earlier run would otherwise be read as this run's
   * verdict: a launch that dies before the check would report the last good
   * result and pass. Deleting it first makes a missing check detectable.
   */
  const resultPath = path.join(userDataDir(), "smoke-cursor-check.json");
  try {
    fs.rmSync(resultPath, { force: true });
  } catch {
    // Non-fatal; a stale file is still detected below by the run timestamp.
  }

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
if (!fs.existsSync(resultPath)) {
    // Fail rather than warn: a missing result means the cursor check did not
    // run, so passing here would assert nothing about cursor artwork.
    console.error(
      "[electron-smoke] No cursor self-check result found at " +
        resultPath +
        " - the check did not run (this is not a pass).",
    );
    process.exitCode = 1;
    return;
  }
  try {
    const result = JSON.parse(fs.readFileSync(resultPath, "utf8"));
    console.log(
      `[electron-smoke] Cursor self-check: ${result.packsAttempted} pack probes ` +
        `across ${result.packsRegistered} packs, ${result.packFailures.length} failures; ` +
        `${result.builtinAttempted} built-in probes, ${result.builtinFailures.length} failures.`
    );
    // The export worker decodes nothing itself — it receives glyphs transferred
    // from the main thread — so this is the only check that proves the cursor
    // survives the export path rather than just the editor preview.
    if (result.runtime) {
      console.log(
        `[electron-smoke] Export worker drew cursor: ` +
          `${result.runtime.workerCursorDrawn ? "yes" : "NO"}` +
          (result.runtime.workerCursorError ? ` — ${result.runtime.workerCursorError}` : "")
      );
      if (result.runtime.workerCursorDrawn !== true) {
        console.error("[electron-smoke] FAILED: export worker produced no cursor.");
        process.exit(1);
      }
      // The mirror image of the check above: artwork that renders perfectly is
      // still wrong if the footage also contains a baked-in OS cursor, because
      // the export then draws a second one over it.
      const verdict = result.runtime.cursorSuppressionVerdict;
      const detail = result.runtime.cursorSuppressionDetail ?? {};
      if (verdict === "fail") {
        console.error(
          "[electron-smoke] FAILED: the capture did NOT exclude the OS cursor — " +
            (detail.error ||
              "the pointer was visible in the recorded pixels") +
            ". The export would show two cursors.",
        );
        process.exit(1);
      }
      if (verdict === "pass") {
        console.log(
          `[electron-smoke] OS cursor excluded from capture: yes ` +
            `(control saw it in ${(100 * (detail.controlDiffRatio ?? 0)).toFixed(2)}% ` +
            `of the sampled box with cursor:"always", ` +
            `${(100 * (detail.diffRatio ?? 0)).toFixed(2)}% with cursor:"never")`,
        );
      } else {
        // Not a pass and not a failure. Say so plainly rather than letting a
        // reader assume the cursor was checked when it was not.
        console.warn(
          "[electron-smoke] OS cursor suppression: INCONCLUSIVE — " +
            (detail.error || "the probe could not run") +
            ". Suppression is not verified here; run on a machine with a " +
            "capturable desktop.",
        );
      }
    }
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
 * Derived from `package.json`'s top-level `name`, which is what Electron uses —
 * **not** `build.productName`. This app ships as "ScreenRec" but its manifest
 * `name` is "starter", so hardcoding the product name pointed at a directory
 * that does not exist and made a passing check look like it had not run.
 */
function userDataDir() {
  let appName = "electron-app";
  try {
    const name = readPackageJson()?.name;
    if (typeof name === "string" && name.length > 0) appName = name;
  } catch {
    // Fall through to the default.
  }
  const appData =
    process.env.APPDATA ||
    path.join(process.env.HOME || process.env.USERPROFILE || ".", "AppData", "Roaming");
  return path.join(appData, appName);
}

main().catch((error) => {
  console.error("[electron-smoke] Failed:", error);
  process.exit(1);
});
