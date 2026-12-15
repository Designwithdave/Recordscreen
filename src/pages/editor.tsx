import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import Editor from "@/components/recorder/Editor";
import ExportModal from "@/components/recorder/ExportModal";
import ExportQueuePanel from "@/components/export/ExportQueuePanel";
import WindowHeader from "@/components/WindowHeader";
import { isElectron, nativeBridge } from "@/lib/nativeBridge";
import { CursorDatasetAccessor } from "@/lib/cursorDataset";
import type { EditorFileActions } from "@/lib/editorFileActions";
import type { CameraKeyframe } from "@/lib/cameraKeyframes";
import type { CardPanZoom } from "@/lib/cardPanZoom";
import type { EditorSceneConfig } from "@/lib/editorScene";
import type { TimelineState } from "@/lib/timelineState";
// Referenced rather than re-declared structurally: duplicating the shape here
// meant every new CursorSettings field broke this payload type at compile time.
import type { CursorSettings } from "@/lib/cursorSettings";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import { useEditorSessionStore } from "@/state/editorSession";
import { useOpenRecordingTab } from "@/hooks/useOpenRecordingTab";

const HEADER_HEIGHT = 28;

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function EditorSkeleton() {
  return (
    <div className="h-screen bg-background text-foreground flex flex-col">
      {/* Fake header bar */}
      <div className="h-16 border-b border-border/30 flex items-center px-4 gap-3">
        <div className="h-6 w-6 rounded bg-muted/30 animate-pulse" />
        <div className="h-4 w-32 rounded bg-muted/30 animate-pulse" />
        <div className="flex-1" />
        <div className="h-8 w-20 rounded-lg bg-muted/30 animate-pulse" />
      </div>
      {/* Fake editor layout */}
      <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8">
        <div className="h-8 w-8 rounded-full border-2 border-primary/30 border-t-primary animate-spin" />
        <p className="text-sm text-muted-foreground">Loading editor...</p>
        <p className="text-xs text-muted-foreground/60">
          Preparing timeline, effects, and preview...
        </p>
      </div>
    </div>
  );
}

