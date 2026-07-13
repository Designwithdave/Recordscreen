import type { EditorSessionRecord } from "@/state/editorSession";

export type RemotionClip = {
  id: string;
  src: string;
  startFrame: number;
  durationInFrames: number;
};

export type ScreenRecordingCompositionProps = {
  clips: RemotionClip[];
  fps: number;
  durationInFrames: number;
  width: number;
  height: number;
};

export function buildScreenRecordingCompositionData(
  session: EditorSessionRecord,
  fps = 30,
): ScreenRecordingCompositionProps {
  const durationInFrames = Math.max(1, Math.ceil(session.asset.duration * fps));

  return {
    clips: [
      {
        id: session.asset.id,
        src: session.asset.url,
        startFrame: 0,
        durationInFrames,
      },
    ],
    fps,
    durationInFrames,
    width: session.asset.width || 1920,
    height: session.asset.height || 1080,
  };
}
