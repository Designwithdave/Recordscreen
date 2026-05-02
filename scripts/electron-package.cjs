const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const PACKAGE_JSON_PATH = path.join(ROOT, "package.json");
const packageJson = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, "utf8"));
const finalOutputDir = path.resolve(
  ROOT,
  packageJson.build?.directories?.output || "release",
);

function getBuilderCommand() {
  if (process.platform === "win32") {
    return path.join(ROOT, "node_modules", ".bin", "electron-builder.cmd");
  }

  return path.join(ROOT, "node_modules", ".bin", "electron-builder");
}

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

function quoteForCmd(arg) {
  if (!/[\s"]/u.test(arg)) {
    return arg;
  }

  return `"${arg.replace(/"/g, '""')}"`;
}

function spawnBuilderProcess(command, args) {
  if (process.platform !== "win32") {
    return spawn(command, args, {
      cwd: ROOT,
      stdio: "inherit",
    });
  }

  const commandLine = [command, ...args].map(quoteForCmd).join(" ");

  return spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", commandLine], {
    cwd: ROOT,
    stdio: "inherit",
  });
}

async function runBuilder(args) {
  const stagingRoot = path.join(ROOT, "release-staging");
  const stagingDir = path.join(stagingRoot, formatTimestamp(new Date()));
  const builderCommand = getBuilderCommand();
  const builderArgs = [
    ...args,
    `--config.directories.output=${stagingDir}`,
  ];

  fs.mkdirSync(stagingDir, { recursive: true });

  console.log(`[electron-package] Staging output: ${stagingDir}`);

  const exitCode = await new Promise((resolve, reject) => {
    const child = spawnBuilderProcess(builderCommand, builderArgs);

    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });

  if (exitCode !== 0) {
    throw new Error(`electron-builder exited with code ${exitCode}`);
  }

  promoteArtifacts(stagingDir);

  console.log(`[electron-package] Promoted distributable artifacts to ${finalOutputDir}`);
  console.log(`[electron-package] Unpacked app remains in ${stagingDir}`);
}

runBuilder(process.argv.slice(2)).catch((error) => {
  console.error("[electron-package] Packaging failed:", error);
  process.exit(1);
});
