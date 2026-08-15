import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { Slider } from "@/components/ui/slider";
import type {
  TimelineClip,
  TimelineKeyframe,
  TimelineState,
  TimelineTransition,
} from "@/lib/timelineState";
import { sanitizeTimelineState, updateClip } from "@/lib/timelineState";
import type { SilenceRange } from "@/utils/detectSilence";
import Keyframe from "./Keyframe";
import TimelineWaveform from "./TimelineWaveform";
import {
  BASE_SCALE,
  RULER_HEIGHT,
  SIDEBAR_WIDTH,
  SNAP_STEPS,
  buildDerivedEffects,
  buildDerivedTransitions,
  buildTimelineLanes,
  clamp,
  formatFrameTime,
  formatTimeLabel,
  getMagneticTime,
  getMajorStep,
  getMinorDivisions,
  getVisibleClips,
  getVisibleMarkers,
  getWheelDelta,
  makeKeyframeId,
  snapTime,
  type LaneModel,
  type SnapMode,
  type VirtualViewport,
  useTimelineViewport,
} from "./timelineCore";

export interface TimelineMarker {
  id: string;
  time: number;
  color?: string;
  label?: string;
}

interface TimelineEditorProps {
  timeline: TimelineState;
  onTimelineChange: (timeline: TimelineState) => void;
  onSeek: (time: number) => void;
  markers?: TimelineMarker[];
  waveform?: number[];
  silenceRanges?: SilenceRange[];
  frameRate?: number;
  isPlaying?: boolean;
  audioMuted?: boolean;
  onToggleAudioMute?: () => void;
  onTrimStartAtPlayhead?: () => void;
  onTrimEndAtPlayhead?: () => void;
}

type DerivedEffect = ReturnType<typeof buildDerivedEffects>[number];

function useTimelineScrollController(scrollRef: RefObject<HTMLDivElement | null>) {
  const animateTo = useCallback(
    (nextScrollLeft: number) => {
      const node = scrollRef.current;
      if (!node) return;
      const maxScrollLeft = Math.max(0, node.scrollWidth - node.clientWidth);
      node.scrollLeft = clamp(nextScrollLeft, 0, maxScrollLeft);
    },
    [scrollRef]
  );

  const onWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      const node = scrollRef.current;
      if (!node || event.ctrlKey) return;
      event.preventDefault();
      animateTo(node.scrollLeft + getWheelDelta(event));
    },
    [animateTo, scrollRef]
  );

  const onMiddlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 1) return false;
      const node = scrollRef.current;
      if (!node) return false;

      event.preventDefault();
      const startX = event.clientX;
      const startY = event.clientY;
      const startScrollLeft = node.scrollLeft;
      const startScrollTop = node.scrollTop;

      const onMove = (moveEvent: PointerEvent) => {
        animateTo(startScrollLeft - (moveEvent.clientX - startX));
        node.scrollTop = Math.max(0, startScrollTop - (moveEvent.clientY - startY));
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp, { once: true });
      return true;
    },
    [animateTo, scrollRef]
  );

  return { animateTo, onWheel, onMiddlePointerDown };
}

function TimelineToolbar({
  currentTime,
  duration,
  frameRate,
  zoomLevel,
  snapMode,
  snapStepLabel,
  markerCount,
  transitionCount,
  audioMuted,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onZoomChange,
  onFitToView,
  onCycleSnapMode,
  onCycleSnapStep,
  onTrimStartAtPlayhead,
  onTrimEndAtPlayhead,
  onToggleAudioMute,
}: {
  currentTime: number;
  duration: number;
  frameRate: number;
  zoomLevel: number;
  snapMode: SnapMode;
  snapStepLabel: string;
  markerCount: number;
  transitionCount: number;
  audioMuted?: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onZoomChange: (zoomLevel: number) => void;
  onFitToView: () => void;
  onCycleSnapMode: () => void;
  onCycleSnapStep: () => void;
  onTrimStartAtPlayhead?: () => void;
  onTrimEndAtPlayhead?: () => void;
  onToggleAudioMute?: () => void;
}) {
  return (
    <div className="nle-toolbar">
      <div className="nle-toolbar__summary">
        <div className="nle-toolbar__title">
          <span className="nle-toolbar__eyebrow"><span className="nle-toolbar__status-dot" /> Timeline Editor</span>
          <strong>Sequence</strong>
        </div>
        <div className="nle-toolbar__readout">
          <span className="nle-toolbar__readout-label">Playhead</span>
          <span className="nle-toolbar__readout-time">{formatFrameTime(currentTime, frameRate)}</span>
        </div>
        <div className="nle-toolbar__stats">
          <span><b>{formatTimeLabel(duration)}</b> duration</span>
          <span><b>{markerCount}</b> markers</span>
          <span><b>{transitionCount}</b> transitions</span>
        </div>
      </div>

      <div className="nle-toolbar__controls">
        <div className="nle-toolbar__group nle-toolbar__group--editing">
        <button type="button" className="nle-chip nle-chip--button" onClick={onCycleSnapMode}>
          Snap {snapMode === "off" ? "Off" : snapMode === "seconds" ? "Sec" : "Frm"}
        </button>
        {snapMode !== "off" ? (
          <button type="button" className="nle-chip nle-chip--button" onClick={onCycleSnapStep}>
            {snapStepLabel}
          </button>
        ) : null}
        <button
          type="button"
          className="nle-chip nle-chip--button"
          onClick={onTrimStartAtPlayhead}
          title="Trim everything before the playhead"
          aria-label="Trim before playhead"
        >
          Trim in
        </button>
        <button
          type="button"
          className="nle-chip nle-chip--button"
          onClick={onTrimEndAtPlayhead}
          title="Trim everything after the playhead"
          aria-label="Trim after playhead"
        >
          Trim out
        </button>
        <button type="button" className="nle-chip nle-chip--button" onClick={onToggleAudioMute}>
          {audioMuted ? "Muted" : "Audio"}
        </button>
        </div>
        <div className="nle-toolbar__group nle-toolbar__group--view">
        <button type="button" className="nle-chip nle-chip--button" onClick={onZoomOut}>
          -
        </button>
        <button type="button" className="nle-chip nle-chip--button" onClick={onResetZoom}>
          100%
        </button>
        <button type="button" className="nle-chip nle-chip--button" onClick={onZoomIn}>
          +
        </button>
        <button type="button" className="nle-chip nle-chip--button" onClick={onFitToView}>
          Fit
        </button>
        </div>
        <div className="nle-zoom">
          <span className="nle-zoom__label">Zoom</span>
          <Slider
            value={[zoomLevel * 100]}
            min={60}
            max={320}
            step={1}
            onValueChange={(value) => onZoomChange((value[0] ?? 100) / 100)}
          />
        </div>
      </div>
    </div>
  );
}

