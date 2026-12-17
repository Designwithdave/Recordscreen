import type { CameraLayoutSegment } from "@/lib/cameraLayouts";
import type { CameraStyle } from "@/lib/cameraStyle";
import type { RecordingMediaRef } from "@/lib/recordingMedia";
import { create } from "zustand";
import type { CameraKeyframe } from "@/lib/cameraKeyframes";
import type { CursorDatasetAccessor } from "@/lib/cursorDataset";
import type { EditorSceneConfig } from "@/lib/editorScene";
import type { CaptureMode, CursorDataset } from "@/lib/nativeBridge";
import type { TimelineState, SourceSegment } from "@/lib/timelineState";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import type { CursorSettings } from "@/lib/cursorSettings";
import { defaultCursorSettings } from "@/lib/cursorSettings";
import type { CursorSourceMode } from "@/lib/cursorPack";
import { CARD_PAN_ZOOM_LOCKED, type CardPanZoom } from "@/lib/cardPanZoom";
import type { CaptionCue, CaptionStyle } from "@/lib/captions";

export type RecordedVideoAsset = {
  id: string;
  url: string;
  blob: Blob | null;
  duration: number;
  width: number;
  height: number;
};

export type EditorSessionRecord = {
  asset: RecordedVideoAsset;
  recordedVideoUrl: string | null;
  recordedBlob: Blob | null;
  cameraVideoUrl: string | null;
  cameraBlob: Blob | null;
  cursorDataset: CursorDatasetAccessor | null;
  exportCursorDataset: CursorDataset | null;
  cursorDatasetPath: string | null;
  zoomKeyframes: ZoomKeyframe[];
  cameraKeyframes: CameraKeyframe[];
  timelineState: TimelineState | null;
  sourceSegments: SourceSegment[];
  scene: EditorSceneConfig | null;
  cameraShape: "circle" | "rounded";
  /** Free float: camera bubble may leave the card. Drives the export boundary. */
  cameraFreeFloat: boolean;
  /** Camera layout lane (Fullscreen camera, Split screen, …). Empty = overlay. */
  cameraLayouts: CameraLayoutSegment[];
  /** Camera Roundness, Mirror and Camera during zoom (whole video). */
  cameraStyle: CameraStyle | null;
  /**
   * Free Pan & Zoom: the card transform the user authored in the preview.
   * Carried through the session because the export re-renders from state and
   * never reads the preview DOM — without this the framing silently vanishes.
   */
  cardPanZoom: CardPanZoom;
  /**
   * Smart camera track derived by the editor (src/lib/smartCamera.ts). Render
   * data only — the authored zoom lane stays in `zoomKeyframes`. Null when the
   * smart camera is off.
   */
  smartCameraTrack?: ZoomKeyframe[] | null;
  /** Blur fast smart-camera moves in the export. */
  zoomMotionBlur?: boolean;
  cursorSettings?: CursorSettings;
  cursorSourceMode: CursorSourceMode;
  cursorPackId: string | null;
  isNative: boolean;
  captureMode?: CaptureMode;
  liveSampleCount?: number;
  exportOpen: boolean;
  pendingExportIntent: boolean;
  /** Where this recording lives on disk (lets tabs/projects reload it). */
  media: RecordingMediaRef | null;
  /**
   * Cues transcribed live during the take. Can keep growing for a moment
   * after the editor opens while the last sentences finish transcribing.
   */
  liveCaptions: CaptionCue[];
  /** The editor's captions as of the last export request (burned in / SRT). */
  captions: CaptionCue[];
  captionStyle: CaptionStyle | null;
};

type CreateEditorSessionInput = {
  /** Reuse a known id (restoring a project tab); generated when omitted. */
  id?: string;
  media?: RecordingMediaRef | null;
  recordedVideoUrl: string;
  recordedBlob: Blob | null;
  cameraVideoUrl?: string | null;
  cameraBlob?: Blob | null;
  cursorDataset?: CursorDatasetAccessor | null;
  exportCursorDataset?: CursorDataset | null;
  cursorDatasetPath?: string | null;
  zoomKeyframes?: ZoomKeyframe[];
  cameraKeyframes?: CameraKeyframe[];
  isNative?: boolean;
  captureMode?: CaptureMode;
  liveSampleCount?: number;
  cursorSourceMode?: CursorSourceMode;
  cursorPackId?: string | null;
  cursorSettings?: CursorSettings;
  pendingExportIntent?: boolean;
  sourceSegments?: SourceSegment[];
  liveCaptions?: CaptionCue[];
  /** Layouts chosen in the recorder (before / during the take). */
  cameraLayouts?: CameraLayoutSegment[];
  /** Camera style chosen in the recorder (bubble shape). */
  cameraStyle?: CameraStyle | null;
};

