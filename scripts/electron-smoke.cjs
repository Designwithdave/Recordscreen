const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const APP_NAME = "ScreenRec.exe";
const SMOKE_TIMEOUT_MS = 35000;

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

  const exePath = path.join(stagingRoot, latestBuild, "win-unpacked", APP_NAME);
  if (!fs.existsSync(exePath)) {
    throw new Error(`Packaged executable not found: ${exePath}`);
  }

  return exePath;
}

async function main() {
  const exePath = process.argv[2] ? path.resolve(process.argv[2]) : findLatestPackagedExe();
  console.log(`[electron-smoke] Launching ${exePath}`);
  const profilePath = fs.mkdtempSync(path.join(os.tmpdir(), "screenrec-electron-smoke-"));

  await new Promise((resolve, reject) => {
    const child = spawn(exePath, [`--user-data-dir=${profilePath}`], {
      cwd: path.dirname(exePath),
      env: {
        ...process.env,
        ELECTRON_SMOKE_RUN: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
      process.stderr.write(chunk);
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
      if (code === 0 && output.includes("[Smoke] Renderer ready")) {
        resolve(undefined);
        return;
      }

      reject(
        new Error(
          `Smoke run did not report renderer readiness (exit code ${code ?? "null"}${signal ? `, signal: ${signal}` : ""}).`,
        ),
      );
    });
  });

  fs.rmSync(profilePath, { recursive: true, force: true });
  console.log("[electron-smoke] Renderer startup smoke passed.");
}

main().catch((error) => {
  console.error("[electron-smoke] Failed:", error);
  process.exit(1);
});
