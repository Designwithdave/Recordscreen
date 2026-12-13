// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  DRIVE_CHUNK_ALIGN,
  LiveDriveUpload,
  parseConfirmedOffset,
  type HttpRequest,
} from "./liveDriveUpload";

/** In-memory stand-in for the Drive resumable upload endpoints. */
function fakeDrive(opts: { failPutsAt?: Set<number>; acceptShort?: boolean } = {}) {
  const received: Buffer[] = [];
  let have = 0;
  let putCount = 0;
  const log: string[] = [];
  let finalized: number | null = null;
  let deleted = false;

  const request: HttpRequest = async (req, body) => {
    if (req.url.includes("generateIds")) {
      return { statusCode: 200, headers: {}, data: JSON.stringify({ ids: ["FILE123"] }) };
    }
    if (req.method === "POST" && req.url.includes("uploadType=resumable")) {
      const meta = JSON.parse(String(body));
      expect(meta.id).toBe("FILE123");
      return { statusCode: 200, headers: { location: "https://upload.example/session/1" }, data: "" };
    }
    if (req.url.endsWith("/permissions")) {
      log.push("permission");
      return { statusCode: 200, headers: {}, data: "{}" };
    }
    if (req.method === "DELETE") {
      deleted = true;
      return { statusCode: 499, headers: {}, data: "" };
    }
    if (req.method === "PUT") {
      putCount += 1;
      const range = req.headers["Content-Range"];
      log.push(range);
      if (opts.failPutsAt?.has(putCount)) {
        throw new Error("socket hang up");
      }
      const buf = (body as Buffer) ?? Buffer.alloc(0);
      const status = /^bytes \*\/(\*|\d+)$/.exec(range);
      if (status) {
        if (status[1] !== "*" && have === Number(status[1])) {
          finalized = have;
          return { statusCode: 200, headers: {}, data: JSON.stringify({ id: "FILE123", name: "rec.webm" }) };
        }
        return { statusCode: 308, headers: have ? { range: `bytes=0-${have - 1}` } : {}, data: "" };
      }
      const m = /^bytes (\d+)-(\d+)\/(\*|\d+)$/.exec(range)!;
      const start = Number(m[1]);
      const end = Number(m[2]) + 1;
      expect(start).toBe(have);
      expect(buf.length).toBe(end - start);
      if (m[3] === "*") expect((end - start) % DRIVE_CHUNK_ALIGN).toBe(0);
      // Optionally only accept half of a chunk (Drive may do this).
      const accept = opts.acceptShort && m[3] === "*" && end - start > DRIVE_CHUNK_ALIGN
        ? DRIVE_CHUNK_ALIGN
        : end - start;
      received.push(buf.subarray(0, accept));
      have += accept;
      if (m[3] !== "*" && have === Number(m[3])) {
        finalized = have;
        return { statusCode: 200, headers: {}, data: JSON.stringify({ id: "FILE123", name: "rec.webm" }) };
      }
      return { statusCode: 308, headers: { range: `bytes=0-${have - 1}` }, data: "" };
    }
    throw new Error("unexpected request " + req.method + " " + req.url);
  };
  return {
    request,
    received: () => Buffer.concat(received),
    finalized: () => finalized,
    deleted: () => deleted,
    log,
  };
}

function recording(size: number): Buffer {
  const b = Buffer.alloc(size);
  for (let i = 0; i < size; i++) b[i] = (i * 31 + 7) & 0xff;
  return b;
}

function makeUpload(drive: ReturnType<typeof fakeDrive>, file: Buffer) {
  return new LiveDriveUpload("rec.webm", {
    request: drive.request,
    getAccessToken: async () => "token",
    getFolderId: async () => "folder",
    readRange: async (s, e) => file.subarray(s, e),
    sleep: async () => undefined,
  });
}

describe("LiveDriveUpload", () => {
  it("uploads while the file grows, then sends the tail and finalises", async () => {
    const file = recording(7 * 1024 * 1024 + 12345);
    const drive = fakeDrive();
    const upload = makeUpload(drive, file);
    const { shareUrl } = await upload.start();
    expect(shareUrl).toBe("https://drive.google.com/file/d/FILE123/view?usp=sharing");

    // Recorder appends ~700 KB chunks.
    for (let size = 700_000; size < file.length; size += 700_000) {
      upload.notifyGrowth(size);
      await new Promise((r) => setTimeout(r, 0));
    }
    // Most of the file is already on Drive before Stop.
    await new Promise((r) => setTimeout(r, 0));
    expect(upload.status.bytesUploaded).toBeGreaterThan(4 * 1024 * 1024);

    const result = await upload.finish(file.length);
    expect(result.fileId).toBe("FILE123");
    expect(drive.finalized()).toBe(file.length);
    expect(drive.received().equals(file)).toBe(true);
    expect(drive.log.at(-1)).toBe("permission");
  });

  it("finalises with an empty PUT when the size is an exact chunk multiple", async () => {
    const file = recording(8 * DRIVE_CHUNK_ALIGN);
    const drive = fakeDrive();
    const upload = makeUpload(drive, file);
    await upload.start();
    upload.notifyGrowth(file.length);
    await new Promise((r) => setTimeout(r, 0));
    await upload.finish(file.length);
    expect(drive.received().equals(file)).toBe(true);
    expect(drive.log).toContain(`bytes */${file.length}`);
  });

  it("recovers from dropped connections and partial acceptance", async () => {
    const file = recording(5 * 1024 * 1024 + 99);
    const drive = fakeDrive({ failPutsAt: new Set([2, 5]), acceptShort: true });
    const upload = makeUpload(drive, file);
    await upload.start();
    upload.notifyGrowth(file.length - 99);
    await new Promise((r) => setTimeout(r, 0));
    await upload.finish(file.length);
    expect(drive.received().equals(file)).toBe(true);
  });

  it("cancelling deletes the unfinished session", async () => {
    const file = recording(3 * 1024 * 1024);
    const drive = fakeDrive();
    const upload = makeUpload(drive, file);
    await upload.start();
    upload.notifyGrowth(file.length);
    await upload.cancel();
    expect(drive.deleted()).toBe(true);
    expect(drive.finalized()).toBeNull();
  });

  it("parses Drive's Range header", () => {
    expect(parseConfirmedOffset({ range: "bytes=0-524287" })).toBe(524288);
    expect(parseConfirmedOffset({})).toBe(0);
  });
});
