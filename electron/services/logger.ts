/**
 * Logger — Electron main process
 *
 * Why this exists: `scripts/electron-build.cjs` used to pass esbuild
 * `drop: ['console']`, which stripped every `console.*` call from the shipped
 * main process. That silently removed the only diagnostics for the failure mode
 * that motivated this module — an exception thrown inside a `setInterval`
 * callback in the cursor telemetry poller. The throw vanished, the cursor froze,
 * and nothing in the build said why.
 *
 * Design:
 *   - **Levels** let a call site declare intent. `debug` is for per-tick or
 *     high-frequency detail; `warn`/`error` are for things a user can act on.
 *   - **Everything goes to a file**, regardless of level, so a bug report from a
 *     packaged build is actionable. The console stays quiet unless asked.
 *   - **The file is size-capped.** This process runs for hours during a long
 *     recording, and an unbounded log on a user's disk is not acceptable.
 *
 * The pure parts (level parsing, formatting, the size-cap policy) are exported
 * so they can be tested without Electron.
 */

import * as fs from "fs";
import * as path from "path";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/** Log file is truncated once it grows past this. */
export const MAX_LOG_BYTES = 2 * 1024 * 1024;

/** Filename under `app.getPath("userData")`. */
export const LOG_FILE_NAME = "screenrec.log";

/**
 * Parse `SCREENREC_LOG_LEVEL` into a console threshold.
 *
 * Defaults to `info`, or `debug` in development. Invalid values fall back to
 * the default rather than throwing — a typo in an env var must never stop the
 * app from starting.
 */
export function parseLogLevel(
  raw: string | undefined,
  isDev: boolean
): LogLevel {
  const fallback: LogLevel = isDev ? "debug" : "info";
  if (!raw) return fallback;
  const normalized = raw.trim().toLowerCase();
  return normalized in LEVEL_ORDER ? (normalized as LogLevel) : fallback;
}

export function shouldLogToConsole(level: LogLevel, threshold: LogLevel): boolean {
  return LEVEL_ORDER[level] >= LEVEL_ORDER[threshold];
}

/** Format one line. Kept separate so the shape is testable. */
export function formatLogLine(
  timestamp: Date,
  level: LogLevel,
  scope: string,
  message: string,
  detail?: unknown
): string {
  const head = `[${timestamp.toISOString()}] [${level.toUpperCase()}] [${scope}] ${message}`;
  if (detail === undefined) return head;
  // Detail can be an Error, a circular object, or undefined — never let logging
  // be the thing that crashes the caller.
  try {
    const rendered =
      detail instanceof Error
        ? `${detail.message}\n${detail.stack ?? ""}`
        : JSON.stringify(detail);
    return rendered === undefined ? head : `${head} ${rendered}`;
  } catch {
    return `${head} [unserializable detail]`;
  }
}

/**
 * Truncate `contents` to at most `maxBytes`, keeping the TAIL.
 *
 * The tail is what matters: when a log hits its cap the interesting lines are
 * the most recent ones, immediately before the failure.
 */
export function capLogContents(contents: string, maxBytes: number): string {
  const buffer = Buffer.from(contents, "utf8");
  if (buffer.byteLength <= maxBytes) return contents;
  // Start mid-buffer and advance to the next line boundary so the first
  // retained line is not a fragment.
  let start = buffer.byteLength - maxBytes;
  while (start < buffer.byteLength && buffer[start] !== 0x0a) start++;
  if (start >= buffer.byteLength) start = buffer.byteLength - maxBytes;
  const tail = buffer.subarray(Math.min(start + 1, buffer.byteLength));
  return `${HEADER}${tail.toString("utf8")}`;
}

const HEADER = "... [log truncated — earlier lines dropped] ...\n";

// ---------------------------------------------------------------------------
// File sink
// ---------------------------------------------------------------------------

let cachedDir: string | null = null;
let cachedPath: string | null = null;
let cachedLevel: LogLevel | null = null;

