const fs = require("fs");
const path = require("path");

// When this script runs under an Electron-based node (e.g. a bundled
// toolchain such as Tempo's `node.cmd` → Tempo.exe), Electron patches the fs
// module to transparently intercept .asar paths. electron-builder must CREATE
// app.asar via fs.createWriteStream — Electron's interceptor then tries to
// read the not-yet-existing archive and throws "Invalid package". Disabling
// asar interception makes fs treat .asar paths as ordinary files, which is
// exactly what the packager needs. No-op under real Node.js.
process.noAsar = true;

const ROOT = path.resolve(__dirname, "..");
const PACKAGE_JSON_PATH = path.join(ROOT, "package.json");
const packageJson = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, "utf8"));
const finalOutputDir = path.resolve(
  ROOT,
  packageJson.build?.directories?.output || "release",
);

function formatTimestamp(value) {
  return value.toISOString().replace(/[:.]/g, "-");
}

function getPromotedArtifacts(stagingDir) {
  return fs
    .readdirSync(stagingDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
}

function copyArtifactWithFallback(source, destination) {
  try {
    if (fs.existsSync(destination)) {
      fs.rmSync(destination, { force: true });
    }
    fs.copyFileSync(source, destination);
    return destination;
  } catch (error) {
    const parsed = path.parse(destination);
    const fallbackDestination = path.join(
      parsed.dir,
      `${parsed.name}-${formatTimestamp(new Date())}${parsed.ext}`,
    );
    fs.copyFileSync(source, fallbackDestination);
    console.warn(
      `[electron-package] Failed to overwrite ${destination}. Promoted to ${fallbackDestination} instead.`,
      error,
    );
    return fallbackDestination;
  }
}

function promoteArtifacts(stagingDir) {
  fs.mkdirSync(finalOutputDir, { recursive: true });

  for (const artifactName of getPromotedArtifacts(stagingDir)) {
    const source = path.join(stagingDir, artifactName);
    const destination = path.join(finalOutputDir, artifactName);
    copyArtifactWithFallback(source, destination);
  }
}

/**
 * Translate CLI-style platform flags (e.g. `--win`) into the programmatic
 * target shape expected by electron-builder's `build()` API. Unknown flags
 * are ignored so the script stays forward-compatible.
 */
function parseTargets(args) {
  const targets = {};
  for (const arg of args) {
    switch (arg) {
      case "--win":
      case "-w":
      case "--windows":
        targets.win = [];
        break;
      case "--mac":
      case "-m":
      case "--macos":
      case "-o":
        targets.mac = [];
        break;
      case "--linux":
      case "-l":
        targets.linux = [];
        break;
      case "--x64":
        targets.x64 = true;
        break;
      case "--ia32":
        targets.ia32 = true;
        break;
      case "--arm64":
        targets.arm64 = true;
        break;
      default:
        break;
    }
  }
  return targets;
}

async function applyExeIcon(stagingDir) {
  const iconPath = path.join(ROOT, "build", "icon.ico");
  if (!fs.existsSync(iconPath)) {
    console.log("[electron-package] No icon found at build/icon.ico, skipping icon patch");
    return;
  }

  const unpackedDir = path.join(stagingDir, "win-unpacked");
  if (!fs.existsSync(unpackedDir)) {
    console.log("[electron-package] No win-unpacked dir, skipping icon patch");
    return;
  }

  const exePath = path.join(unpackedDir, "ScreenRec.exe");
  if (!fs.existsSync(exePath)) {
    console.log("[electron-package] ScreenRec.exe not found, skipping icon patch");
    return;
  }

  try {
    const { rcedit } = require("rcedit");
    await rcedit(exePath, {
      icon: iconPath,
      "version-string": {
        ProductName: "ScreenRec",
        FileDescription: "ScreenRec - Desktop Screen Recorder",
        InternalName: "ScreenRec",
        OriginalFilename: "ScreenRec.exe",
        CompanyName: "Designwithdave",
      },
      "file-version": "1.0.4.0",
      "product-version": "1.0.4.0",
    });
    console.log("[electron-package] Applied brand icon and version info to ScreenRec.exe");
  } catch (err) {
    console.warn("[electron-package] rcedit failed:", err.message);
  }
}

/**
 * Ship the native input module outside the asar, alongside ffmpeg.
 *
 * `scripts/electron-build.cjs` stages it at `dist-electron/vendor/node_modules/`
 * because no `node_modules` directory survives electron-builder's `files` filter
 * (app-builder-lib injects a `!` + `**` + `/node_modules` negation at any depth).
 * It cannot live inside the archive either — Electron cannot dlopen a `.node` out
 * of an asar — so it is copied to `resources/vendor/`, which `globalInput.ts`
 * resolves from `process.resourcesPath`.
 *
 * Best-effort, matching the build script: a missing vendor directory just means
 * the app ships on the Electron input fallback.
 */
function copyVendoredNativeModules(resourcesDir) {
  const vendorSrc = path.join(ROOT, "dist-electron", "vendor");
  if (!fs.existsSync(vendorSrc)) {
    console.log(
      "[electron-package] No dist-electron/vendor directory — native input will use the Electron fallback.",
    );
    return;
  }

  const vendorDest = path.join(resourcesDir, "vendor");
  fs.rmSync(vendorDest, { recursive: true, force: true });
  fs.cpSync(vendorSrc, vendorDest, { recursive: true });

  const binaries = [];
  const collect = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) collect(full);
      else if (entry.name.endsWith(".node")) binaries.push(full);
    }
  };
  collect(vendorDest);

  console.log(
    `[electron-package] Vendored native module → resources/vendor/ (${binaries.length} binary/.node file(s))`,
  );
  if (binaries.length === 0) {
    console.warn(
      "[electron-package] ⚠ resources/vendor contains no .node binary — uIOhook will fail to load.",
    );
  }
}