function TimelineRuler({
  duration,
  contentWidth,
  scale,
  frameRate,
  markers,
  currentTime,
  onSeek,
  onSeekFromClientX,
}: {
  duration: number;
  contentWidth: number;
  scale: number;
  frameRate: number;
  markers: TimelineMarker[];
  currentTime: number;
  onSeek: (time: number) => void;
  onSeekFromClientX: (clientX: number) => void;
}) {
  const majorStep = useMemo(() => getMajorStep(scale, frameRate), [frameRate, scale]);
  const minorDivisions = useMemo(
    () => getMinorDivisions(majorStep, scale, frameRate),
    [frameRate, majorStep, scale]
  );
  const ticks = useMemo(() => {
    const result: number[] = [];
    for (let time = 0; time <= duration + majorStep * 0.5; time += majorStep) {
      result.push(Number(time.toFixed(4)));
    }
    return result;
  }, [duration, majorStep]);

  return (
    <div className="nle-ruler timeline-ruler">
      <div className="nle-sidebar nle-sidebar--ruler">
        <span>TC</span>
      </div>
      <div
        className="nle-ruler__lane"
        style={{
          width: contentWidth,
          ["--minor-step" as string]: `${(majorStep / minorDivisions) * scale}px`,
          ["--major-step" as string]: `${majorStep * scale}px`,
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          onSeekFromClientX(event.clientX);
        }}
      >
        {ticks.map((tick) => (
          <button
            key={tick}
            type="button"
            className="nle-ruler__tick"
            style={{ left: tick * scale }}
            onClick={() => onSeek(tick)}
            aria-label={`Seek to ${formatFrameTime(tick, frameRate)}`}
          >
            <span className="nle-ruler__line" />
            <span className="nle-ruler__label">{formatFrameTime(tick, frameRate)}</span>
          </button>
        ))}

        {markers.map((marker) => (
          <button
            key={marker.id}
            type="button"
            className="nle-ruler__marker"
            style={{
              left: clamp(marker.time * scale, 0, contentWidth),
              ["--marker-color" as string]: marker.color ?? "#f59e0b",
            }}
            onClick={() => onSeek(marker.time)}
            title={marker.label ?? formatFrameTime(marker.time, frameRate)}
          />
        ))}

        <div
          className="nle-ruler__play-range"
          style={{
            left: 0,
            width: `${currentTime * scale}px`,
          }}
        />
      </div>
    </div>
  );
}

