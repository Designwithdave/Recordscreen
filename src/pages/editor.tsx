import { useCallback, useEffect, useMemo, useRef } from "react";
import { Player } from "@remotion/player";
import { useNavigate, useParams } from "react-router-dom";
import Editor from "@/components/recorder/Editor";
import ExportModal from "@/components/recorder/ExportModal";
import WindowHeader from "@/components/WindowHeader";
import AppMenuBar from "@/components/AppMenuBar";
import { isElectron } from "@/lib/nativeBridge";
import type { EditorFileActions } from "@/lib/editorFileActions";
import type { CameraKeyframe } from "@/lib/cameraKeyframes";
import type { EditorSceneConfig } from "@/lib/editorScene";
import { buildScreenRecordingCompositionData } from "@/lib/remotion/buildCompositionData";
import type { TimelineState } from "@/lib/timelineState";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import type { PresentationObject } from "@/presentation/types";
import { ScreenRecordingComposition } from "@/remotion/ScreenRecordingComposition";
import { useEditorSessionStore } from "@/state/editorSession";

const HEADER_HEIGHT = 64;

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export default function EditorPage() {
  const navigate = useNavigate();
  const { videoId } = useParams<{ videoId: string }>();
  const session = useEditorSessionStore((state) =>
    videoId ? state.sessions[videoId] ?? null : null,
  );
  const patchSession = useEditorSessionStore((state) => state.patchSession);
  const compositionData = useMemo(
    () => (session ? buildScreenRecordingCompositionData(session) : null),
    [session],
  );
  const editorActionsRef = useRef<EditorFileActions | null>(null);

  useEffect(() => {
    if (isElectron()) {
      const bridge = (window as any).electronBridge;
      if (bridge?.restoreMainWindow) {
        bridge.restoreMainWindow();
      }
    }
  }, []);

  useEffect(() => {
    if (session) return;
    const redirectTimer = setTimeout(() => {
      if (!session) {
        navigate("/", { replace: true });
      }
    }, 3000);
    return () => clearTimeout(redirectTimer);
  }, [navigate, session]);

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
      cursorSettings?: {
        visible: boolean;
        scale: number;
        shadowEnabled: boolean;
        spotlightEnabled: boolean;
        clickAnimationEnabled: boolean;
        smoothMotionEnabled: boolean;
      };
      presentationObjects?: PresentationObject[];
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
        cursorSettings: payload?.cursorSettings ?? session.cursorSettings,
        presentationObjects: payload?.presentationObjects ?? session.presentationObjects,
        exportOpen: true,
        pendingExportIntent: false,
      });
    },
    [patchSession, session, videoId],
  );

  if (!videoId || !session) {
    return null;
  }

  return (
    <>
      {isElectron() && (
        <>
          <WindowHeader />
          <AppMenuBar projectMode editorActionsRef={editorActionsRef} />
        </>
      )}
      {compositionData ? (
        <div className="hidden" aria-hidden="true">
          <Player
            component={ScreenRecordingComposition}
            inputProps={compositionData}
            durationInFrames={compositionData.durationInFrames}
            fps={compositionData.fps}
            compositionWidth={compositionData.width}
            compositionHeight={compositionData.height}
            controls={false}
            autoPlay={false}
            loop={false}
            style={{ width: 1, height: 1 }}
          />
        </div>
      ) : null}
      <Editor
        onBack={() => navigate("/")}
        onExport={openExportModal}
        recordedVideoUrl={session.recordedVideoUrl}
        recordedBlob={session.recordedBlob}
        cameraVideoUrl={session.cameraVideoUrl}
        cursorDataset={session.cursorDataset}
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
        isDeveloperMode={session.isDeveloperMode}
        developerData={session.developerData}
        onDeleteScreenshot={(screenshotId) => {
          if (!videoId || !session?.developerData) return;
          const updatedScreenshots = session.developerData.screenshots.filter(
            (s) => s.id !== screenshotId
          );
          patchSession(videoId, {
            developerData: { ...session.developerData, screenshots: updatedScreenshots },
          });
        }}
        cursorSourceMode={session.cursorSourceMode}
        cursorPackId={session.cursorPackId}
        initialCursorSettings={session.cursorSettings}
        sourceSegments={session.sourceSegments}
        editorActionsRef={editorActionsRef}
      />
      <ExportModal
        open={session.exportOpen}
        onClose={() => patchSession(videoId, { exportOpen: false })}
        recordedBlob={session.recordedBlob}
        recordedVideoUrl={session.recordedVideoUrl}
        cameraVideoUrl={session.cameraVideoUrl}
        cameraBlob={session.cameraBlob}
        duration={formatTime(session.asset.duration)}
        cursorDataset={session.exportCursorDataset ?? session.cursorDataset?.rawDataset ?? null}
        zoomKeyframes={session.zoomKeyframes}
        cameraKeyframes={session.cameraKeyframes}
        hasCamera={!!session.cameraVideoUrl}
        timelineState={session.timelineState}
        scene={session.scene}
        cameraShape={session.cameraShape}
        cursorSettings={session.cursorSettings}
        cursorSourceMode={session.cursorSourceMode}
        cursorPackId={session.cursorPackId}
        isDeveloperMode={session.isDeveloperMode}
        developerData={session.developerData}
        presentationObjects={session.presentationObjects}
      />
    </>
  );
}
