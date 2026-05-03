import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Clip from "./Clip";
import {
  type TimelineKeyframe,
  type TimelineState,
  getTrackClips,
  sanitizeTimelineState,
  updateClip,
} from "@/lib/timelineState";

export interface TimelineMarker {
  id: string;
  time: number;
  color?: string;
}

interface TimelineEditorProps {
  timeline: TimelineState;
  onTimelineChange: (timeline: TimelineState) => void;
  onSeek: (time: number) => void;
  markers?: TimelineMarker[];
}

const TRACK_HEIGHT = 48;
const TRACK_GAP = 8;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function makeKeyframeId(prefix: string, time: number): string {
  return `${prefix}-${Math.round(time * 1000)}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

function formatTimeLabel(seconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safeSeconds / 60);
  const remainder = safeSeconds % 60;
  return `${minutes}:${remainder.toString().padStart(2, "0")}`;
}

function TimeScale({
  duration,
  ticks,
  timeToX,
}: {
  duration: number;
  ticks: number[];
  timeToX: (time: number) => number;
}) {
  return (
    <div
      className="time-scale"
      style={{
        position: "relative",
        height: 34,
        borderBottom: "1px solid var(--border-color)",
        background: "var(--panel-bg)",
      }}
    >
      {ticks.map((tick) => (
        <div
          key={tick}
          className="tick"
          style={{
            position: "absolute",
            left: timeToX(tick),
            top: 0,
            bottom: 0,
            width: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 4,
            transform:
              tick >= duration - 0.001 ? "translateX(-100%)" : "translateX(-50%)",
          }}
        >
          <span
            style={{
              marginTop: 5,
              fontSize: 11,
              opacity: 0.6,
              color: "var(--text-primary)",
              fontVariantNumeric: "tabular-nums",
              whiteSpace: "nowrap",
            }}
          >
            {formatTimeLabel(tick)}
          </span>
          <div
            className="line"
            style={{
              width: 1,
              flex: 1,
              background: "rgba(148, 163, 184, 0.28)",
            }}
          />
        </div>
      ))}
    </div>
  );
}

function ScreenTrack({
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
}: {
  clips: ReturnType<typeof getTrackClips>;
  duration: number;
  pxPerSec: number;
  selectedClipId: string | null;
  selectedKeyframeId: string | null;
  onSelectClip: (clipId: string) => void;
  onUpdateClip: (clipId: string, patch: Parameters<typeof updateClip>[2]) => void;
  onAddKeyframe: (clipId: string, time: number) => void;
  onSelectKeyframe: (keyframeId: string | null) => void;
  onMoveKeyframe: (clipId: string, keyframeId: string, time: number) => void;
}) {
  return (
    <div
      className="track screen-track"
      style={{
        position: "relative",
        height: TRACK_HEIGHT,
        width: "100%",
        borderRadius: 14,
        background: "var(--bg-secondary)",
        border: "1px solid var(--border-color)",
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
  );
}

function ClipTrack({
  start,
  end,
  timeToX,
  durationToWidth,
}: {
  start: number;
  end: number;
  timeToX: (time: number) => number;
  durationToWidth: (duration: number) => number;
}) {
  const width = Math.max(0, durationToWidth(end - start));

  return (
    <div
      className="track clip-track"
      style={{
        position: "relative",
        height: TRACK_HEIGHT,
        width: "100%",
        borderRadius: 14,
        background: "var(--bg-secondary)",
        border: "1px solid var(--border-color)",
      }}
    >
      <div
        className="clip-bar"
        style={{
          position: "absolute",
          left: timeToX(start),
          top: 6,
          width,
          height: 36,
          borderRadius: 14,
          background: "linear-gradient(180deg, #4ade80, #22c55e)",
          boxShadow: "inset 0 1px 2px rgba(255,255,255,0.2)",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "center",
          color: "#052e16",
        }}
      >
        <span style={{ fontSize: 12, opacity: 0.7 }}>Clip</span>
        <strong style={{ fontSize: 14, fontWeight: 600 }}>
          {formatTimeLabel(end - start)}
        </strong>
      </div>
    </div>
  );
}

function MarkerTrack({
  markers,
  duration,
  timeToX,
}: {
  markers: TimelineMarker[];
  duration: number;
  timeToX: (time: number) => number;
}) {
  return (
    <div
      className="track marker-track"
      style={{
        position: "relative",
        height: TRACK_HEIGHT,
        width: "100%",
        borderRadius: 14,
        background: "var(--bg-secondary)",
        border: "1px solid var(--border-color)",
      }}
    >
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: "50%",
          height: 1,
          transform: "translateY(-50%)",
          background: "rgba(148, 163, 184, 0.18)",
        }}
      />
      {markers.map((marker) => (
        <div
          key={marker.id}
          className="marker"
          title={formatTimeLabel(marker.time)}
          style={{
            position: "absolute",
            left: clamp(timeToX(marker.time), 0, timeToX(duration)),
            top: 6,
            bottom: 6,
            width: 2,
            transform: "translateX(-1px)",
            borderRadius: 999,
            background: marker.color ?? "#f8fafc",
            boxShadow: `0 0 10px ${marker.color ?? "rgba(248,250,252,0.35)"}`,
          }}
        />
      ))}
    </div>
  );
}

export default function TimelineEditor({
  timeline,
  onTimelineChange,
  onSeek,
  markers = [],
}: TimelineEditorProps) {
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedKeyframeId, setSelectedKeyframeId] = useState<string | null>(
    null
  );
  const [zoom, setZoom] = useState(1.6);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const safeTimeline = useMemo(
    () => sanitizeTimelineState(timeline),
    [timeline]
  );
  const safeDuration = Number.isFinite(safeTimeline.duration)
    ? safeTimeline.duration
    : 1;

  const metrics = useMemo(() => {
    const pxPerSecond = 40 * zoom;
    return {
      pxPerSecond,
      timeToX: (time: number) => time * pxPerSecond,
      durationToWidth: (duration: number) => duration * pxPerSecond,
      contentWidth: safeDuration * pxPerSecond,
    };
  }, [safeDuration, zoom]);

  const rulerTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let time = 0; time <= safeDuration + 0.001; time += 5) {
      ticks.push(time);
    }
    if (ticks[ticks.length - 1] !== safeDuration) {
      ticks.push(safeDuration);
    }
    return ticks;
  }, [safeDuration]);

  const screenTrack = safeTimeline.tracks.find((track) =>
    getTrackClips(safeTimeline, track.id).some((clip) => clip.type === "video")
  );
  const screenClips = screenTrack ? getTrackClips(safeTimeline, screenTrack.id) : [];
  const primaryClip = screenClips[0] ?? null;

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

  const seekAtClientX = useCallback(
    (clientX: number) => {
      const container = scrollRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const localX = clientX - rect.left + container.scrollLeft;
      const nextTime = clamp(
        localX / metrics.pxPerSecond,
        0,
        safeTimeline.duration
      );
      onSeek(nextTime);
    },
    [metrics.pxPerSecond, onSeek, safeTimeline.duration]
  );

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const nextScrollLeft =
      metrics.timeToX(safeTimeline.currentTime) - container.clientWidth / 2;
    container.scrollLeft = Math.max(0, nextScrollLeft);
  }, [metrics, safeTimeline.currentTime]);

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
            min={1}
            max={5}
            step={0.1}
            value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))}
          />
        </div>
      </div>

      <div style={{ position: "relative" }}>
        <div
          ref={scrollRef}
          className="timeline-viewport"
          style={{
            position: "relative",
            width: "100%",
            height: 34 + TRACK_HEIGHT * 3 + TRACK_GAP * 2 + 16,
            overflowX: "auto",
            overflowY: "hidden",
            borderRadius: 16,
            border: "1px solid var(--border-color)",
            background: "var(--panel-bg)",
          }}
        >
          <div
            className="timeline-content"
            style={{
              position: "relative",
              width: metrics.contentWidth,
              minWidth: "100%",
            }}
          >
            <div onMouseDown={(event) => seekAtClientX(event.clientX)}>
              <TimeScale
                duration={safeDuration}
                ticks={rulerTicks}
                timeToX={metrics.timeToX}
              />
            </div>

            <div
              className="tracks"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: TRACK_GAP,
                padding: 8,
              }}
            >
              <div onMouseDown={(event) => seekAtClientX(event.clientX)}>
                <ScreenTrack
                  clips={screenClips}
                  duration={safeTimeline.duration}
                  pxPerSec={metrics.pxPerSecond}
                  selectedClipId={selectedClipId}
                  selectedKeyframeId={selectedKeyframeId}
                  onSelectClip={(clipId) => setSelectedClipId(clipId)}
                  onUpdateClip={onUpdateClip}
                  onAddKeyframe={onAddKeyframe}
                  onSelectKeyframe={(keyframeId) => setSelectedKeyframeId(keyframeId)}
                  onMoveKeyframe={onMoveKeyframe}
                />
              </div>

              {primaryClip ? (
                <div onMouseDown={(event) => seekAtClientX(event.clientX)}>
                  <ClipTrack
                    start={primaryClip.start}
                    end={primaryClip.end}
                    timeToX={metrics.timeToX}
                    durationToWidth={metrics.durationToWidth}
                  />
                </div>
              ) : null}

              <div onMouseDown={(event) => seekAtClientX(event.clientX)}>
                <MarkerTrack
                  markers={markers}
                  duration={safeTimeline.duration}
                  timeToX={metrics.timeToX}
                />
              </div>
            </div>
          </div>
        </div>

        <div
          className="playhead"
          style={{
            position: "absolute",
            left: "50%",
            top: 0,
            bottom: 0,
            width: 2,
            background: "white",
            pointerEvents: "none",
            transform: "translateX(-1px)",
            boxShadow: "0 0 12px rgba(255,255,255,0.3)",
          }}
        />
      </div>
    </div>
  );
}
