import Clip from "./Clip";
import type { TimelineClip, TimelineTrack } from "@/lib/timelineState";

interface TrackProps {
  track: TimelineTrack;
  clips: TimelineClip[];
  duration: number;
  pxPerSec: number;
  selectedClipId: string | null;
  selectedKeyframeId: string | null;
  onSelectClip: (clipId: string) => void;
  onUpdateClip: (clipId: string, patch: Partial<TimelineClip>) => void;
  onAddKeyframe: (clipId: string, time: number) => void;
  onSelectKeyframe: (keyframeId: string | null) => void;
  onMoveKeyframe: (clipId: string, keyframeId: string, time: number) => void;
}

export default function TrackRow({
  track,
  clips,
  duration,
  pxPerSec,
  selectedClipId,
  selectedKeyframeId,
  onSelectClip,
  onUpdateClip,
  onAddKeyframe,
  onSelectKeyframe,
  onMoveKeyframe,
}: TrackProps) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "104px 1fr",
        alignItems: "stretch",
        borderBottom: "1px solid rgba(148,163,184,0.18)",
      }}
    >
      <div
        style={{
          padding: "10px 12px",
          fontSize: 12,
          color: "#cbd5e1",
          textTransform: "capitalize",
          borderRight: "1px solid rgba(148,163,184,0.18)",
        }}
      >
        {track.label}
      </div>

      <div
        style={{
          position: "relative",
          height: 56,
          width: duration * pxPerSec,
          minWidth: "100%",
          background: "rgba(15,23,42,0.45)",
        }}
      >
        {clips.map((clip) => (
          <Clip
            key={clip.id}
            clip={clip}
            duration={duration}
            pxPerSec={pxPerSec}
            selected={selectedClipId === clip.id}
            selectedKeyframeId={selectedKeyframeId}
            onSelect={() => onSelectClip(clip.id)}
            onMove={(start, end) => onUpdateClip(clip.id, { start, end })}
            onResize={(side, value) => {
              if (side === "start") onUpdateClip(clip.id, { start: value });
              else onUpdateClip(clip.id, { end: value });
            }}
            onAddKeyframe={(time) => onAddKeyframe(clip.id, time)}
            onKeyframeSelect={(keyframeId) => onSelectKeyframe(keyframeId)}
            onKeyframeMove={(keyframeId, time) =>
              onMoveKeyframe(clip.id, keyframeId, time)
            }
          />
        ))}
      </div>
    </div>
  );
}