function TimelineClipBlock({
  clip,
  duration,
  scale,
  scrollRef,
  selected,
  isCurrent,
  isDimmed,
  isPlaying,
  selectedKeyframeId,
  magneticSnapPoints,
  onSelect,
  onMove,
  onResize,
  onKeyframeSelect,
  onKeyframeMove,
  onAddKeyframe,
  snapTimeFn,
}: {
  clip: TimelineClip;
  duration: number;
  scale: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  selected: boolean;
  isCurrent: boolean;
  isDimmed: boolean;
  isPlaying: boolean;
  selectedKeyframeId: string | null;
  magneticSnapPoints: number[];
  onSelect: () => void;
  onMove: (start: number, end: number) => void;
  onResize: (side: "start" | "end", value: number) => void;
  onKeyframeSelect: (id: string | null) => void;
  onKeyframeMove: (keyframeId: string, time: number) => void;
  onAddKeyframe: (time: number) => void;
  snapTimeFn: (time: number) => number;
}) {
  const clipRef = useRef<HTMLDivElement | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const snapLineRef = useRef<HTMLDivElement | null>(null);
  const isDraggingRef = useRef(false);

  const clipLeft = clip.start * scale;
  const clipWidth = Math.max(18, (clip.end - clip.start) * scale);
  const tone = clip.type === "camera" ? "effects" : clip.type === "presentation" ? "presentation" : "video";
  const hasKeyframes = clip.keyframes.length > 0;
  const isTrimmed = clip.start > 0 || clip.end < duration;

  const maybeAutoScroll = useCallback(
    (clientX: number) => {
      const node = scrollRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      const edgeSize = 64;
      let delta = 0;
      if (clientX < rect.left + edgeSize) {
        delta = clientX - (rect.left + edgeSize);
      } else if (clientX > rect.right - edgeSize) {
        delta = clientX - (rect.right - edgeSize);
      }
      if (delta === 0) return;
      node.scrollLeft = clamp(
        node.scrollLeft + delta * 0.7,
        0,
        Math.max(0, node.scrollWidth - node.clientWidth)
      );
    },
    [scrollRef]
  );

  const resolveMagneticTime = useCallback(
    (rawTime: number) =>
      getMagneticTime(rawTime, 14, scale, magneticSnapPoints, (time) => snapTimeFn(time)),
    [magneticSnapPoints, scale, snapTimeFn]
  );

  const handleDrag = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      if ((event.target as HTMLElement).dataset.handle === "resize") return;
      event.preventDefault();
      event.stopPropagation();
      onSelect();

      const el = clipRef.current;
      if (!el) return;

      const startX = event.clientX;
      const start = clip.start;
      const end = clip.end;
      const clipDuration = end - start;
      isDraggingRef.current = true;

      // Visual lift: add dragging class and show ghost
      el.classList.add("is-dragging");
      if (ghostRef.current) ghostRef.current.style.display = "block";

      let lastSnapLeft: number | null = null;

      const onMoveEvent = (moveEvent: PointerEvent) => {
        const deltaPx = moveEvent.clientX - startX;
        const deltaTime = deltaPx / scale;
        const rawStart = Math.max(0, Math.min(duration - clipDuration, start + deltaTime));
        const snappedStart = clamp(resolveMagneticTime(rawStart), 0, duration - clipDuration);
        const snappedDeltaPx = (snappedStart - start) * scale;

        // Apply CSS transform directly to the element (bypasses React)
        el.style.transform = `translateX(${deltaPx}px)`;
        el.style.zIndex = "20";

        // Show magnetic snap indicator
        if (Math.abs(snappedDeltaPx - deltaPx) < 1 && snapLineRef.current) {
          const snapLeft = snappedStart * scale;
          snapLineRef.current.style.display = "block";
          snapLineRef.current.style.left = `${snapLeft}px`;
          if (lastSnapLeft !== snapLeft) {
            lastSnapLeft = snapLeft;
            // Flash the snap line
            snapLineRef.current.style.opacity = "1";
            snapLineRef.current.animate(
              [{ opacity: "1" }, { opacity: "0.6" }, { opacity: "1" }],
              { duration: 300, iterations: 1 }
            );
          }
        } else if (snapLineRef.current) {
          snapLineRef.current.style.display = "none";
          lastSnapLeft = null;
        }

        maybeAutoScroll(moveEvent.clientX);
      };

      const onUpEvent = (upEvent: PointerEvent) => {
        isDraggingRef.current = false;
        window.removeEventListener("pointermove", onMoveEvent);
        window.removeEventListener("pointerup", onUpEvent);

        const deltaPx = upEvent.clientX - startX;
        const deltaTime = deltaPx / scale;
        const rawStart = Math.max(0, Math.min(duration - clipDuration, start + deltaTime));
        const snappedStart = clamp(resolveMagneticTime(rawStart), 0, duration - clipDuration);

        // Reset visual state
        el.style.transform = "";
        el.style.zIndex = "";
        el.classList.remove("is-dragging");
        if (ghostRef.current) ghostRef.current.style.display = "none";
        if (snapLineRef.current) snapLineRef.current.style.display = "none";

        // Commit final position
        onMove(snappedStart, snappedStart + clipDuration);
      };

      window.addEventListener("pointermove", onMoveEvent);
      window.addEventListener("pointerup", onUpEvent, { once: true });
    },
    [clip.end, clip.start, duration, maybeAutoScroll, onMove, onSelect, resolveMagneticTime, scale]
  );

  const handleResize = useCallback(
    (side: "start" | "end", event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      onSelect();

      const el = clipRef.current;
      if (!el) return;

      const startX = event.clientX;
      const startStart = clip.start;
      const startEnd = clip.end;
      isDraggingRef.current = true;
      el.classList.add("is-resizing");

      const onMoveEvent = (moveEvent: PointerEvent) => {
        const deltaPx = moveEvent.clientX - startX;
        const deltaTime = deltaPx / scale;
        let raw: number;
        let visualDelta = 0;
        if (side === "start") {
          raw = Math.max(0, Math.min(startEnd - 0.05, startStart + deltaTime));
          visualDelta = (raw - startStart) * scale;
          el.style.transform = `translateX(${visualDelta}px)`;
          el.style.width = `${(startEnd - raw) * scale}px`;
        } else {
          raw = Math.min(duration, Math.max(startStart + 0.05, startEnd + deltaTime));
          el.style.width = `${(raw - startStart) * scale}px`;
        }
        el.style.zIndex = "20";
        maybeAutoScroll(moveEvent.clientX);
      };

      const onUpEvent = (upEvent: PointerEvent) => {
        isDraggingRef.current = false;
        window.removeEventListener("pointermove", onMoveEvent);
        window.removeEventListener("pointerup", onUpEvent);

        const deltaPx = upEvent.clientX - startX;
        const deltaTime = deltaPx / scale;
        let raw: number;
        if (side === "start") {
          raw = Math.max(0, Math.min(startEnd - 0.05, startStart + deltaTime));
        } else {
          raw = Math.min(duration, Math.max(startStart + 0.05, startEnd + deltaTime));
        }
        const snapped = resolveMagneticTime(raw);

        el.style.transform = "";
        el.style.width = "";
        el.style.zIndex = "";
        el.classList.remove("is-resizing");

        onResize(side, snapped);
      };

      window.addEventListener("pointermove", onMoveEvent);
      window.addEventListener("pointerup", onUpEvent, { once: true });
    },
    [clip.end, clip.start, duration, maybeAutoScroll, onResize, onSelect, resolveMagneticTime, scale]
  );

  const keyframes = clip.keyframes.filter(
    (keyframe): keyframe is TimelineKeyframe =>
      keyframe.type === "zoom" || keyframe.type === "camera"
  );

  return (
    <>
      {/* Ghost element at original position (visible while dragging) */}
      <div
        ref={ghostRef}
        className={[
          "nle-clip",
          `nle-clip--${tone}`,
          "nle-clip--ghost",
        ].filter(Boolean).join(" ")}
        style={{
          left: clipLeft,
          width: clipWidth,
          display: "none",
          position: "absolute",
          top: 4,
          bottom: 4,
        }}
      />
      {/* Magnetic snap indicator line */}
      <div
        ref={snapLineRef}
        className="nle-snap-line"
        style={{ display: "none", position: "absolute", top: 0, bottom: 0 }}
      />
      <div
        ref={clipRef}
        className={[
          "nle-clip",
          `nle-clip--${tone}`,
          selected ? "is-selected" : "",
          isCurrent ? "is-current" : "",
          isPlaying ? "is-playing" : "",
          isDimmed ? "is-dimmed" : "",
          hasKeyframes ? "has-keyframes" : "",
          isTrimmed ? "is-trimmed" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={{ left: clipLeft, width: clipWidth }}
        onPointerDown={handleDrag}
        onDoubleClick={(event) => {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          const relX = event.clientX - rect.left;
          onAddKeyframe(snapTimeFn(clip.start + relX / scale));
        }}
      >
        <div
          data-handle="resize"
          className="nle-clip__handle nle-clip__handle--start"
          onPointerDown={(event) => handleResize("start", event)}
        />
        <div
          data-handle="resize"
          className="nle-clip__handle nle-clip__handle--end"
          onPointerDown={(event) => handleResize("end", event)}
        />

        <div className="nle-clip__body">
          <div className="nle-clip__name">{clip.label || (clip.type === "camera" ? "Camera" : "Screen")}</div>
          <div className="nle-clip__meta">{formatTimeLabel(Math.max(0, clip.end - clip.start))}</div>
        </div>

        {hasKeyframes ? (
          <div className="nle-clip__badge" title={`${keyframes.length} keyframes`}>
            K{keyframes.length}
          </div>
        ) : null}

        {keyframes.map((keyframe) => {
          const left =
            ((keyframe.time - clip.start) / Math.max(0.001, clip.end - clip.start)) * clipWidth;

          return (
            <Keyframe
              key={keyframe.id}
              id={keyframe.id}
              left={left}
              minLeft={0}
              maxLeft={clipWidth}
              selected={selectedKeyframeId === keyframe.id}
              onSelect={() => onKeyframeSelect(keyframe.id)}
              onMove={(nextLeft) => {
                const nextTime =
                  clip.start + (nextLeft / Math.max(1, clipWidth)) * (clip.end - clip.start);
                onKeyframeMove(keyframe.id, snapTimeFn(nextTime));
              }}
            />
          );
        })}
      </div>
    </>
  );
}

function TransitionOverlay({
  transitions,
  scale,
}: {
  transitions: TimelineTransition[];
  scale: number;
}) {
  return (
    <div className="nle-transitions" aria-hidden="true">
      {transitions.map((transition) => (
        <div
          key={transition.id}
          className="nle-transition"
          style={{
            left: `${transition.start * scale}px`,
            width: `${Math.max(16, transition.duration * scale)}px`,
          }}
          title={`${transition.label} ${formatTimeLabel(transition.duration)}`}
        >
          <span>{transition.label}</span>
        </div>
      ))}
    </div>
  );
}

function MarkerOverlay({
  markers,
  scale,
  currentTime,
}: {
  markers: TimelineMarker[];
  scale: number;
  currentTime: number;
}) {
  return (
    <div className="nle-marker-overlay" aria-hidden="true">
      {markers.map((marker) => (
        <div
          key={marker.id}
          className={`nle-marker-overlay__item ${
            Math.abs(marker.time - currentTime) < 0.1 ? "is-active" : ""
          }`}
          style={{
            left: `${marker.time * scale}px`,
            ["--marker-color" as string]: marker.color ?? "#f59e0b",
          }}
        />
      ))}
    </div>
  );
}

function Track({
  lane,
  duration,
  scale,
  viewport,
  scrollRef,
  currentTime,
  isPlaying,
  selectedClipId,
  selectedKeyframeId,
  soloLaneId,
  waveform,
  silenceRanges,
  effectMarkers,
  captionMarkers,
  laneTransitions,
  audioMuted,
  magneticSnapPoints,
  onSelectClip,
  onUpdateClip,
  onAddKeyframe,
  onSelectKeyframe,
  onMoveKeyframe,
  onSeekFromClientX,
  onToggleSolo,
  onToggleAudioMute,
  onTrimStartAtPlayhead,
  onTrimEndAtPlayhead,
  snapTimeFn,
}: {
  lane: LaneModel;
  duration: number;
  scale: number;
  viewport: VirtualViewport;
  scrollRef: RefObject<HTMLDivElement | null>;
  currentTime: number;
  isPlaying: boolean;
  selectedClipId: string | null;
  selectedKeyframeId: string | null;
  soloLaneId: string | null;
  waveform: number[];
  silenceRanges: SilenceRange[];
  effectMarkers: DerivedEffect[];
  captionMarkers: TimelineMarker[];
  laneTransitions: TimelineTransition[];
  audioMuted?: boolean;
  magneticSnapPoints: number[];
  onSelectClip: (clipId: string | null) => void;
  onUpdateClip: (clipId: string, patch: Parameters<typeof updateClip>[2]) => void;
  onAddKeyframe: (clipId: string, time: number) => void;
  onSelectKeyframe: (keyframeId: string | null) => void;
  onMoveKeyframe: (clipId: string, keyframeId: string, time: number) => void;
  onSeekFromClientX: (clientX: number) => void;
  onToggleSolo: (laneId: string | null) => void;
  onToggleAudioMute?: () => void;
  onTrimStartAtPlayhead?: () => void;
  onTrimEndAtPlayhead?: () => void;
  snapTimeFn: (time: number) => number;
}) {
  const isSoloed = soloLaneId == null || soloLaneId === lane.id;
  const hasCurrentClip = lane.clips.some((clip) => currentTime >= clip.start && currentTime <= clip.end);
  const isLaneActive = lane.type === "audio" ? true : hasCurrentClip;
  const visibleClips = useMemo(() => getVisibleClips(lane.clips, viewport, scale), [lane.clips, viewport, scale]);
  const visibleTransitions = useMemo(
    () => getVisibleMarkers(laneTransitions, viewport, scale),
    [laneTransitions, viewport, scale]
  );
  const visibleEffects = useMemo(
    () => getVisibleMarkers(effectMarkers, viewport, scale),
    [effectMarkers, viewport, scale]
  );
  const visibleCaptions = useMemo(
    () =>
      captionMarkers.filter((marker) => {
        const x = marker.time * scale;
        return x >= viewport.left - 240 && x <= viewport.left + viewport.width + 240;
      }),
    [captionMarkers, scale, viewport.left, viewport.width]
  );
  const laneClass = [
    "nle-track",
    `nle-track--${lane.type}`,
    !isSoloed ? "is-dimmed" : "",
    isPlaying && isLaneActive ? "is-playing" : "",
    lane.clips.some((clip) => clip.id === selectedClipId) ? "is-selected" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={laneClass} style={{ ["--track-height" as string]: `${lane.height}px` }}>
      <div className="nle-sidebar" data-track-type={lane.type} data-active={isLaneActive ? "true" : "false"}>
        <div className="nle-sidebar__badge" aria-hidden="true">{lane.badge}</div>
        <div className="nle-sidebar__label-wrap">
          <div className="nle-sidebar__label">{lane.label}</div>
          <div className="nle-sidebar__type">{lane.type === "effects" ? "Motion" : lane.type}</div>
        </div>
        <div className="nle-sidebar__actions">
          {lane.type === "video" ? (
            <>
              <button type="button" className="nle-sidebar__action" onClick={onTrimStartAtPlayhead} title="Trim in at playhead" aria-label="Trim in at playhead">
                I
              </button>
              <button type="button" className="nle-sidebar__action" onClick={onTrimEndAtPlayhead} title="Trim out at playhead" aria-label="Trim out at playhead">
                O
              </button>
            </>
          ) : null}
          {lane.type === "audio" ? (
            <>
              <button type="button" className="nle-sidebar__action" onClick={onToggleAudioMute} title={audioMuted ? "Unmute audio" : "Mute audio"} aria-label={audioMuted ? "Unmute audio" : "Mute audio"}>
                {audioMuted ? "M" : "A"}
              </button>
              <button
                type="button"
                className={`nle-sidebar__action ${soloLaneId === lane.id ? "is-active" : ""}`}
                onClick={() => onToggleSolo(soloLaneId === lane.id ? null : lane.id)}
                title={soloLaneId === lane.id ? "Unsolo track" : "Solo track"}
                aria-label={soloLaneId === lane.id ? "Unsolo track" : "Solo track"}
              >
                S
              </button>
            </>
          ) : null}
          {lane.type === "effects" || lane.type === "captions" || lane.type === "presentation" ? (
            <button
              type="button"
              className={`nle-sidebar__action ${soloLaneId === lane.id ? "is-active" : ""}`}
              onClick={() => onToggleSolo(soloLaneId === lane.id ? null : lane.id)}
            >
              S
            </button>
          ) : null}
        </div>
      </div>

      <div
        className="nle-track__lane"
        style={{ width: duration * scale }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          onSelectClip(null);
          onSelectKeyframe(null);
          onSeekFromClientX(event.clientX);
        }}
      >
        <MarkerOverlay
          markers={visibleCaptions}
          scale={scale}
          currentTime={currentTime}
        />

        {lane.type === "audio" ? (
          <div className="nle-audio" aria-hidden="true">
            {waveform.length ? (
              <TimelineWaveform
                waveform={waveform}
                duration={duration}
                width={duration * scale}
                height={lane.height}
                currentTime={currentTime}
              />
            ) : (
              <div className="nle-track__empty nle-track__empty--compact">Waveform unavailable</div>
            )}

            {silenceRanges.map((range, index) => {
              const left = (range.start / duration) * 100;
              const width = ((range.end - range.start) / duration) * 100;
              if (!Number.isFinite(left) || !Number.isFinite(width) || width <= 0) return null;
              return (
                <div
                  key={`${lane.id}-silence-${index}`}
                  className="nle-audio__silence"
                  style={{ left: `${left}%`, width: `${width}%` }}
                />
              );
            })}
          </div>
        ) : null}

        {lane.type === "video" && visibleTransitions.length ? (
          <TransitionOverlay transitions={visibleTransitions} scale={scale} />
        ) : null}

        {lane.type === "effects" ? (
          <div className="nle-effects" aria-hidden="true">
            {visibleEffects.length ? (
              visibleEffects.map((effect) => (
                <div
                  key={effect.id}
                  className={`nle-effects__chip nle-effects__chip--${effect.type}`}
                  style={{ left: `${effect.start * scale}px` }}
                >
                  {effect.label}
                </div>
              ))
            ) : (
              <div className="nle-track__empty nle-track__empty--compact">No effects</div>
            )}
          </div>
        ) : null}

        {lane.type === "captions" ? (
          <div className="nle-captions" aria-hidden="true">
            {visibleCaptions.length ? (
              visibleCaptions.map((marker) => (
                <div
                  key={marker.id}
                  className="nle-caption"
                  style={{ left: `${marker.time * scale}px` }}
                >
                  {marker.label ?? "Cue"}
                </div>
              ))
            ) : (
              <div className="nle-track__empty nle-track__empty--compact">No captions</div>
            )}
          </div>
        ) : null}

        {visibleClips.map((clip) => (
          <TimelineClipBlock
            key={clip.id}
            clip={clip}
            duration={duration}
            scale={scale}
            scrollRef={scrollRef}
            selected={selectedClipId === clip.id}
            isCurrent={currentTime >= clip.start && currentTime <= clip.end}
            isDimmed={!isSoloed}
            isPlaying={isPlaying && currentTime >= clip.start && currentTime <= clip.end}
            selectedKeyframeId={selectedKeyframeId}
            magneticSnapPoints={magneticSnapPoints.filter((point) => point < clip.start - 0.001 || point > clip.end + 0.001)}
            onSelect={() => onSelectClip(clip.id)}
            onMove={(start, end) => onUpdateClip(clip.id, { start, end })}
            onResize={(side, value) => {
              if (side === "start") onUpdateClip(clip.id, { start: value });
              else onUpdateClip(clip.id, { end: value });
            }}
            onKeyframeSelect={onSelectKeyframe}
            onKeyframeMove={(keyframeId, time) => onMoveKeyframe(clip.id, keyframeId, time)}
            onAddKeyframe={(time) => onAddKeyframe(clip.id, time)}
            snapTimeFn={snapTimeFn}
          />
        ))}

        {visibleClips.length === 0 && lane.clips.length === 0 && (lane.type === "video" || lane.type === "presentation") ? (
          <div className="nle-track__empty">{lane.emptyLabel}</div>
        ) : null}
      </div>
    </div>
  );
}

