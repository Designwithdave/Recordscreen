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
import type { DeveloperSessionData, DeveloperRecordingConfig } from "@/developer/types";
import { createEmptyDeveloperSession, DEFAULT_DEVELOPER_CONFIG } from "@/developer/types";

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
  zoomKeyframes: ZoomKeyframe[];
  cameraKeyframes: CameraKeyframe[];
  timelineState: TimelineState | null;
  sourceSegments: SourceSegment[];
  scene: EditorSceneConfig | null;
  cameraShape: "circle" | "rounded";
  cursorSettings?: CursorSettings;
  cursorSourceMode: CursorSourceMode;
  cursorPackId: string | null;
  isNative: boolean;
  captureMode?: CaptureMode;
  liveSampleCount?: number;
  exportOpen: boolean;
  pendingExportIntent: boolean;
  isDeveloperMode: boolean;
  recordingMode: "standard" | "developer";
  developerConfig: DeveloperRecordingConfig | null;
  developerData: DeveloperSessionData | null;
};

type CreateEditorSessionInput = {
  recordedVideoUrl: string;
  recordedBlob: Blob | null;
  cameraVideoUrl?: string | null;
  cameraBlob?: Blob | null;
  cursorDataset?: CursorDatasetAccessor | null;
  exportCursorDataset?: CursorDataset | null;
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
  isDeveloperMode?: boolean;
  recordingMode?: "standard" | "developer";
  developerConfig?: DeveloperRecordingConfig | null;
  developerData?: DeveloperSessionData | null;
};

type EditorSessionStore = {
  sessions: Record<string, EditorSessionRecord>;
  createSession: (input: CreateEditorSessionInput) => Promise<EditorSessionRecord>;
  patchSession: (id: string, patch: Partial<EditorSessionRecord>) => void;
  removeSession: (id: string) => void;
};

function loadVideoMetadata(url: string): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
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
      resolve(metadata);
    };

    video.onerror = () => {
      cleanup();
      reject(new Error("Failed to load recorded video metadata"));
    };
  });
}

export const useEditorSessionStore = create<EditorSessionStore>((set) => ({
  sessions: {},
  createSession: async (input) => {
    const metadata = await loadVideoMetadata(input.recordedVideoUrl);
    const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const session: EditorSessionRecord = {
      asset: {
        id,
        url: input.recordedVideoUrl,
        blob: input.recordedBlob,
        duration: metadata.duration,
        width: metadata.width,
        height: metadata.height,
      },
      recordedVideoUrl: input.recordedVideoUrl,
      recordedBlob: input.recordedBlob,
      cameraVideoUrl: input.cameraVideoUrl ?? null,
      cameraBlob: input.cameraBlob ?? null,
      cursorDataset: input.cursorDataset ?? null,
      exportCursorDataset: input.exportCursorDataset ?? null,
      zoomKeyframes: input.zoomKeyframes ?? [],
      cameraKeyframes: input.cameraKeyframes ?? [],
      timelineState: null,
      sourceSegments: input.sourceSegments ?? [],
      scene: null,
      cameraShape: "circle",
      cursorSourceMode: input.cursorSourceMode ?? "system",
      cursorPackId: input.cursorPackId ?? null,
      cursorSettings: input.cursorSettings ?? defaultCursorSettings,
      isNative: input.isNative ?? false,
      captureMode: input.captureMode,
      liveSampleCount: input.liveSampleCount,
      exportOpen: !!input.pendingExportIntent,
      pendingExportIntent: !!input.pendingExportIntent,
      isDeveloperMode: input.isDeveloperMode ?? false,
      recordingMode: input.recordingMode ?? (input.isDeveloperMode ? "developer" : "standard"),
      developerConfig: input.developerConfig ?? null,
      developerData: input.developerData ?? null,
    };

    set((state) => ({
      sessions: {
        ...state.sessions,
        [id]: session,
      },
    }));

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
