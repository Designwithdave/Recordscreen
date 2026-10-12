/**
 * Streaming writer for `cursor.json`.
 *
 * ── Why not JSON.stringify ──────────────────────────────────────────────────
 * The dataset is one array of samples at the capture sample rate — 216,000 of
 * them for a one-hour recording, 648,000 for three. Serialized in one piece that
 * is a single JavaScript string of:
 *
 *     1 hour   24.9 MB pretty-printed / 14.6 MB compact   ~240ms  (measured)
 *     3 hours  74.8 MB pretty-printed / 43.9 MB compact   ~744ms  (measured)
 *
 * which is paid twice over. The string is built in full while the sample objects
 * are still live, so peak memory at stop is roughly the dataset *plus* a string
 * the same size — about 50 MB for one hour, 150 MB for three, on the main
 * process, at the exact moment the video is also being finalized. And it grows
 * linearly, so it is the ceiling that eventually stops long recordings rather
 * than degrading them.
 *
 * ── What this does instead ──────────────────────────────────────────────────
 * Emits the same JSON through a file descriptor in bounded chunks, so the largest
 * string ever materialized is one chunk. Nothing about the format changes: the
 * output parses to a value identical to `JSON.stringify(dataset)`, minus the
 * pretty-printing.
 *
 * The indentation is dropped deliberately. `JSON.stringify(x, null, 2)` adds
 * roughly 70% to a file of dense numeric objects, and this one is parsed by
 * `JSON.parse` on load — nobody reads 216,000 samples by hand. If a human ever
 * needs to inspect a dataset, `jq` or a pretty-printer is the right tool and does
 * not require every consumer to pay 10MB for the privilege.
 *
 * Written with `fs.writeSync` rather than a stream to keep it synchronous, which
 * matches the surrounding code: the caller is finalizing a recording inside an
 * `ipcMain.handle`, and swapping a synchronous write for an async one would
 * change when the dataset is guaranteed to be on disk. Chunking keeps the number
 * of syscalls small (~100 for a three-hour recording), so the per-call overhead
 * that made streaming unappealing does not apply.
 */

import * as fs from "node:fs";

import type { CursorDataset, CursorSample } from "../../shared/types";

/**
 * Approximate bytes buffered before a write is issued.
 *
 * Large enough that syscall overhead is irrelevant, small enough that the
 * transient string stays far below the multi-megabyte allocations this replaces.
 */
const CHUNK_TARGET_BYTES = 256 * 1024;

/**
 * Write a JSON array of samples directly to `fd`, in bounded chunks.
 *
 * The separator logic deliberately tracks "have I written an element yet" across
 * the whole array rather than per chunk: a chunk boundary can land between an
 * element and its leading comma, and re-deriving that per chunk is how this
 * usually produces either a leading comma or a missing one.
 */
function writeSampleArray(fd: number, samples: readonly CursorSample[]): void {
  if (samples.length === 0) {
    fs.writeSync(fd, "[]");
    return;
  }

  let chunk = "[";
  let writtenAny = false;

  for (const sample of samples) {
    const piece = (writtenAny ? "," : "") + JSON.stringify(sample);
    writtenAny = true;

    if (chunk.length > 1 && chunk.length + piece.length > CHUNK_TARGET_BYTES) {
      fs.writeSync(fd, chunk);
      chunk = "";
    }
    chunk += piece;
  }

  fs.writeSync(fd, chunk + "]");
}

/** Append `"key":value` when the value is present. */
function writeOptionalField(fd: number, key: string, value: unknown): void {
  if (value === undefined) return;
  fs.writeSync(fd, `,${JSON.stringify(key)}:${JSON.stringify(value)}`);
}

/**
 * Write `dataset` to `filePath` as JSON, without materializing it as a string.
 *
 * Key order matches the object literal this replaced, so a diff of an existing
 * `cursor.json` stays readable. Consumers should not depend on key order —
 * `JSON.parse` does not preserve it meaningfully — but matching it costs nothing.
 *
 * Throws whatever `fs` throws (unwritable path, disk full). Callers are already
 * inside a failure path at recording stop, and swallowing this would leave a
 * truncated dataset that looks valid.
 */
export function writeCursorDataset(filePath: string, dataset: CursorDataset): void {
  const fd = fs.openSync(filePath, "w");
  try {
    fs.writeSync(fd, "{");
    fs.writeSync(fd, `"version":${JSON.stringify(dataset.version)}`);
    fs.writeSync(fd, `,"sessionId":${JSON.stringify(dataset.sessionId)}`);
    fs.writeSync(fd, `,"duration":${JSON.stringify(dataset.duration)}`);
    fs.writeSync(fd, `,"sampleRate":${JSON.stringify(dataset.sampleRate)}`);
    fs.writeSync(fd, `,"dpi":${JSON.stringify(dataset.dpi)}`);
    fs.writeSync(fd, `,"region":${JSON.stringify(dataset.region)}`);

    fs.writeSync(fd, `,"samples":`);
    writeSampleArray(fd, dataset.samples);

    fs.writeSync(fd, `,"clicks":`);
    writeSampleArray(fd, dataset.clicks);

    fs.writeSync(fd, `,"scrolls":`);
    writeSampleArray(fd, dataset.scrolls);

    fs.writeSync(fd, `,"source":${JSON.stringify(dataset.source)}`);

    // Always written, never optional. Readers treat an absent `cursorBurnedIn`
    // as `true`, so omitting it here would be correct-but-pointless; writing it
    // explicitly makes every new recording self-describing.
    fs.writeSync(
      fd,
      `,"cursorBurnedIn":${JSON.stringify(dataset.cursorBurnedIn !== false)}`
    );

    // Optional, so omitted entirely rather than written as null — a consumer
    // checking `"cursorSettings" in dataset` still sees the key's absence.
    writeOptionalField(fd, "cursorSettings", dataset.cursorSettings);
    writeOptionalField(fd, "cursorImages", dataset.cursorImages);

    fs.writeSync(fd, "}");
  } finally {
    fs.closeSync(fd);
  }
}