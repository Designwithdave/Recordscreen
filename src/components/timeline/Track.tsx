import Clip from "./Clip";
import type { Track, TimelineItem } from "./Timeline";

interface TrackProps {
  track: Track;
  duration: number;
  pxPerSec: number;
  selectedItemId: string | null;
  selectedKeyframeId: string | null;
  onSelectItem: (itemId: string) => void;
  onUpdateItem: (itemId: string, patch: Partial<TimelineItem>) => void;
  onAddKeyframe: (itemId: string, time: number) => void;
  onSelectKeyframe: (keyframeId: string | null) => void;
  onMoveKeyframe: (itemId: string, keyframeId: string, time: number) => void;
}

export default function TrackRow({
  track,
  duration,
  pxPerSec,
  selectedItemId,
  selectedKeyframeId,
  onSelectItem,
  onUpdateItem,
  onAddKeyframe,
  onSelectKeyframe,
  onMoveKeyframe,
}: TrackProps) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "120px 1fr", alignItems: "stretch", borderBottom: "1px solid rgba(148,163,184,0.18)" }}>
      <div style={{ padding: "10px 12px", fontSize: 12, color: "#cbd5e1", textTransform: "capitalize", borderRight: "1px solid rgba(148,163,184,0.18)" }}>
        {track.type}
      </div>

      <div style={{ position: "relative", height: 56, width: duration * pxPerSec, minWidth: "100%", background: "rgba(15,23,42,0.45)" }}>
        {track.items.map((item) => (
          <Clip
            key={item.id}
            item={item}
            duration={duration}
            pxPerSec={pxPerSec}
            selected={selectedItemId === item.id}
            selectedKeyframeId={selectedKeyframeId}
            onSelect={() => onSelectItem(item.id)}
            onMove={(start, end) => onUpdateItem(item.id, { start, end })}
            onResize={(side, value) => {
              if (side === "start") onUpdateItem(item.id, { start: value });
              else onUpdateItem(item.id, { end: value });
            }}
            onAddKeyframe={(time) => onAddKeyframe(item.id, time)}
            onKeyframeSelect={(id) => onSelectKeyframe(id)}
            onKeyframeMove={(keyframeId, time) => onMoveKeyframe(item.id, keyframeId, time)}
          />
        ))}
      </div>
    </div>
  );
}

