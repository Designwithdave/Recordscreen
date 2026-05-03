import { Composition, registerRoot } from "remotion";
import { ScreenRecordingComposition } from "./ScreenRecordingComposition";
import type { ScreenRecordingCompositionProps } from "@/lib/remotion/buildCompositionData";

const defaultProps: ScreenRecordingCompositionProps = {
  clips: [],
  fps: 30,
  durationInFrames: 1,
  width: 1920,
  height: 1080,
};

function RemotionRoot() {
  return (
    <Composition
      id="ScreenRecordingComposition"
      component={ScreenRecordingComposition}
      durationInFrames={defaultProps.durationInFrames}
      fps={defaultProps.fps}
      width={defaultProps.width}
      height={defaultProps.height}
      defaultProps={defaultProps}
      calculateMetadata={({ props }) => ({
        durationInFrames: props.durationInFrames,
        fps: props.fps,
        width: props.width,
        height: props.height,
      })}
    />
  );
}

registerRoot(RemotionRoot);
