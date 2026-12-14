/**
 * Live Google Drive upload — uploads a recording WHILE it is being written.
 *
 * MediaRecorder chunks are appended to a file on disk (recorder:appendBlobChunk).
 * This class watches that file grow and streams the new bytes into a Drive
 * resumable upload session whose total size is unknown until recording stops
 * (Content-Range: bytes a-b/*). When recording stops only the last few MB are
 * left to send, so the link works seconds after Stop.
 *
 * The Drive file id is reserved up front with files.generateIds, so the share
 * link is known before recording even starts and can be copied the moment the
 * user hits Stop.
 *
 * Protocol notes (Drive v3 resumable uploads):
 *   - every non-final chunk must be a multiple of 256 KiB
 *   - a non-final PUT answers 308 with "Range: bytes=0-N" (what Drive has)
 *   - the final PUT names the total size and answers 200/201 with the file
 *   - the session URI itself authorises the PUTs, so long recordings are not
 *     affected by the access token expiring
 *   - an unfinished session is discarded by Drive; cancelling sends DELETE
 */

export const DRIVE_CHUNK_ALIGN = 256 * 1024;
/** Upload once this much new data is waiting (keeps the tail small at Stop). */
export const LIVE_UPLOAD_CHUNK_BYTES = 8 * DRIVE_CHUNK_ALIGN; // 2 MiB
const MAX_CHUNK_BYTES = 32 * DRIVE_CHUNK_ALIGN; // 8 MiB per PUT when catching up
const MAX_RETRIES = 5;

export interface HttpResponse {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  data: string;
}

export type HttpRequest = (
  options: {
    url: string;
    method: "GET" | "POST" | "PUT" | "DELETE";
    headers: Record<string, string>;
  },
  body?: Buffer | string
) => Promise<HttpResponse>;

export interface LiveDriveUploadDeps {
  request: HttpRequest;
  getAccessToken: () => Promise<string | null>;
  getFolderId: (accessToken: string) => Promise<string>;
  /** Reads [start, end) of the growing recording file. */
  readRange: (start: number, end: number) => Promise<Buffer>;
  sleep?: (ms: number) => Promise<void>;
}

export interface LiveUploadStatus {
  state: "starting" | "uploading" | "finishing" | "done" | "error" | "cancelled";
  fileId: string | null;
  shareUrl: string | null;
  /** Bytes Drive has confirmed. */
  bytesUploaded: number;
  /** Bytes written to disk so far. */
  bytesRecorded: number;
  error?: string;
}

export interface LiveUploadResult {
  fileId: string;
  fileName: string;
  shareUrl: string;
  webViewLink: string;
  sizeBytes: number;
}