export default function EditorPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { videoId } = useParams<{ videoId: string }>();
  const session = useEditorSessionStore((state) =>
    videoId ? state.sessions[videoId] ?? null : null,
  );
  const patchSession = useEditorSessionStore((state) => state.patchSession);
  const [isExporting, setIsExporting] = useState(false);
  const editorActionsRef = useRef<EditorFileActions | null>(null);
  const openRecordingTab = useOpenRecordingTab();
  const mountTimeRef = useRef(Date.now());
  const editorDemo = (location.state as { editorDemo?: { name: string; duration: number; thumbnailUrl: string; waveform: number[] } } | null)?.editorDemo;
  const isEditorDemo = import.meta.env.DEV && new URLSearchParams(location.search).get("demo") === "1" && !!editorDemo;

  useEffect(() => {
    if (!videoId || !session?.cursorDatasetPath || session.cursorDataset) return;
    let cancelled = false;
    void nativeBridge.loadDataset(session.cursorDatasetPath).then((raw) => {
      if (!cancelled && raw) {
        const accessor = new CursorDatasetAccessor(raw);
        patchSession(videoId, { cursorDataset: accessor, exportCursorDataset: raw });
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [patchSession, session?.cursorDataset, session?.cursorDatasetPath, videoId]);

  // Ensure window is visible on mount (Electron)
  useEffect(() => {
      console.log("[Transition] Editor page mounted", {
        hasSession: !!session,
        mountMs: Date.now() - mountTimeRef.current,
      });

    if (isElectron()) {
      const bridge = (window as any).electronBridge;
      if (bridge?.restoreMainWindow) {
        bridge.restoreMainWindow();
      }
    }
  }, []);

  // A route can briefly mount without a session after a renderer reload. Keep
  // the failure finite and actionable instead of returning an infinite blank
  // loading screen.
  useEffect(() => {
    if (session) return;
    console.warn("[Transition] Editor session missing");
  }, [session]);

  useEffect(() => {
    if (!videoId || !session) {
      navigate("/", { replace: true });
    }
  }, [navigate, session, videoId]);

  const openExportModal = useCallback(
    (payload?: {
      zoomKeyframes: ZoomKeyframe[];
      cameraKeyframes: CameraKeyframe[];
      timelineState: TimelineState;
      scene: EditorSceneConfig;
      cameraShape: "circle" | "rounded";
      cameraFreeFloat: boolean;
      cardPanZoom: CardPanZoom;
      smartCameraTrack?: ZoomKeyframe[] | null;
      zoomMotionBlur?: boolean;
      cursorSettings?: CursorSettings;
      cursorPackId?: string | null;
      cursorSourceMode?: "system" | "theme";
    }) => {
      if (!videoId || !session) return;
      console.log(
        "[EDITOR → EXPORT] Cursor Settings:",
        JSON.stringify(payload?.cursorSettings, null, 2)
      );
      patchSession(videoId, {
        zoomKeyframes: payload?.zoomKeyframes ?? session.zoomKeyframes,
        cameraKeyframes: payload?.cameraKeyframes ?? session.cameraKeyframes,
        timelineState: payload?.timelineState ?? session.timelineState,
        scene: payload?.scene ?? session.scene,
        cameraShape: payload?.cameraShape ?? session.cameraShape,
        cameraFreeFloat: payload?.cameraFreeFloat ?? session.cameraFreeFloat,
        cardPanZoom: payload?.cardPanZoom ?? session.cardPanZoom,
        // Not `??`: an explicit null (smart camera switched off) must clear it.
        smartCameraTrack: payload ? payload.smartCameraTrack ?? null : session.smartCameraTrack ?? null,
        zoomMotionBlur: payload ? payload.zoomMotionBlur ?? false : session.zoomMotionBlur ?? false,
        cursorSettings: payload?.cursorSettings ?? session.cursorSettings,
        cursorPackId: payload?.cursorPackId ?? session.cursorPackId,
        cursorSourceMode: payload?.cursorSourceMode ?? session.cursorSourceMode,
        exportOpen: true,
        pendingExportIntent: false,
      });
    },
    [patchSession, session, videoId],
  );

  if (!videoId || !session) {
    return (
      <div className="h-screen bg-background text-foreground flex flex-col items-center justify-center gap-4 p-8">
        <h2 className="text-xl font-bold">The editor could not open</h2>
        <p className="text-muted-foreground text-sm max-w-md text-center">
          The recording session is no longer available. Return to the recorder and try opening it again.
        </p>
        <button
          onClick={() => navigate("/")}
          className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium"
        >
          Back to Recorder
        </button>
      </div>
    );
  }

  return (
    <>
      {isElectron() && (
        <WindowHeader minimal className="sr-window-chrome" />
      )}
      <Editor
        // One editor instance per recording: switching tabs remounts it with
        // that recording's video, cursor data and edits.
        key={videoId}
        sessionId={videoId}
        media={session.media}
        onOpenRecordingTab={openRecordingTab}
        onBack={() => navigate("/")}
        onExport={openExportModal}
        isExporting={isExporting}
        recordedVideoUrl={session.recordedVideoUrl}
        recordedBlob={session.recordedBlob}
        cameraVideoUrl={session.cameraVideoUrl}
        cursorDataset={session.cursorDataset}
        cursorDatasetPath={session.cursorDatasetPath}
        zoomKeyframes={session.zoomKeyframes}
        isNative={session.isNative}
        captureMode={session.captureMode}
        liveSampleCount={session.liveSampleCount}
        initialCameraKeyframes={session.cameraKeyframes}
        headerOffset={isElectron() ? HEADER_HEIGHT : 0}
        onZoomKeyframesChange={(zoomKeyframes) =>
          patchSession(videoId, { zoomKeyframes })
        }
        onCameraKeyframesChange={(cameraKeyframes) =>
          patchSession(videoId, { cameraKeyframes })
        }
        cursorSourceMode={session.cursorSourceMode}
        cursorPackId={session.cursorPackId}
        initialCursorSettings={session.cursorSettings}
        sourceSegments={session.sourceSegments}
        editorActionsRef={editorActionsRef}
        devDemoSample={isEditorDemo ? editorDemo : undefined}
        devInitialTimelineState={isEditorDemo ? session.timelineState : undefined}
        devInitialWaveform={isEditorDemo ? editorDemo.waveform : undefined}
        liveCaptions={session.liveCaptions}
        initialCaptions={session.captions}
        initialCaptionStyle={session.captionStyle}
        initialCameraLayouts={session.cameraLayouts}
        onCameraLayoutsChange={(cameraLayouts) => patchSession(videoId, { cameraLayouts })}
        initialCameraStyle={session.cameraStyle}
        onCameraStyleChange={(cameraStyle) => patchSession(videoId, { cameraStyle })}
        onCaptionsChange={(captions, captionStyle) =>
          patchSession(videoId, { captions, captionStyle })
        }
      />
      <ExportModal
        open={session.exportOpen}
        onClose={() => patchSession(videoId, { exportOpen: false })}
        onExportingChange={setIsExporting}
        recordingName={editorDemo?.name ?? "Recording"}
        demoMode={isEditorDemo}
        recordedBlob={session.recordedBlob}
        recordedVideoUrl={session.recordedVideoUrl}
        cameraVideoUrl={session.cameraVideoUrl}
        cameraBlob={session.cameraBlob}
        duration={formatTime(session.asset.duration)}
        // The editor accessor is the same captured track used by the preview.
        // Fall back to it when post-processing has not produced a separate
        // export copy yet, so export still bakes the custom cursor into video.
        cursorDataset={
          session.exportCursorDataset?.samples.length
            ? session.exportCursorDataset
            : session.cursorDataset?.rawDataset ?? session.exportCursorDataset ?? null
        }
        zoomKeyframes={session.zoomKeyframes}
        cameraKeyframes={session.cameraKeyframes}
        hasCamera={!!session.cameraVideoUrl}
        timelineState={session.timelineState}
        scene={session.scene}
        cameraShape={session.cameraShape}
        cameraFreeFloat={session.cameraFreeFloat}
        cameraLayouts={session.cameraLayouts}
        cameraStyle={session.cameraStyle ?? undefined}
        cardPanZoom={session.cardPanZoom}
        smartCameraTrack={session.smartCameraTrack ?? null}
        zoomMotionBlur={session.zoomMotionBlur ?? false}
        captions={session.captions}
        captionStyle={session.captionStyle}
        cursorSettings={session.cursorSettings}
        cursorSourceMode={session.cursorSourceMode}
        cursorPackId={session.cursorPackId}
      />
      <ExportQueuePanel />
    </>
  );
}
