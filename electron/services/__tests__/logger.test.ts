/**
 * Logger tests
 *
 * Two things matter here and both were learned the hard way:
 *   1. A diagnostic that only exists on the console is not a diagnostic. The
 *      production build stripped `console.*` from the main process, which is
 *      how an exception in the cursor poll loop shipped with no trace at all.
 *      These tests pin the file sink.
 *   2. The log runs for hours during a long recording, so the size cap has to
 *      actually bound the file.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import {
  createLogger,
  parseLogLevel,
  shouldLogToConsole,
  formatLogLine,
  capLogContents,
  resetLoggerCache,
  setLogDirectoryForTesting,
  getLogFilePath,
  MAX_LOG_BYTES,
  LOG_FILE_NAME,
} from "../logger";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "screenrec-log-"));
  // Keep the console quiet and assertable.
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  // Set the env var BEFORE resetting, so the cached threshold is re-resolved
  // from it. resetLoggerCache() clears both the threshold and the resolved
  // path, so the test directory has to be injected afterwards.
  process.env.SCREENREC_LOG_LEVEL = "error";
  resetLoggerCache();
  setLogDirectoryForTesting(dir);
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.SCREENREC_LOG_LEVEL;
  setLogDirectoryForTesting(null);
  resetLoggerCache();
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* best-effort */
  }
});

describe("parseLogLevel", () => {
  it("falls back to debug in development and info in production", () => {
    expect(parseLogLevel(undefined, true)).toBe("debug");
    expect(parseLogLevel(undefined, false)).toBe("info");
  });

  it("honours an explicit level, case-insensitively", () => {
    expect(parseLogLevel("debug", false)).toBe("debug");
    expect(parseLogLevel("  WARN ", false)).toBe("warn");
  });

  it("falls back rather than throwing on a typo", () => {
    // A bad env var must never stop the app from launching.
    expect(parseLogLevel("loud", false)).toBe("info");
    expect(parseLogLevel("", false)).toBe("info");
  });
});

describe("shouldLogToConsole", () => {
  it("orders levels and honours the threshold inclusively", () => {
    expect(shouldLogToConsole("error", "warn")).toBe(true);
    expect(shouldLogToConsole("warn", "warn")).toBe(true);
    expect(shouldLogToConsole("info", "warn")).toBe(false);
    expect(shouldLogToConsole("debug", "debug")).toBe(true);
  });
});

describe("formatLogLine", () => {
  const ts = new Date("2026-01-02T03:04:05.000Z");

  it("formats a bare message", () => {
    expect(formatLogLine(ts, "info", "scope", "hello")).toBe(
      "[2026-01-02T03:04:05.000Z] [INFO] [scope] hello"
    );
  });

  it("appends serializable detail", () => {
    expect(formatLogLine(ts, "info", "s", "m", { a: 1 })).toContain('{"a":1}');
  });

  it("renders an Error's message and stack", () => {
    const err = new Error("boom");
    const out = formatLogLine(ts, "error", "s", "failed", err);
    expect(out).toContain("boom");
    expect(out).toContain("at ");
  });

  it("survives a circular detail instead of throwing", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    // Logging must never be the thing that crashes the caller.
    expect(() => formatLogLine(ts, "error", "s", "m", circular)).not.toThrow();
    expect(formatLogLine(ts, "error", "s", "m", circular)).toContain("unserializable");
  });
});

describe("capLogContents", () => {
  it("returns the input untouched when under the cap", () => {
    expect(capLogContents("a\nb\nc\n", 1024)).toBe("a\nb\nc\n");
  });

  it("keeps the tail, not the head", () => {
    const lines = Array.from({ length: 200 }, (_, i) => `line-${i}`).join("\n");
    const capped = capLogContents(lines, 200);
    // The most recent line is what matters when diagnosing a failure.
    expect(capped).toContain("line-199");
    expect(capped).not.toContain("line-0\n");
  });

  it("marks that truncation happened", () => {
    const lines = Array.from({ length: 500 }, (_, i) => `line-${i}`).join("\n");
    expect(capLogContents(lines, 300)).toContain("log truncated");
  });

  it("does not begin with a partial line", () => {
    const lines = Array.from({ length: 500 }, (_, i) => `entry-${i}`).join("\n");
    const capped = capLogContents(lines, 250);
    const firstDataLine = capped.split("\n").find((l) => l.startsWith("entry-"));
    expect(firstDataLine).toMatch(/^entry-\d+$/);
  });
});

describe("file sink", () => {
  it("writes every level to the file regardless of console threshold", () => {
    // The core regression guard: these lines used to be compiled away entirely.
    const log = createLogger("test");
    log.debug("d");
    log.info("i");
    log.warn("w");
    log.error("e");

    const contents = fs.readFileSync(path.join(dir, LOG_FILE_NAME), "utf8");
    expect(contents).toContain("[DEBUG] [test] d");
    expect(contents).toContain("[INFO] [test] i");
    expect(contents).toContain("[WARN] [test] w");
    expect(contents).toContain("[ERROR] [test] e");
  });

  it("mirrors only levels at or above the console threshold", () => {
    // Threshold is "error" for this suite.
    const log = createLogger("test");
    log.debug("quiet");
    log.info("quiet");
    log.warn("also quiet — warn(30) < error(40)");
    log.error("loud");

    expect(console.log).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("loud"));
  });

  it("mirrors warn as well when the threshold allows it", () => {
    process.env.SCREENREC_LOG_LEVEL = "warn";
    resetLoggerCache();
    setLogDirectoryForTesting(dir);

    const log = createLogger("test");
    log.info("quiet");
    log.warn("loud");
    log.error("louder");

    expect(console.log).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it("reports the active log path", () => {
    expect(getLogFilePath()).toBe(path.join(dir, LOG_FILE_NAME));
  });

  it("bounds the file size under sustained logging", () => {
    const log = createLogger("flood");
    // ~2.8MB of lines against a 2MB cap, so rotation runs at least once —
    // the shape of a multi-hour session. Deliberately not tens of thousands of
    // lines: that would test the filesystem, not the cap.
    for (let i = 0; i < 6000; i++) {
      log.info(`line ${i}`, "x".repeat(400));
    }
    const size = fs.statSync(path.join(dir, LOG_FILE_NAME)).size;
    expect(size).toBeLessThanOrEqual(MAX_LOG_BYTES);
    expect(size).toBeGreaterThan(0);
  });

  it("keeps the newest lines after rotation", () => {
    const log = createLogger("rotate");
    for (let i = 0; i < 6000; i++) {
      log.info(`entry-${i}`, "y".repeat(400));
    }
    const contents = fs.readFileSync(path.join(dir, LOG_FILE_NAME), "utf8");
    expect(contents).toContain("entry-5999");
    expect(contents).toContain("log truncated");
  });

  it("does not throw when the log directory is unwritable", () => {
    // Locked-down Windows profiles routinely make userData read-only. Losing
    // file diagnostics is acceptable; crashing the app is not.
    setLogDirectoryForTesting(path.join(dir, "does", "not", "exist"));
    const log = createLogger("unwritable");
    expect(() => log.error("still fine")).not.toThrow();
  });
});