function TimelineTracks({
  lanes,
  duration,
  scale,
  viewport,
  scrollRef,
  currentTime,
  isPlaying,
  selectedClipId,
  selectedKeyframeId,
  soloLaneId,
  waveform,
  silenceRanges,
  effectMarkers,
  captionMarkers,
  transitionsByLane,
  audioMuted,
  magneticSnapPoints,
  onSelectClip,
  onUpdateClip,
  onAddKeyframe,
  onSelectKeyframe,
  onMoveKeyframe,
  onSeekFromClientX,
  onToggleSolo,
  onToggleAudioMute,
  onTrimStartAtPlayhead,
  onTrimEndAtPlayhead,
  snapTimeFn,
}: {
  lanes: LaneModel[];
  duration: number;
  scale: number;
  viewport: VirtualViewport;
  scrollRef: RefObject<HTMLDivElement | null>;
  currentTime: number;
  isPlaying: boolean;
  selectedClipId: string | null;
  selectedKeyframeId: string | null;
  soloLaneId: string | null;
  waveform: number[];
  silenceRanges: SilenceRange[];
  effectMarkers: DerivedEffect[];
  captionMarkers: TimelineMarker[];
  transitionsByLane: Map<string, TimelineTransition[]>;
  audioMuted?: boolean;
  magneticSnapPoints: number[];
  onSelectClip: (clipId: string | null) => void;
  onUpdateClip: (clipId: string, patch: Parameters<typeof updateClip>[2]) => void;
  onAddKeyframe: (clipId: string, time: number) => void;
  onSelectKeyframe: (keyframeId: string | null) => void;
  onMoveKeyframe: (clipId: string, keyframeId: string, time: number) => void;
  onSeekFromClientX: (clientX: number) => void;
  onToggleSolo: (laneId: string | null) => void;
  onToggleAudioMute?: () => void;
  onTrimStartAtPlayhead?: () => void;
  onTrimEndAtPlayhead?: () => void;
  snapTimeFn: (time: number) => number;
}) {
  const isEmpty =
    lanes.every((lane) => lane.clips.length === 0) &&
    waveform.length === 0 &&
    effectMarkers.length === 0 &&
    captionMarkers.length === 0;

  if (isEmpty) {
    return (
      <div className="nle-empty" style={{ width: duration * scale }}>
        Drop footage to start cutting.
      </div>
    );
  }

  return (
    <div className="nle-tracks" style={{ width: duration * scale }}>
      {lanes.map((lane) => (
        <Track
          key={lane.id}
          lane={lane}
          duration={duration}
          scale={scale}
          viewport={viewport}
          scrollRef={scrollRef}
          currentTime={currentTime}
          isPlaying={isPlaying}
          selectedClipId={selectedClipId}
          selectedKeyframeId={selectedKeyframeId}
          soloLaneId={soloLaneId}
          waveform={waveform}
          silenceRanges={silenceRanges}
          effectMarkers={effectMarkers.filter((effect) => effect.trackId === lane.id)}
          captionMarkers={captionMarkers}
          laneTransitions={transitionsByLane.get(lane.id) ?? []}
          audioMuted={audioMuted}
          magneticSnapPoints={magneticSnapPoints}
          onSelectClip={onSelectClip}
          onUpdateClip={onUpdateClip}
          onAddKeyframe={onAddKeyframe}
          onSelectKeyframe={onSelectKeyframe}
          onMoveKeyframe={onMoveKeyframe}
          onSeekFromClientX={onSeekFromClientX}
          onToggleSolo={onToggleSolo}
          onToggleAudioMute={onToggleAudioMute}
          onTrimStartAtPlayhead={onTrimStartAtPlayhead}
          onTrimEndAtPlayhead={onTrimEndAtPlayhead}
          snapTimeFn={snapTimeFn}
        />
      ))}
    </div>
  );
}

