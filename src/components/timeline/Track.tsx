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
        borderBottom: "1px solid var(--border-color)",
      }}
    >
      <div
        style={{
          padding: "10px 12px",
          fontSize: 12,
          color: "var(--text-primary)",
          textTransform: "capitalize",
          borderRight: "1px solid var(--border-color)",
          background: "var(--panel-bg)",
          display: "flex",
          alignItems: "center",
        }}
      >
        <span
          style={{
            padding: "6px 10px",
            borderRadius: 12,
            background: "var(--surface-elevated)",
            color: "var(--text-secondary)",
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: "0.02em",
          }}
        >
          {track.label}
        </span>
      </div>

      <div
        style={{
          position: "relative",
          height: 56,
          width: duration * pxPerSec,
          minWidth: "100%",
          background: "var(--bg-secondary)",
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