type EditorSessionStore = {
  sessions: Record<string, EditorSessionRecord>;
  createSession: (input: CreateEditorSessionInput) => EditorSessionRecord;
  patchSession: (id: string, patch: Partial<EditorSessionRecord>) => void;
  removeSession: (id: string) => void;
};

function loadVideoMetadataAsync(id: string, url: string) {
  const t0 = performance.now();
  console.log("[BackgroundTask] Video metadata load started");
  const video = document.createElement("video");
  video.preload = "metadata";
  video.src = url;

  const cleanup = () => {
    video.onloadedmetadata = null;
    video.onerror = null;
    video.removeAttribute("src");
    video.load();
  };

  video.onloadedmetadata = () => {
    const metadata = {
      duration: Number.isFinite(video.duration) ? video.duration : 0,
      width: video.videoWidth || 0,
      height: video.videoHeight || 0,
    };
    cleanup();
    const store = useEditorSessionStore.getState();
    const current = store.sessions[id];
    if (!current) {
      console.warn("[BackgroundTask] Session not found for metadata update — discarded");
      return;
    }
    store.patchSession(id, {
      asset: {
        ...current.asset,
        duration: metadata.duration,
        width: metadata.width,
        height: metadata.height,
      },
    });
    console.log(`[BackgroundTask] Video metadata loaded (${(performance.now() - t0).toFixed(0)} ms): ${metadata.width}x${metadata.height}, ${metadata.duration.toFixed(1)}s`);
  };

  video.onerror = () => {
    cleanup();
    console.warn("[EditorSession] Failed to load video metadata for:", url);
  };
}

export const useEditorSessionStore = create<EditorSessionStore>((set) => ({
  sessions: {},
  createSession: (input) => {
    const perfStart = performance.now();
    const id = input.id ?? `video-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    console.log("[Transition] Creating editor session", { id, hasBlob: !!input.recordedBlob });
    const session: EditorSessionRecord = {
      asset: {
        id,
        url: input.recordedVideoUrl,
        blob: input.recordedBlob,
        duration: 0,
        width: 0,
        height: 0,
      },
      recordedVideoUrl: input.recordedVideoUrl,
      recordedBlob: input.recordedBlob,
      cameraVideoUrl: input.cameraVideoUrl ?? null,
      cameraBlob: input.cameraBlob ?? null,
      cursorDataset: input.cursorDataset ?? null,
      exportCursorDataset: input.exportCursorDataset ?? null,
      cursorDatasetPath: input.cursorDatasetPath ?? null,
      zoomKeyframes: input.zoomKeyframes ?? [],
      cameraKeyframes: input.cameraKeyframes ?? [],
      timelineState: null,
      sourceSegments: input.sourceSegments ?? [],
      scene: null,
      cameraShape: "circle",
      cameraFreeFloat: false,
      cameraLayouts: input.cameraLayouts ?? [],
      cameraStyle: input.cameraStyle ?? null,
      cardPanZoom: CARD_PAN_ZOOM_LOCKED,
      cursorSourceMode: input.cursorSourceMode ?? "system",
      cursorPackId: input.cursorPackId ?? null,
      cursorSettings: input.cursorSettings ?? defaultCursorSettings,
      isNative: input.isNative ?? false,
      captureMode: input.captureMode,
      liveSampleCount: input.liveSampleCount,
      exportOpen: !!input.pendingExportIntent,
      pendingExportIntent: !!input.pendingExportIntent,
      media: input.media ?? null,
      liveCaptions: input.liveCaptions ?? [],
      captions: input.liveCaptions ?? [],
      captionStyle: null,
    };

    set((state) => ({
      sessions: {
        ...state.sessions,
        [id]: session,
      },
    }));

    console.log(`[Profiling] Create project: ${(performance.now() - perfStart).toFixed(0)} ms`);

    console.log("[Transition] Editor session created — scheduling background metadata load");
    window.setTimeout(() => {
      loadVideoMetadataAsync(id, input.recordedVideoUrl);
    }, 0);

    return session;
  },
  patchSession: (id, patch) =>
    set((state) => {
      const current = state.sessions[id];
      if (!current) return state;
      return {
        sessions: {
          ...state.sessions,
          [id]: {
            ...current,
            ...patch,
          },
        },
      };
    }),
  removeSession: (id) =>
    set((state) => {
      if (!state.sessions[id]) return state;
      const next = { ...state.sessions };
      delete next[id];
      return { sessions: next };
    }),
}));
