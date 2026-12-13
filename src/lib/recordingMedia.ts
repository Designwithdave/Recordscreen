/**
 * Durable references to a recording's media on disk, so an editor tab (or a
 * saved .rec project) can reload its own video after the in-memory session is
 * gone — e.g. after switching tabs, restarting the app, or opening a .rec.
 *
 * Native recordings live in ~/recordings/<nativeSessionId>/ as screen.webm,
 * camera.webm (optional) and the cursor dataset JSON.
 */
import { CursorDatasetAccessor } from "@/lib/cursorDataset";
import { preprocessCursorDataset } from "@/lib/cursorPreprocessor";
import { nativeBridge } from "@/lib/nativeBridge";
import { generateZoomKeyframes } from "@/lib/zoomKeyframes";
import { useEditorSessionStore, type EditorSessionRecord } from "@/state/editorSession";

export interface RecordingMediaRef {
  /** Folder name under ~/recordings */
  nativeSessionId: string;
  screenFile: string;
  cameraFile?: string | null;
  /** Absolute path of the cursor dataset JSON */
  cursorDatasetPath?: string | null;
}

export function isRecordingMediaRef(value: unknown): value is RecordingMediaRef {
  return Boolean(
    value &&
      typeof value === "object" &&
      typeof (value as RecordingMediaRef).nativeSessionId === "string" &&
      typeof (value as RecordingMediaRef).screenFile === "string"
  );
}

async function readBlob(sessionId: string, fileName: string): Promise<Blob | null> {
  const result = await nativeBridge.readRecordingBlob(sessionId, fileName);
  if (!result || result.fileSizeBytes <= 0) return null;
  return new Blob([result.buffer], { type: fileName.endsWith(".mp4") ? "video/mp4" : "video/webm" });
}

/**
 * Loads a recording from disk into the editor session store under `sessionId`
 * (so project tabs keep pointing at the same id). Returns the session, or
 * throws if the screen video is missing.
 */
export async function loadRecordingSessionFromDisk(
  sessionId: string,
  media: RecordingMediaRef
): Promise<EditorSessionRecord> {
  const existing = useEditorSessionStore.getState().sessions[sessionId];
  if (existing) return existing;

  const screenBlob = await readBlob(media.nativeSessionId, media.screenFile);
  if (!screenBlob) {
    throw new Error(
      "This recording's video file is missing. It may have been moved or deleted from the recordings folder."
    );
  }
  const cameraBlob = media.cameraFile
    ? await readBlob(media.nativeSessionId, media.cameraFile).catch(() => null)
    : null;

  let cursorDataset: CursorDatasetAccessor | null = null;
  let exportCursorDataset: ReturnType<typeof preprocessCursorDataset> | null = null;
  let zoomKeyframes: ReturnType<typeof generateZoomKeyframes> = [];
  if (media.cursorDatasetPath) {
    try {
      const raw = await nativeBridge.loadDataset(media.cursorDatasetPath);
      if (raw && raw.samples.length > 0) {
        exportCursorDataset = preprocessCursorDataset(raw);
        cursorDataset = new CursorDatasetAccessor(exportCursorDataset);
        zoomKeyframes = generateZoomKeyframes(exportCursorDataset);
      }
    } catch (error) {
      console.warn("[RecordingMedia] Cursor dataset unavailable:", error);
    }
  }

  return useEditorSessionStore.getState().createSession({
    id: sessionId,
    recordedVideoUrl: URL.createObjectURL(screenBlob),
    recordedBlob: screenBlob,
    cameraVideoUrl: cameraBlob ? URL.createObjectURL(cameraBlob) : null,
    cameraBlob,
    cursorDataset,
    exportCursorDataset,
    zoomKeyframes,
    cameraKeyframes: [],
    cursorDatasetPath: media.cursorDatasetPath ?? null,
    isNative: true,
    media,
  });
}
