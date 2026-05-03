import { AbsoluteFill, OffthreadVideo, Sequence } from "remotion";
import type { ScreenRecordingCompositionProps } from "@/lib/remotion/buildCompositionData";

export function ScreenRecordingComposition({
  clips,
}: ScreenRecordingCompositionProps) {
  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      {clips.map((clip) => (
        <Sequence
          key={clip.id}
          from={clip.startFrame}
          durationInFrames={clip.durationInFrames}
        >
          <AbsoluteFill>
            <OffthreadVideo
              src={clip.src}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "contain",
              }}
            />
          </AbsoluteFill>
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}