function Playhead({
  left,
  height,
  currentTime,
  frameRate,
  onDrag,
}: {
  left: number;
  height: number;
  currentTime: number;
  frameRate: number;
  onDrag: (clientX: number) => void;
}) {
  return (
    <div
      className="nle-playhead"
      style={{ left, height }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();

        const onMove = (moveEvent: PointerEvent) => onDrag(moveEvent.clientX);
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
        };

        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp, { once: true });
      }}
    >
      <div className="nle-playhead__cap" />
      <div className="nle-playhead__label">{formatFrameTime(currentTime, frameRate)}</div>
    </div>
  );
}

export default function TimelineEditor({
  timeline,
  onTimelineChange,
  onSeek,
  markers = [],
  waveform = [],
  silenceRanges = [],
  frameRate = 60,
  isPlaying = false,
  audioMuted,
  onToggleAudioMute,
  onTrimStartAtPlayhead,
  onTrimEndAtPlayhead,
}: TimelineEditorProps) {
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedKeyframeId, setSelectedKeyframeId] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [snapMode, setSnapMode] = useState<SnapMode>("seconds");
  const [snapStepIndex, setSnapStepIndex] = useState(2);
  const [soloLaneId, setSoloLaneId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const safeTimeline = useMemo(() => sanitizeTimelineState(timeline), [timeline]);
  const safeDuration = Number.isFinite(safeTimeline.duration) ? safeTimeline.duration : 1;
  const scale = useMemo(() => BASE_SCALE * zoomLevel, [zoomLevel]);
  const contentWidth = useMemo(() => Math.max(1, safeDuration * scale), [safeDuration, scale]);
  const snapStep =
    snapMode === "frames" ? 1 / Math.max(1, frameRate) : SNAP_STEPS[snapStepIndex] ?? 0.5;
  const snapStepLabel =
    snapMode === "frames"
      ? `1f @ ${Math.max(1, Math.round(frameRate))}`
      : `${snapStep >= 1 ? snapStep.toFixed(0) : snapStep.toFixed(3)}s`;
  const { animateTo, onWheel, onMiddlePointerDown } = useTimelineScrollController(scrollRef);
  const { viewport, syncViewport } = useTimelineViewport(scrollRef);

  const lanes = useMemo(() => buildTimelineLanes(safeTimeline), [safeTimeline]);
  const transitions = useMemo(() => buildDerivedTransitions(safeTimeline), [safeTimeline]);
  const effects = useMemo(() => buildDerivedEffects(safeTimeline), [safeTimeline]);
  const captionMarkers = useMemo(
    () =>
      markers.map((marker, index) => ({
        ...marker,
        label: marker.label ?? `Marker ${index + 1}`,
      })),
    [markers]
  );
  const transitionsByLane = useMemo(() => {
    const byLane = new Map<string, TimelineTransition[]>();
    for (const transition of transitions) {
      const existing = byLane.get(transition.trackId) ?? [];
      existing.push(transition);
      byLane.set(transition.trackId, existing);
    }
    return byLane;
  }, [transitions]);
  const magneticSnapPoints = useMemo(
    () =>
      [
        0,
        safeTimeline.currentTime,
        ...captionMarkers.map((marker) => marker.time),
        ...transitions.flatMap((transition) => [transition.start, transition.end]),
        ...safeTimeline.clips.flatMap((clip) => [clip.start, clip.end, ...clip.keyframes.map((keyframe) => keyframe.time)]),
      ]
        .filter((value) => Number.isFinite(value))
        .sort((a, b) => a - b),
    [captionMarkers, safeTimeline.clips, safeTimeline.currentTime, transitions]
  );
  const playheadHeight = useMemo(
    () =>
      RULER_HEIGHT +
      lanes.reduce((sum, lane) => sum + lane.height, 0) +
      Math.max(0, lanes.length - 1),
    [lanes]
  );

  const snapTimeFn = useCallback(
    (time: number) => {
      const clamped = clamp(time, 0, safeTimeline.duration);
      if (snapMode === "off" || snapStep <= 0) return clamped;
      return clamp(snapTime(clamped, snapStep), 0, safeTimeline.duration);
    },
    [safeTimeline.duration, snapMode, snapStep]
  );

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

      const snappedTime = snapTimeFn(time);
      const nextKeyframe: TimelineKeyframe =
        clip.type === "camera"
          ? {
              id: makeKeyframeId("camera", snappedTime),
              time: snappedTime,
              type: "camera",
              x: 72,
              y: 65,
              scale: 1,
              visible: true,
              label: "Camera",
            }
          : {
              id: makeKeyframeId("zoom", snappedTime),
              time: snappedTime,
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
        keyframes: [...clip.keyframes, nextKeyframe].sort((a, b) => a.time - b.time),
      });
      setSelectedClipId(clipId);
      setSelectedKeyframeId(nextKeyframe.id);
    },
    [onUpdateClip, safeTimeline.clips, snapTimeFn]
  );

  const onMoveKeyframe = useCallback(
    (clipId: string, keyframeId: string, time: number) => {
      const clip = safeTimeline.clips.find((item) => item.id === clipId);
      if (!clip) return;

      onUpdateClip(clipId, {
        keyframes: clip.keyframes
          .map((keyframe) =>
            keyframe.id === keyframeId ? { ...keyframe, time: snapTimeFn(time) } : keyframe
          )
          .sort((a, b) => a.time - b.time),
      });
    },
    [onUpdateClip, safeTimeline.clips, snapTimeFn]
  );

  const seekAtClientX = useCallback(
    (clientX: number) => {
      const container = scrollRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const localX = clientX - rect.left + container.scrollLeft - SIDEBAR_WIDTH;
      onSeek(snapTimeFn(localX / scale));
    },
    [onSeek, scale, snapTimeFn]
  );

  const setZoom = useCallback(
    (nextZoom: number) => {
      const node = scrollRef.current;
      const clampedZoom = clamp(nextZoom, 0.6, 3.2);
      if (!node) {
        setZoomLevel(clampedZoom);
        return;
      }

      const focusTime = clamp(safeTimeline.currentTime, 0, safeDuration);
      const nextScale = BASE_SCALE * clampedZoom;
      const nextScrollLeft = SIDEBAR_WIDTH + focusTime * nextScale - node.clientWidth * 0.5;

      setZoomLevel(clampedZoom);
      requestAnimationFrame(() => {
        animateTo(nextScrollLeft);
        syncViewport();
      });
    },
    [animateTo, safeDuration, safeTimeline.currentTime, syncViewport]
  );

  const fitTimelineToView = useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    const usableWidth = Math.max(240, node.clientWidth - SIDEBAR_WIDTH - 32);
    setZoom(clamp(usableWidth / Math.max(1, safeDuration * BASE_SCALE), 0.6, 3.2));
  }, [safeDuration, setZoom]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;

    const playheadLeft = SIDEBAR_WIDTH + safeTimeline.currentTime * scale;
    const viewLeft = container.scrollLeft;
    const viewRight = viewLeft + container.clientWidth;
    const buffer = container.clientWidth * 0.18;

    if (playheadLeft < viewLeft + buffer || playheadLeft > viewRight - buffer) {
      animateTo(playheadLeft - container.clientWidth * 0.45);
    }
  }, [animateTo, safeTimeline.currentTime, scale]);

  return (
    <div className="timeline-shell nle-editor">
      <TimelineToolbar
        currentTime={safeTimeline.currentTime}
        duration={safeTimeline.duration}
        frameRate={frameRate}
        zoomLevel={zoomLevel}
        snapMode={snapMode}
        snapStepLabel={snapStepLabel}
        markerCount={captionMarkers.length}
        transitionCount={transitions.length}
        audioMuted={audioMuted}
        onZoomIn={() => setZoom(zoomLevel + 0.2)}
        onZoomOut={() => setZoom(zoomLevel - 0.2)}
        onResetZoom={() => setZoom(1)}
        onZoomChange={setZoom}
        onFitToView={fitTimelineToView}
        onCycleSnapMode={() =>
          setSnapMode((value) => (value === "off" ? "seconds" : value === "seconds" ? "frames" : "off"))
        }
        onCycleSnapStep={() => setSnapStepIndex((value) => (value + 1) % SNAP_STEPS.length)}
        onTrimStartAtPlayhead={onTrimStartAtPlayhead}
        onTrimEndAtPlayhead={onTrimEndAtPlayhead}
        onToggleAudioMute={onToggleAudioMute}
      />

      <div
        ref={scrollRef}
        className="nle-scroll timeline-scroll-container"
        onWheel={(event) => {
          if (event.ctrlKey) {
            event.preventDefault();
            const wheel = event.deltaY !== 0 ? event.deltaY : event.deltaX;
            setZoom(zoomLevel - wheel * 0.0012);
            return;
          }

          onWheel(event);
        }}
        onPointerDown={(event) => {
          onMiddlePointerDown(event);
        }}
      >
        <div className="nle-canvas" style={{ width: SIDEBAR_WIDTH + contentWidth }}>
          <TimelineRuler
            duration={safeTimeline.duration}
            contentWidth={contentWidth}
            scale={scale}
            frameRate={frameRate}
            markers={captionMarkers}
            currentTime={safeTimeline.currentTime}
            onSeek={onSeek}
            onSeekFromClientX={seekAtClientX}
          />

          <TimelineTracks
            lanes={lanes}
            duration={safeTimeline.duration}
            scale={scale}
            viewport={viewport}
            scrollRef={scrollRef}
            currentTime={safeTimeline.currentTime}
            isPlaying={isPlaying}
            selectedClipId={selectedClipId}
            selectedKeyframeId={selectedKeyframeId}
            soloLaneId={soloLaneId}
            waveform={waveform}
            silenceRanges={silenceRanges}
            effectMarkers={effects}
            captionMarkers={captionMarkers}
            transitionsByLane={transitionsByLane}
            audioMuted={audioMuted}
            magneticSnapPoints={magneticSnapPoints}
            onSelectClip={setSelectedClipId}
            onUpdateClip={onUpdateClip}
            onAddKeyframe={onAddKeyframe}
            onSelectKeyframe={setSelectedKeyframeId}
            onMoveKeyframe={onMoveKeyframe}
            onSeekFromClientX={seekAtClientX}
            onToggleSolo={setSoloLaneId}
            onToggleAudioMute={onToggleAudioMute}
            onTrimStartAtPlayhead={onTrimStartAtPlayhead}
            onTrimEndAtPlayhead={onTrimEndAtPlayhead}
            snapTimeFn={snapTimeFn}
          />

          <Playhead
            left={SIDEBAR_WIDTH + snapTimeFn(safeTimeline.currentTime) * scale}
            height={playheadHeight}
            currentTime={safeTimeline.currentTime}
            frameRate={frameRate}
            onDrag={seekAtClientX}
          />
        </div>
      </div>
    </div>
  );
}