/**
 * Cached size of the log file, in bytes.
 *
 * Tracked in memory rather than `statSync`'d per line: this process logs for
 * hours during a long recording, and a syscall on every write (plus a full
 * read-modify-write on every rotation) made sustained logging quadratic enough
 * to stall the main process. `null` means "not measured yet".
 */
let cachedSize: number | null = null;

function resolveLogPath(): string | null {
  if (cachedPath) return cachedPath;
  try {
    // Required lazily so this module stays importable (and testable) without
    // Electron present.
    const { app } = require("electron") as typeof import("electron");
    if (!app?.getPath) return null;
    cachedDir = app.getPath("userData");
    cachedPath = path.join(cachedDir, LOG_FILE_NAME);
    return cachedPath;
  } catch {
    return null;
  }
}

/**
 * Point the logger at an explicit directory. Used by tests.
 * Pass `null` to fall back to `app.getPath("userData")`.
 */
export function setLogDirectoryForTesting(dir: string | null): void {
  cachedDir = dir;
  cachedPath = dir ? path.join(dir, LOG_FILE_NAME) : null;
  cachedSize = null;
}

/** Reset cached path/level/size so the next write re-resolves them. */
export function resetLoggerCache(): void {
  cachedDir = null;
  cachedPath = null;
  cachedLevel = null;
  cachedSize = null;
}

/** Current console threshold, resolved once per process. */
function consoleThreshold(): LogLevel {
  if (cachedLevel) return cachedLevel;
  const isDev = process.env.NODE_ENV === "development" || !!process.env.ELECTRON_DEV;
  cachedLevel = parseLogLevel(process.env.SCREENREC_LOG_LEVEL, isDev);
  return cachedLevel;
}

function writeToFile(line: string): void {
  const filePath = resolveLogPath();
  if (!filePath || !cachedDir) return;
  try {
    if (cachedSize === null) {
      try {
        cachedSize = fs.statSync(filePath).size;
      } catch {
        cachedSize = 0;
      }
    }

    const lineBytes = Buffer.byteLength(line);

    // Rotate before exceeding the cap, so the file never grows past it on disk.
    if (cachedSize + lineBytes > MAX_LOG_BYTES) {
      const current = fs.readFileSync(filePath, "utf8");
      const retained = capLogContents(current, MAX_LOG_BYTES / 2);
      fs.writeFileSync(filePath, retained, "utf8");
      cachedSize = Buffer.byteLength(retained);
    }

    fs.appendFileSync(filePath, line, "utf8");
    cachedSize += lineBytes;
  } catch {
    // Logging must never throw into the caller. A read-only userData directory
    // (common on locked-down Windows installs) simply means file diagnostics
    // are unavailable; the console mirror still works.
    // Invalidate the cache so a later write re-measures rather than trusting a
    // size that may now be wrong.
    cachedSize = null;
  }
}

export interface Logger {
  debug(message: string, detail?: unknown): void;
  info(message: string, detail?: unknown): void;
  warn(message: string, detail?: unknown): void;
  error(message: string, detail?: unknown): void;
}

/**
 * Create a scoped logger.
 *
 * Every method is safe to call from any context, including inside a `catch` in
 * a hot loop.
 */
export function createLogger(scope: string): Logger {
  const emit = (level: LogLevel, message: string, detail?: unknown): void => {
    const line = formatLogLine(new Date(), level, scope, message, detail);

    // File first: it is the durable diagnostic and independent of console level.
    writeToFile(line);

    if (shouldLogToConsole(level, consoleThreshold())) {
      const sink =
        level === "error"
          ? console.error
          : level === "warn"
            ? console.warn
            : console.log;
      sink.call(console, line);
    }
  };

  return {
    debug: (message, detail) => emit("debug", message, detail),
    info: (message, detail) => emit("info", message, detail),
    warn: (message, detail) => emit("warn", message, detail),
    error: (message, detail) => emit("error", message, detail),
  };
}

/** Absolute path of the active log file, or null when unavailable. */
export function getLogFilePath(): string | null {
  return resolveLogPath();
}
