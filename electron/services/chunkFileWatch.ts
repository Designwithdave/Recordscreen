/**
 * Lets other main-process features follow a recording file while it is being
 * written chunk by chunk (recorder:appendBlobChunk). Used by instant share to
 * upload the recording to Google Drive during the take.
 */
import * as path from "path";
import { app } from "electron";

type GrowthListener = (sizeBytes: number) => void;

const listeners = new Map<string, GrowthListener>();
const sizes = new Map<string, number>();

function key(sessionId: string, fileName: string): string {
  return `${sessionId}::${path.basename(fileName)}`;
}

/** Same location recorder:appendBlobChunk writes to. */
export function recordingChunkFilePath(sessionId: string, fileName: string): string {
  return path.join(
    process.env.HOME ?? process.env.USERPROFILE ?? app.getPath("videos"),
    "recordings",
    path.basename(sessionId),
    path.basename(fileName)
  );
}

export function watchChunkFile(
  sessionId: string,
  fileName: string,
  listener: GrowthListener
): () => void {
  const k = key(sessionId, fileName);
  listeners.set(k, listener);
  const known = sizes.get(k);
  if (known) listener(known);
  return () => {
    if (listeners.get(k) === listener) listeners.delete(k);
  };
}

export function notifyChunkFileGrowth(
  sessionId: string,
  fileName: string,
  sizeBytes: number
): void {
  const k = key(sessionId, fileName);
  sizes.set(k, sizeBytes);
  listeners.get(k)?.(sizeBytes);
}

export function forgetChunkFile(sessionId: string, fileName: string): void {
  sizes.delete(key(sessionId, fileName));
}
