import React, { useCallback, useMemo, useState } from "react";
import TrackRow from "./Track";
import Playhead from "./Playhead";
import {
  type TimelineKeyframe,
  type TimelineState,
  getTrackClips,
  sanitizeTimelineState,
  updateClip,
} from "@/lib/timelineState";

interface TimelineEditorProps {
  timeline: TimelineState;
  onTimelineChange: (timeline: TimelineState) => void;
  onSeek: (time: number) => void;
}

const LABEL_W = 104;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function makeKeyframeId(prefix: string, time: number): string {
  return `${prefix}-${Math.round(time * 1000)}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

export default function TimelineEditor({
  timeline,
  onTimelineChange,
  onSeek,
}: TimelineEditorProps) {
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedKeyframeId, setSelectedKeyframeId] = useState<string | null>(
    null
  );
  const [pxPerSec, setPxPerSec] = useState(96);

  const safeTimeline = useMemo(
    () => sanitizeTimelineState(timeline),
    [timeline]
  );
  const safeDuration = Number.isFinite(safeTimeline.duration)
    ? safeTimeline.duration
    : 1;
  const totalPx = safeDuration * pxPerSec;
  const rulerTickCount = Math.max(1, Math.floor(safeDuration) + 1);

  const commit = useCallback(
    (next: TimelineState) => {
      onTimelineChange(sanitizeTimelineState(next));
    },
    [onTimelineChange]
  );

  const onUpdateClip = useCallback(
    (clipId: string, patch: Parameters<typeof updateClip>[2]) => {
      commit(updateClip(safeTimeline, clipId, patch));
    },
    [commit, safeTimeline]
  );

  const onAddKeyframe = useCallback(
    (clipId: string, time: number) => {
      const clip = safeTimeline.clips.find((item) => item.id === clipId);
      if (!clip) return;

      const nextKeyframe: TimelineKeyframe =
        clip.type === "camera"
          ? {
              id: makeKeyframeId("camera", time),
              time,
              type: "camera",
              x: 72,
              y: 65,
              scale: 1,
              visible: true,
              label: "Camera",
            }
          : {
              id: makeKeyframeId("zoom", time),
              time,
              type: "zoom",
              zoom: 1.5,
              x: 50,
              y: 50,
              scale: 1.5,
              duration: 0.4,
              easing: "easeOut",
              source: "click",
              label: "Manual",
            };

      onUpdateClip(clipId, {
        keyframes: [...clip.keyframes, nextKeyframe].sort(
          (a, b) => a.time - b.time
        ),
      });
      setSelectedClipId(clipId);
      setSelectedKeyframeId(nextKeyframe.id);
    },
    [onUpdateClip, safeTimeline.clips]
  );

  const onMoveKeyframe = useCallback(
    (clipId: string, keyframeId: string, time: number) => {
      const clip = safeTimeline.clips.find((item) => item.id === clipId);
      if (!clip) return;

      onUpdateClip(clipId, {
        keyframes: clip.keyframes
          .map((keyframe) =>
            keyframe.id === keyframeId ? { ...keyframe, time } : keyframe
          )
          .sort((a, b) => a.time - b.time),
      });
    },
    [onUpdateClip, safeTimeline.clips]
  );

  const selectedKeyframe = useMemo(() => {
    for (const clip of safeTimeline.clips) {
      const hit = clip.keyframes.find(
        (keyframe) => keyframe.id === selectedKeyframeId
      );
      if (hit) return { clip, keyframe: hit };
    }
    return null;
  }, [safeTimeline.clips, selectedKeyframeId]);

  const onRulerSeek = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      const leftPx = event.clientX - rect.left;
      onSeek(clamp(leftPx / pxPerSec, 0, safeTimeline.duration));
    },
    [onSeek, pxPerSec, safeTimeline.duration]
  );

  const onPlayheadDrag = useCallback(
    (nextLeft: number) => {
      onSeek(
        clamp((nextLeft - LABEL_W) / pxPerSec, 0, safeTimeline.duration)
      );
    },
    [onSeek, pxPerSec, safeTimeline.duration]
  );

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span
            style={{
              color: "var(--text-primary)",
              fontSize: 12,
              fontWeight: 600,
              letterSpacing: "0.02em",
            }}
          >
            Content Timeline
          </span>
          <span style={{ color: "var(--text-secondary)", fontSize: 12 }}>
            {safeTimeline.currentTime.toFixed(2)}s / {safeTimeline.duration.toFixed(2)}s
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <label style={{ fontSize: 12, color: "var(--text-secondary)" }}>Zoom</label>
          <input
            type="range"
            min={40}
            max={220}
            value={pxPerSec}
            onChange={(event) => setPxPerSec(Number(event.target.value))}
          />
        </div>
      </div>

      {selectedKeyframe ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            fontSize: 12,
            color: "var(--text-primary)",
          }}
        >
          <span>
            {selectedKeyframe.keyframe.type === "camera"
              ? "Camera Scale"
              : "Zoom"}
          </span>
          <input
            type="range"
            min={selectedKeyframe.keyframe.type === "camera" ? 0.5 : 1}
            max={selectedKeyframe.keyframe.type === "camera" ? 2.5 : 4}
            step={0.01}
            value={
              selectedKeyframe.keyframe.type === "camera"
                ? selectedKeyframe.keyframe.scale ?? 1
                : selectedKeyframe.keyframe.zoom ??
                  selectedKeyframe.keyframe.scale ??
                  1
            }
            onChange={(event) => {
              const nextValue = Number(event.target.value);
              onUpdateClip(selectedKeyframe.clip.id, {
                keyframes: selectedKeyframe.clip.keyframes.map((keyframe) =>
                  keyframe.id === selectedKeyframe.keyframe.id
                    ? selectedKeyframe.keyframe.type === "camera"
                      ? { ...keyframe, scale: nextValue }
                      : {
                          ...keyframe,
                          zoom: nextValue,
                          scale: nextValue,
                        }
                    : keyframe
                ),
              });
            }}
          />
          <span>
            {(
              selectedKeyframe.keyframe.type === "camera"
                ? selectedKeyframe.keyframe.scale ?? 1
                : selectedKeyframe.keyframe.zoom ??
                  selectedKeyframe.keyframe.scale ??
                  1
            ).toFixed(2)}
            x
          </span>
        </div>
      ) : null}

      <div
        style={{
          position: "relative",
          overflowX: "auto",
          borderRadius: 16,
          border: "1px solid var(--border-color)",
          background: "var(--panel-bg)",
        }}
      >
        <div style={{ minWidth: LABEL_W + totalPx }}>
          <div
            onClick={onRulerSeek}
            style={{
              display: "grid",
              gridTemplateColumns: `${LABEL_W}px 1fr`,
              alignItems: "stretch",
              borderBottom: "1px solid var(--border-color)",
            }}
          >
            <div
              style={{
                padding: "10px 12px",
                borderRight: "1px solid var(--border-color)",
                color: "var(--text-secondary)",
                fontSize: 11,
                textTransform: "uppercase",
                letterSpacing: "0.08em",
              }}
            >
              Time
            </div>

            <div
              style={{
                position: "relative",
                height: 40,
                width: totalPx,
                background: "var(--panel-bg)",
              }}
            >
              {Array.from({ length: rulerTickCount }).map((_, index) => (
                <div
                  key={index}
                  style={{
                    position: "absolute",
                    left: index * pxPerSec,
                    top: 0,
                    bottom: 0,
                    width: 1,
                    background:
                      index % 5 === 0
                        ? "rgba(100, 116, 139, 0.28)"
                        : "rgba(100, 116, 139, 0.12)",
                  }}
                >
                  <span
                    style={{
                      position: "absolute",
                      top: 6,
                      left: 6,
                      color: "var(--text-primary)",
                      fontSize: 10,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {index}s
                  </span>
                </div>
              ))}
            </div>
          </div>

          {safeTimeline.tracks.map((track) => (
            <TrackRow
              key={track.id}
              track={track}
              clips={getTrackClips(safeTimeline, track.id)}
              duration={safeTimeline.duration}
              pxPerSec={pxPerSec}
              selectedClipId={selectedClipId}
              selectedKeyframeId={selectedKeyframeId}
              onSelectClip={(clipId) => setSelectedClipId(clipId)}
              onUpdateClip={onUpdateClip}
              onAddKeyframe={onAddKeyframe}
              onSelectKeyframe={(keyframeId) => setSelectedKeyframeId(keyframeId)}
              onMoveKeyframe={onMoveKeyframe}
            />
          ))}
        </div>

        <Playhead
          left={LABEL_W + safeTimeline.currentTime * pxPerSec}
          height={40 + safeTimeline.tracks.length * 56}
          onDragToLeft={onPlayheadDrag}
        />
      </div>
    </div>
  );
}