function copyFFprobe(resourcesDir) {
  const source = require("@ffprobe-installer/ffprobe").path;
  if (!source || !fs.existsSync(source)) {
    throw new Error("[electron-package] FFprobe binary is missing; export duration validation cannot ship.");
  }
  const destinationDir = path.join(resourcesDir, "vendor", "ffprobe");
  fs.mkdirSync(destinationDir, { recursive: true });
  const destination = path.join(destinationDir, path.basename(source));
  fs.copyFileSync(source, destination);
  console.log(`[electron-package] Copied ffprobe to resources/vendor/ffprobe/${path.basename(source)}`);
}

async function runBuilder(args) {
  const stagingRoot = path.join(ROOT, "release-staging");
  const stagingDir = path.join(stagingRoot, formatTimestamp(new Date()));
  fs.mkdirSync(stagingDir, { recursive: true });

  console.log(`[electron-package] Staging output: ${stagingDir}`);

  // Use electron-builder's programmatic API instead of spawning the yargs CLI.
  // The CLI's strict-mode positional parsing misbehaves when `node` on PATH is
  // an Electron binary (e.g. a bundled toolchain) — it reports the cli.js path
  // itself as an "Unknown argument". Calling build() in-process sidesteps
  // yargs/argv entirely and works regardless of which node resolves.
  const { build } = require("electron-builder");
  const baseConfig = packageJson.build || {};
  // `publish` is a top-level build option (a policy like "never"/"onTag"),
  // NOT a config field — the config schema expects provider objects there. We
  // strip it from the config and pass "never" at the top level so a local
  // build never tries to upload artifacts.
  const { publish: _omitPublish, extraResources: _omitExtraResources, ...configWithoutPublish } = baseConfig;
  const config = {
    ...configWithoutPublish,
    // Reuse the already installed Electron distribution. This keeps the
    // packaged runtime in lockstep with build.electronVersion and avoids a
    // second large GitHub download when packaging locally.
    electronDist: path.dirname(require("electron")),
    // The runtime modules must be part of the NSIS installer, not just copied
    // into win-unpacked after electron-builder has already produced it. Keep
    // this separate from package.json's other extraResources: this script
    // stages ffmpeg and the icon manually to avoid the Electron fs.asar
    // interceptor issue, while electron-builder needs to see the cursorless
    // capture runtime before it packages the installer.
    extraResources: [
      {
        from: "dist-electron/vendor",
        to: "vendor",
      },
    ],
    directories: {
      ...(baseConfig.directories || {}),
      output: stagingDir,
    },
  };

  await build({
    ...parseTargets(args),
    publish: "never",
    config,
  });

  // Manually copy extraResources (ffmpeg) since the in-process build() call
  // with process.noAsar=true causes EBUSY on the resources/ directory during
  // electron-builder's internal copy step.
  const unpackedDir = path.join(stagingDir, "win-unpacked");
  const resourcesDir = path.join(unpackedDir, "resources");
  const ffmpegDestDir = path.join(resourcesDir, "ffmpeg");
  if (fs.existsSync(unpackedDir)) {
    fs.mkdirSync(ffmpegDestDir, { recursive: true });
    const ffmpegSrc = path.join(ROOT, "node_modules", "ffmpeg-static", "ffmpeg.exe");
    if (fs.existsSync(ffmpegSrc)) {
      fs.copyFileSync(ffmpegSrc, path.join(ffmpegDestDir, "ffmpeg.exe"));
      console.log("[electron-package] Manually copied ffmpeg.exe to resources/ffmpeg/");
    }
    copyVendoredNativeModules(resourcesDir);
    copyFFprobe(resourcesDir);
  }

  await applyExeIcon(stagingDir);

  promoteArtifacts(stagingDir);

  console.log(`[electron-package] Promoted distributable artifacts to ${finalOutputDir}`);
  console.log(`[electron-package] Unpacked app remains in ${stagingDir}`);
}

runBuilder(process.argv.slice(2)).catch((error) => {
  console.error("[electron-package] Packaging failed:", error);
  process.exit(1);
});