export function driveShareUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${fileId}/view?usp=sharing`;
}

/** Parses Drive's 308 "Range: bytes=0-N" header into the next offset (N+1). */
export function parseConfirmedOffset(
  headers: Record<string, string | string[] | undefined>
): number {
  const raw = headers["range"] ?? headers["Range"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return 0;
  const match = /bytes=0-(\d+)/.exec(value);
  return match ? Number(match[1]) + 1 : 0;
}

export class LiveDriveUpload {
  private sessionUrl: string | null = null;
  private fileId: string | null = null;
  private fileName: string;
  private confirmed = 0;
  private recorded = 0;
  private finalSize: number | null = null;
  private pump: Promise<void> = Promise.resolve();
  private pumping = false;
  private failure: Error | null = null;
  private cancelled = false;
  private state: LiveUploadStatus["state"] = "starting";
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    fileName: string,
    private readonly deps: LiveDriveUploadDeps,
    private readonly onStatus?: (status: LiveUploadStatus) => void
  ) {
    this.fileName = fileName;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  get status(): LiveUploadStatus {
    return {
      state: this.state,
      fileId: this.fileId,
      shareUrl: this.fileId ? driveShareUrl(this.fileId) : null,
      bytesUploaded: this.confirmed,
      bytesRecorded: this.recorded,
      error: this.failure?.message,
    };
  }

  /** Reserves the file id and opens the resumable session. */
  async start(): Promise<{ fileId: string; shareUrl: string }> {
    const token = await this.deps.getAccessToken();
    if (!token) throw new Error("Google Drive is not connected");
    const folderId = await this.deps.getFolderId(token);

    const ids = await this.deps.request({
      url: "https://www.googleapis.com/drive/v3/files/generateIds?count=1&space=drive&type=files",
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (ids.statusCode !== 200) {
      throw new Error(`Couldn't reserve a Drive file (HTTP ${ids.statusCode})`);
    }
    const fileId = (JSON.parse(ids.data) as { ids?: string[] }).ids?.[0];
    if (!fileId) throw new Error("Drive returned no file id");

    const init = await this.deps.request(
      {
        url: "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,webViewLink,size",
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": "video/webm",
        },
      },
      JSON.stringify({
        id: fileId,
        name: this.fileName,
        mimeType: "video/webm",
        parents: [folderId],
      })
    );
    const location = init.headers["location"];
    const sessionUrl = Array.isArray(location) ? location[0] : location;
    if (init.statusCode !== 200 || !sessionUrl) {
      throw new Error(`Couldn't start the Drive upload (HTTP ${init.statusCode})`);
    }

    this.fileId = fileId;
    this.sessionUrl = sessionUrl;
    this.state = "uploading";
    this.emit();
    this.kick();
    return { fileId, shareUrl: driveShareUrl(fileId) };
  }

  /** Called whenever the recording file has grown to `size` bytes. */
  notifyGrowth(size: number): void {
    if (size <= this.recorded) return;
    this.recorded = size;
    this.emit();
    this.kick();
  }

  /**
   * Recording stopped and the file is complete. Sends the tail, finalises the
   * file, makes it viewable by anyone with the link.
   */
  async finish(totalSize: number): Promise<LiveUploadResult> {
    this.recorded = Math.max(this.recorded, totalSize);
    this.finalSize = totalSize;
    this.state = "finishing";
    this.emit();
    this.kick();
    // Wait until the pump has nothing left to do.
    while (this.pumping) await this.pump;
    if (this.failure) throw this.failure;
    if (this.cancelled) throw new Error("Upload cancelled");

    const result = this.completedFile;
    if (!result) throw new Error("Drive didn't confirm the finished file");

    const token = await this.deps.getAccessToken();
    if (token) {
      await this.deps
        .request(
          {
            url: `https://www.googleapis.com/drive/v3/files/${result.id}/permissions`,
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
          },
          JSON.stringify({ role: "reader", type: "anyone" })
        )
        .catch(() => undefined);
    }

    this.state = "done";
    this.emit();
    return {
      fileId: result.id,
      fileName: result.name ?? this.fileName,
      shareUrl: driveShareUrl(result.id),
      webViewLink: result.webViewLink ?? driveShareUrl(result.id),
      sizeBytes: totalSize,
    };
  }

  /** Stops uploading and tells Drive to drop the partial upload. */
  async cancel(): Promise<void> {
    this.cancelled = true;
    this.state = "cancelled";
    this.emit();
    while (this.pumping) await this.pump;
    if (this.sessionUrl && !this.completedFile) {
      await this.deps
        .request({ url: this.sessionUrl, method: "DELETE", headers: { "Content-Length": "0" } })
        .catch(() => undefined);
    }
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private completedFile: { id: string; name?: string; webViewLink?: string } | null = null;

  private kick(): void {
    if (this.pumping || !this.sessionUrl) return;
    this.pumping = true;
    this.pump = this.run().finally(() => {
      this.pumping = false;
    });
  }

  private async run(): Promise<void> {
    try {
      for (;;) {
        if (this.cancelled || this.failure || this.completedFile) return;
        const step = this.nextStep();
        if (!step) return;
        await this.sendWithRetry(step.start, step.end, step.final);
      }
    } catch (error) {
      this.failure = error instanceof Error ? error : new Error(String(error));
      this.state = "error";
      this.emit();
    }
  }

  /** Works out the next PUT, or null if we should wait for more data. */
  private nextStep(): { start: number; end: number; final: boolean } | null {
    const start = this.confirmed;
    if (this.finalSize !== null) {
      const end = Math.min(this.finalSize, start + MAX_CHUNK_BYTES);
      const final = end === this.finalSize;
      if (!final) {
        // Non-final chunks must stay 256 KiB aligned.
        const aligned = start + Math.floor((end - start) / DRIVE_CHUNK_ALIGN) * DRIVE_CHUNK_ALIGN;
        return { start, end: aligned, final: false };
      }
      return { start, end, final: true };
    }
    const available = this.recorded - start;
    if (available < LIVE_UPLOAD_CHUNK_BYTES) return null;
    const size = Math.min(
      MAX_CHUNK_BYTES,
      Math.floor(available / DRIVE_CHUNK_ALIGN) * DRIVE_CHUNK_ALIGN
    );
    return { start, end: start + size, final: false };
  }

  private async sendWithRetry(start: number, end: number, final: boolean): Promise<void> {
    let attempt = 0;
    for (;;) {
      try {
        await this.send(start, end, final);
        return;
      } catch (error) {
        attempt += 1;
        if ((error as { fatal?: boolean }).fatal) throw error;
        if (this.cancelled || attempt > MAX_RETRIES) throw error;
        await this.sleep(Math.min(8000, 500 * 2 ** (attempt - 1)));
        // Ask Drive how much it actually has before resending.
        await this.queryOffset();
        if (this.confirmed !== start) return; // caller recomputes from new offset
      }
    }
  }

  private async send(start: number, end: number, final: boolean): Promise<void> {
    const total = final ? String(this.finalSize) : "*";
    const body = end > start ? await this.deps.readRange(start, end) : Buffer.alloc(0);
    const range = end > start ? `bytes ${start}-${end - 1}/${total}` : `bytes */${total}`;
    const res = await this.deps.request(
      {
        url: this.sessionUrl!,
        method: "PUT",
        headers: {
          "Content-Length": String(body.length),
          "Content-Range": range,
        },
      },
      body
    );

    if (res.statusCode === 200 || res.statusCode === 201) {
      this.confirmed = end;
      this.completedFile = JSON.parse(res.data || "{}");
      if (!this.completedFile?.id && this.fileId) {
        this.completedFile = { id: this.fileId };
      }
      this.emit();
      return;
    }
    if (res.statusCode === 308) {
      this.confirmed = parseConfirmedOffset(res.headers);
      this.emit();
      return;
    }
    if (res.statusCode === 404 || res.statusCode === 410) {
      throw Object.assign(new Error("Drive upload session expired"), { fatal: true });
    }
    throw new Error(`Drive upload failed (HTTP ${res.statusCode})`);
  }

  private async queryOffset(): Promise<void> {
    const total = this.finalSize !== null ? String(this.finalSize) : "*";
    const res = await this.deps.request(
      {
        url: this.sessionUrl!,
        method: "PUT",
        headers: { "Content-Length": "0", "Content-Range": `bytes */${total}` },
      },
      Buffer.alloc(0)
    );
    if (res.statusCode === 308) {
      this.confirmed = parseConfirmedOffset(res.headers);
    } else if (res.statusCode === 200 || res.statusCode === 201) {
      this.completedFile = JSON.parse(res.data || "{}");
      this.confirmed = this.finalSize ?? this.confirmed;
    }
  }

  private emit(): void {
    this.onStatus?.(this.status);
  }
}
