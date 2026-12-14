import { createPortal } from "react-dom";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { Slider } from "@/components/ui/slider";
import { ArrowLeftDoubleIcon, ArrowRightDoubleIcon, AudioWave01Icon, ClosedCaptionIcon, Delete02Icon, Layout01Icon, Tick02Icon, EyeIcon, Film01Icon, Image01Icon, Maximize01Icon, MinusSignIcon, PencilEdit01Icon, PlayIcon, PauseIcon, PlusSignIcon, Radio01Icon, Scissor01Icon, Search01Icon, SquareLock01Icon, SquareUnlock01Icon, Target01Icon, ViewOffIcon, VolumeHighIcon, VolumeMute01Icon, ZoomInAreaIcon } from "hugeicons-react";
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
import { useClipThumbnails } from "./ClipThumbnails";
import { TimelineContextProvider } from "./TimelineContext";
import type { CaptionCue } from "@/lib/captions";
import {
  CAMERA_LAYOUT_OPTIONS,
  cameraLayoutLabel,
  type CameraLayoutKind,
  type CameraLayoutSegment,
} from "@/lib/cameraLayouts";
import {
  RULER_HEIGHT,
  SIDEBAR_WIDTH,
  TIMELINE_COLUMN_GAP,
  TIMELINE_PAD,
  SNAP_STEPS,
  buildDerivedEffects,
  buildDerivedTransitions,
  buildTimelineLanes,
  clamp,
  formatFrameTime,
  formatTimeLabel,
  getMagneticTime,
  getReferenceRulerStep,
  getMinorDivisions,
  getVisibleClips,
  getVisibleMarkers,
  getWheelDelta,
  isClipSelectedInLane,
  getLaneTypeForClipType,
  makeKeyframeId,
  snapTime,
  type LaneModel,
  type SelectedClipRef,
  type SnapMode,
  type VirtualViewport,
  useTimelineViewport,
} from "./timelineCore";

function timelineX(time: number, pixelsPerSecond: number): number {
  return TIMELINE_PAD + clamp(time, 0, Number.MAX_SAFE_INTEGER) * pixelsPerSecond;
}

export interface TimelineMarker {
  id: string;
  time: number;
  color?: string;
  label?: string;
}

/** Data and actions for the Captions lane. */
export interface TimelineCaptionsLane {
  cues: CaptionCue[];
  /** Shown in place of the Generate button while work is in progress. */
  statusLabel?: string | null;
  onGenerate?: () => void;
  /** Open the caption editor, optionally focused on one cue. */
  onOpen?: (cueId?: string) => void;
}

const CaptionLaneContext = createContext<TimelineCaptionsLane | null>(null);

/** Data and actions for the camera Layout lane. */
export interface TimelineCameraLayoutsLane {
  /** Back-to-back segments covering the whole recording. */
  segments: CameraLayoutSegment[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onSetLayout: (id: string, layout: CameraLayoutKind) => void;
  /** Split the segment under the playhead in two. */
  onSplitAtPlayhead: () => void;
  /** Move the cut between segment `index` and `index + 1`. */
  onMoveBoundary: (index: number, time: number) => void;
  /** Called once when a boundary drag ends (for undo grouping/persistence). */
  onMoveBoundaryEnd?: () => void;
  onDelete: (id: string) => void;
  /** Move the playhead (source seconds). */
  onSeek: (time: number) => void;
}

const CameraLayoutLaneContext = createContext<TimelineCameraLayoutsLane | null>(null);

/** Small pictogram of each layout, matching the frame it produces. */
export function CameraLayoutGlyph({ kind, size = 18 }: { kind: CameraLayoutKind; size?: number }) {
  const h = Math.round((size * 12) / 18);
  const stroke = "currentColor";
  return (
    <svg width={size} height={h} viewBox="0 0 18 12" aria-hidden="true" className="nle-layout-glyph">
      <rect x="0.75" y="0.75" width="16.5" height="10.5" rx="2" fill="none" stroke={stroke} strokeWidth="1.3" />
      {kind === "camera-full" ? <rect x="2.5" y="2.5" width="13" height="7" rx="1" fill={stroke} opacity="0.85" /> : null}
      {kind === "split" ? (
        <>
          <rect x="2.5" y="2.5" width="7" height="7" rx="1" fill="none" stroke={stroke} strokeWidth="1.1" />
          <rect x="10.5" y="2.5" width="5" height="7" rx="1" fill={stroke} opacity="0.85" />
        </>
      ) : null}
      {kind === "overlay" ? <circle cx="13" cy="7.5" r="2.2" fill={stroke} opacity="0.9" /> : null}
      {kind === "camera-cutout" ? (
        <>
          <circle cx="12.5" cy="5.2" r="1.6" fill={stroke} opacity="0.9" />
          <path d="M9.6 11.25c0-2.2 1.3-3.6 2.9-3.6s2.9 1.4 2.9 3.6" fill={stroke} opacity="0.9" />
        </>
      ) : null}
    </svg>
  );
}

/**
 * The camera Layout lane: back-to-back layout segments. Click a segment to
 * jump there and pick its layout; drag the cut between two segments to move
 * it; right-click (or the menu) to split at the playhead or delete.
 */
function CameraLayoutBlocks({
  scale,
  laneViewport,
  currentTime,
  isLocked,
  snapTimeFn,
}: {
  scale: number;
  laneViewport: { left: number; width: number };
  currentTime: number;
  isLocked: boolean;
  snapTimeFn: (time: number) => number;
}) {
  const lane = useContext(CameraLayoutLaneContext);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; host: HTMLElement } | null>(null);
  const dragRef = useRef<{ index: number; pointerId: number; startX: number; startTime: number } | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (event.type === "keydown" && (event as KeyboardEvent).key !== "Escape") return;
      setMenu(null);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  if (!lane) return null;
  const segments = lane.segments;
  // The menu is portalled to the editor root: the timeline sits under the
  // preview in the stacking order, so a menu opening upwards from the lane
  // would otherwise be hidden behind it.
  const openMenu = (id: string, anchor: HTMLElement, clientX?: number) => {
    const rect = anchor.getBoundingClientRect();
    const menuHeight = 300;
    const y = rect.top - menuHeight - 6 > 8 ? rect.top - menuHeight - 6 : rect.bottom + 6;
    const host = (anchor.closest(".screenrec-editor") as HTMLElement | null) ?? document.body;
    setMenu({ id, host, x: Math.max(8, Math.min((clientX ?? rect.left) - 8, window.innerWidth - 230)), y });
  };
  const menuSegment = menu ? segments.find((seg) => seg.id === menu.id) ?? null : null;

  return (
    <div className="nle-layouts">
      {segments.map((seg, index) => {
        const left = timelineX(seg.start, scale);
        const right = timelineX(seg.end, scale);
        if (right < laneViewport.left - 40 || left > laneViewport.left + laneViewport.width + 40) return null;
        const width = Math.max(2, right - left);
        const isActive = currentTime >= seg.start && (currentTime < seg.end || index === segments.length - 1);
        const isSelected = lane.selectedId === seg.id;
        const label = cameraLayoutLabel(seg.layout);
        return (
          <button
            key={seg.id}
            type="button"
            className={`nle-layout-seg nle-layout-seg--${seg.layout}${isActive ? " is-active" : ""}${isSelected ? " is-selected" : ""}`}
            style={{ left: left + 1, width: Math.max(2, width - 2) }}
            title={`${label} · ${formatTimeLabel(seg.start)}–${formatTimeLabel(seg.end)}. Click to change, right-click for more.`}
            aria-label={`${label} from ${formatTimeLabel(seg.start)} to ${formatTimeLabel(seg.end)}`}
            aria-pressed={isSelected}
            disabled={isLocked}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              lane.onSelect(seg.id);
              // Jump into the segment unless the playhead is already in it, so
              // the preview shows the layout being edited.
              if (!(currentTime >= seg.start && currentTime < seg.end)) lane.onSeek(seg.start + Math.min(0.6, (seg.end - seg.start) / 2));
              openMenu(seg.id, event.currentTarget, event.clientX);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              lane.onSelect(seg.id);
              openMenu(seg.id, event.currentTarget, event.clientX);
            }}
          >
            {width >= 22 ? <CameraLayoutGlyph kind={seg.layout} /> : null}
            {width >= 96 ? <span>{label}</span> : null}
          </button>
        );
      })}

      {segments.slice(0, -1).map((seg, index) => {
        const x = timelineX(seg.end, scale);
        if (x < laneViewport.left - 20 || x > laneViewport.left + laneViewport.width + 20) return null;
        return (
          <div
            key={`cut-${seg.id}`}
            className="nle-layout-cut"
            style={{ left: x - 5 }}
            role="separator"
            aria-orientation="vertical"
            aria-label={`Layout change at ${formatTimeLabel(seg.end)}. Drag to move.`}
            title="Drag to move this layout change"
            onPointerDown={(event) => {
              if (isLocked || event.button !== 0) return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              dragRef.current = { index, pointerId: event.pointerId, startX: event.clientX, startTime: seg.end };
              setMenu(null);
            }}
            onPointerMove={(event) => {
              const drag = dragRef.current;
              if (!drag || drag.pointerId !== event.pointerId) return;
              const time = drag.startTime + (event.clientX - drag.startX) / scale;
              lane.onMoveBoundary(drag.index, snapTimeFn(Math.max(0, time)));
            }}
            onPointerUp={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
              if (dragRef.current) lane.onMoveBoundaryEnd?.();
              dragRef.current = null;
            }}
            onPointerCancel={() => {
              if (dragRef.current) lane.onMoveBoundaryEnd?.();
              dragRef.current = null;
            }}
          />
        );
      })}

      {menu && menuSegment ? createPortal(
        <div
          className="nle-layout-menu"
          role="menu"
          aria-label="Camera layout"
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {CAMERA_LAYOUT_OPTIONS.map((option) => (
            <button
              key={option.kind}
              type="button"
              role="menuitemradio"
              aria-checked={menuSegment.layout === option.kind}
              className={menuSegment.layout === option.kind ? "is-current" : undefined}
              onClick={() => {
                lane.onSetLayout(menuSegment.id, option.kind);
                setMenu(null);
              }}
            >
              <CameraLayoutGlyph kind={option.kind} />
              <span>{option.label}</span>
              {menuSegment.layout === option.kind ? <Tick02Icon size={14} className="nle-layout-menu__tick" /> : null}
            </button>
          ))}
          <div className="nle-layout-menu__sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              lane.onSplitAtPlayhead();
              setMenu(null);
            }}
          >
            <Scissor01Icon size={14} />
            <span>Split at playhead</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={segments.length <= 1}
            onClick={() => {
              lane.onDelete(menuSegment.id);
              setMenu(null);
            }}
          >
            <Delete02Icon size={14} />
            <span>Delete segment</span>
          </button>
        </div>,
        menu.host
      ) : null}
    </div>
  );
}

interface TimelineEditorProps {
  /** Caption cues and actions for the Captions lane. */
  captions?: TimelineCaptionsLane;
  /** Segments and actions for the camera Layout lane (shown with a camera). */
  cameraLayouts?: TimelineCameraLayoutsLane;
  timeline: TimelineState;
  onTimelineChange: (timeline: TimelineState) => void;
  onSeek: (time: number) => void;
  markers?: TimelineMarker[];
  waveform?: number[];
  silenceRanges?: SilenceRange[];
  frameRate?: number;
  isPlaying?: boolean;
  onTogglePlay?: () => void;
  audioMuted?: boolean;
  onToggleAudioMute?: () => void;
  onTrimStartAtPlayhead?: () => void;
  onTrimEndAtPlayhead?: () => void;
  clipLabel?: string;
}

type DerivedEffect = ReturnType<typeof buildDerivedEffects>[number];

interface ZoomTimelineMarker {
  clip: TimelineClip;
  keyframe: TimelineKeyframe;
}

function useTimelineScrollController(scrollRef: RefObject<HTMLDivElement | null>) {
  const scrollAnimationRef = useRef<number | null>(null);
  const scrollTargetRef = useRef<number | null>(null);
  const wheelVelocityRef = useRef(0);
  const wheelAnimationRef = useRef<number | null>(null);

  const animateTo = useCallback(
    (nextScrollLeft: number) => {
      const node = scrollRef.current;
      if (!node) return;
      const maxScrollLeft = Math.max(0, node.scrollWidth - node.clientWidth);
      scrollTargetRef.current = clamp(nextScrollLeft, 0, maxScrollLeft);

      if (scrollAnimationRef.current !== null) return;
      const step = () => {
        const target = scrollTargetRef.current;
        if (!node || target === null) {
          scrollAnimationRef.current = null;
          return;
        }

        const distance = target - node.scrollLeft;
        if (Math.abs(distance) < 0.5) {
          node.scrollLeft = target;
          scrollTargetRef.current = null;
          scrollAnimationRef.current = null;
          return;
        }

        // Critically damped enough to feel soft, while still tracking a drag.
        node.scrollLeft += distance * 0.24;
        scrollAnimationRef.current = requestAnimationFrame(step);
      };
      scrollAnimationRef.current = requestAnimationFrame(step);
    },
    [scrollRef]
  );

  const onWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      const node = scrollRef.current;
      if (!node || event.ctrlKey) return;
      event.preventDefault();

      // A new wheel gesture owns the viewport. Do not let an older follow
      // animation fight the user's direction.
      scrollTargetRef.current = null;
      if (scrollAnimationRef.current !== null) {
        cancelAnimationFrame(scrollAnimationRef.current);
        scrollAnimationRef.current = null;
      }

      // Keep the browser's trackpad momentum even though the native scroll is
      // prevented so Ctrl+wheel can remain reserved for zooming.
      wheelVelocityRef.current += getWheelDelta(event);
      if (wheelAnimationRef.current !== null) return;

      const step = () => {
        const velocity = wheelVelocityRef.current;
        if (Math.abs(velocity) < 0.2) {
          wheelVelocityRef.current = 0;
          wheelAnimationRef.current = null;
          return;
        }
        const maxScrollLeft = Math.max(0, node.scrollWidth - node.clientWidth);
        node.scrollLeft = clamp(node.scrollLeft + velocity, 0, maxScrollLeft);
        wheelVelocityRef.current *= 0.86;
        wheelAnimationRef.current = requestAnimationFrame(step);
      };
      wheelAnimationRef.current = requestAnimationFrame(step);
    },
    [scrollRef]
  );

  const onMiddlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 1) return false;
      const node = scrollRef.current;
      if (!node) return false;

      event.preventDefault();
      scrollTargetRef.current = null;
      wheelVelocityRef.current = 0;
      if (scrollAnimationRef.current !== null) {
        cancelAnimationFrame(scrollAnimationRef.current);
        scrollAnimationRef.current = null;
      }
      if (wheelAnimationRef.current !== null) {
        cancelAnimationFrame(wheelAnimationRef.current);
        wheelAnimationRef.current = null;
      }
      const startX = event.clientX;
      const startY = event.clientY;
      const startScrollLeft = node.scrollLeft;
      const startScrollTop = node.scrollTop;

      const onMove = (moveEvent: PointerEvent) => {
        const maxScrollLeft = Math.max(0, node.scrollWidth - node.clientWidth);
        node.scrollLeft = clamp(
          startScrollLeft - (moveEvent.clientX - startX),
          0,
          maxScrollLeft
        );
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
    [scrollRef]
  );

  useEffect(() => () => {
    if (scrollAnimationRef.current !== null) cancelAnimationFrame(scrollAnimationRef.current);
    if (wheelAnimationRef.current !== null) cancelAnimationFrame(wheelAnimationRef.current);
  }, []);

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
  onSeek,
  hasSelection,
  onZoomToSelection,
  isPlaying,
  onTogglePlay,
  onAddZoom,
  canAddZoom,
  hasSelectedKeyframe,
  onDeleteSelectedKeyframe,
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
  isPlaying?: boolean;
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
  onTogglePlay?: () => void;
  onAddZoom: () => void;
  canAddZoom: boolean;
  hasSelectedKeyframe: boolean;
  onDeleteSelectedKeyframe: () => void;
  onSeek: (time: number) => void;
  hasSelection: boolean;
  onZoomToSelection: () => void;
}) {
  return (
    <div className="nle-toolbar">
      <div className="nle-toolbar__summary">
        <button type="button" className="nle-icon-button nle-toolbar__step" onClick={() => onSeek(0)} title="Go to start" aria-label="Go to start">
          <ArrowLeftDoubleIcon size={14} />
        </button>
        <button
          type="button"
          className="nle-toolbar__play"
          onClick={onTogglePlay}
          title={isPlaying ? "Pause" : "Play"}
          aria-label={isPlaying ? "Pause" : "Play"}
        >
          {isPlaying ? <PauseIcon className="h-4 w-4" /> : <PlayIcon className="h-4 w-4 fill-current" />}
        </button>
        <button type="button" className="nle-icon-button nle-toolbar__step" onClick={() => onSeek(duration)} title="Go to end" aria-label="Go to end">
          <ArrowRightDoubleIcon size={14} />
        </button>

        <div className="nle-toolbar__readout nle-toolbar__readout--pill" aria-label="Current and total time">
          <span className="nle-toolbar__readout-time">{formatFrameTime(currentTime, frameRate)}</span>
          <span className="nle-toolbar__readout-divider">/</span>
          <span className="nle-toolbar__readout-duration">{formatFrameTime(duration, frameRate)}</span>
        </div>

      </div>

      <div className="nle-toolbar__controls">
        <div className="nle-toolbar__group nle-toolbar__group--editing" aria-label="Editing tools">
          <button type="button" className="nle-chip nle-chip--button" disabled title="Source clip splitting is not supported by this timeline yet" aria-label="Split clip unavailable">
            <Scissor01Icon size={14} />
            Split
          </button>
          <button type="button" className="nle-chip nle-chip--button" onClick={onTrimStartAtPlayhead} title="Trim everything before the playhead" aria-label="Trim before playhead">
            <ArrowLeftDoubleIcon size={13} /> Trim in
          </button>
          <button type="button" className="nle-chip nle-chip--button" onClick={onTrimEndAtPlayhead} title="Trim everything after the playhead" aria-label="Trim after playhead">
            <ArrowRightDoubleIcon size={13} /> Trim out
          </button>
          <button type="button" className="nle-chip nle-chip--button" onClick={onAddZoom} disabled={!canAddZoom} title="Add a zoom keyframe at the playhead" aria-label="Add zoom at playhead">
            <ZoomInAreaIcon size={14} /> Zoom
          </button>
          {hasSelection ? (
            <button type="button" className="nle-chip nle-chip--button nle-chip--delete" onClick={onDeleteSelectedKeyframe} disabled={!hasSelectedKeyframe} title={hasSelectedKeyframe ? "Delete selected keyframe" : "Deleting source clips is not available yet"} aria-label={hasSelectedKeyframe ? "Delete selected keyframe" : "Delete unavailable for this selection"}>
              <Delete02Icon size={14} /> Delete
            </button>
          ) : null}
        </div>

        <span className="nle-toolbar__divider" aria-hidden="true" />

        <span className="nle-toolbar__spacer" aria-hidden="true" />

        <button
          type="button"
          className={`nle-chip nle-chip--button nle-chip--snap${snapMode !== "off" ? " is-active" : ""}`}
          data-snap={snapMode}
          onClick={onCycleSnapMode}
          onContextMenu={(event) => { event.preventDefault(); onCycleSnapStep(); }}
          title={`Snap ${snapMode === "off" ? "off" : "on"} · ${snapStepLabel}. Click to toggle, right-click to change increment.`}
          aria-label={`Snap ${snapMode === "off" ? "off" : "on"}; increment ${snapStepLabel}`}
          aria-pressed={snapMode !== "off"}
        >
          Snap
        </button>

        <div className="nle-toolbar__group nle-toolbar__group--view" aria-label="Timeline zoom controls">
          <button type="button" className="nle-icon-button" onClick={onZoomOut} title="Zoom out" aria-label="Zoom out">
            <MinusSignIcon size={13} strokeWidth={2.4} />
          </button>
          <div className="nle-zoom nle-zoom--inline" title={`Zoom ${Math.round(zoomLevel * 100)}%`}>
            <Slider
              value={[zoomLevel * 100]}
              min={25}
              max={4000}
              step={1}
              onValueChange={(value) => onZoomChange((value[0] ?? 100) / 100)}
            />
          </div>
          <button type="button" className="nle-icon-button" onClick={onZoomIn} title="Zoom in" aria-label="Zoom in">
            <PlusSignIcon size={13} strokeWidth={2.4} />
          </button>
          <button type="button" className="nle-icon-button nle-icon-button--secondary" onClick={onFitToView} title="Fit timeline to view" aria-label="Fit timeline to view">
            <Maximize01Icon size={13} />
          </button>
          {hasSelection ? (
            <button type="button" className="nle-icon-button nle-icon-button--secondary" onClick={onZoomToSelection} title="Zoom to selection" aria-label="Zoom to selection">
              <Target01Icon size={13} />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function TimelineRuler({
  duration,
  contentWidth,
  scale,
  viewportLeft,
  frameRate,
  markers,
  currentTime,
  onSeek,
  onSeekFromClientX,
}: {
  duration: number;
  contentWidth: number;
  scale: number;
  viewportLeft: number;
  frameRate: number;
  markers: TimelineMarker[];
  currentTime: number;
  onSeek: (time: number) => void;
  onSeekFromClientX: (clientX: number) => void;
}) {
  const formatRulerLabel = (time: number, step: number) => {
    const hours = Math.floor(time / 3600);
    const minutes = Math.floor(time / 60);
    const seconds = time % 60;
    const precision = step >= 1 ? 0 : Math.min(3, Math.max(1, (String(step).split(".")[1] ?? "").length));
    const renderedSeconds = precision === 0
      ? String(Math.floor(seconds + 0.0001)).padStart(2, "0")
      : seconds.toFixed(precision).replace(/0+$/, "").replace(/\.$/, "").padStart(2, "0");
    if (hours > 0) return `${hours}:${String(minutes % 60).padStart(2, "0")}:${renderedSeconds}`;
    return `${minutes}:${renderedSeconds}`;
  };
  const majorStep = useMemo(() => getReferenceRulerStep(scale, duration), [duration, scale]);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const minorDivisions = useMemo(
    () => getMinorDivisions(majorStep, scale, frameRate),
    [frameRate, majorStep, scale]
  );
  const minorTicks = useMemo(() => {
    const result: number[] = [];
    const minorStep = majorStep / minorDivisions;
    for (let time = minorStep; time < duration; time += minorStep) {
      if (Math.abs(time / majorStep - Math.round(time / majorStep)) > 0.0001) {
        result.push(Number(time.toFixed(4)));
      }
    }
    return result;
  }, [duration, majorStep, minorDivisions]);
  const ticks = useMemo(() => {
    const result: number[] = [];
    for (let time = 0; time <= duration; time += majorStep) {
      result.push(Number(time.toFixed(4)));
    }
    if (result.length === 0 || Math.abs(result[result.length - 1] - duration) > 0.0001) result.push(duration);
    return result;
  }, [duration, majorStep]);
  const labeledTicks = useMemo(() => {
    const result = new Set<number>();
    const seenLabels = new Set<string>();
    let previousRight = -Infinity;
    ticks.forEach((tick, index) => {
      const label = formatRulerLabel(tick, majorStep);
      if (seenLabels.has(label)) return;
      const labelWidth = label.length * 6;
      const isEnd = Math.abs(tick - duration) < 0.0001;
      const left = isEnd ? timelineX(tick, scale) - 4 - labelWidth : timelineX(tick, scale) + 4;
      const right = left + labelWidth;
      const nextTick = ticks[index + 1];
      const overlapsNext = nextTick !== undefined && right > timelineX(nextTick, scale) - 4;
      const outsideRuler = left < 0 || right > contentWidth;
      const hiddenByStickyHeader = left < viewportLeft;
      if (left < previousRight + 2 || overlapsNext || outsideRuler || hiddenByStickyHeader) return;
      result.add(tick);
      seenLabels.add(label);
      previousRight = right;
    });
    return result;
  }, [contentWidth, duration, majorStep, scale, ticks, viewportLeft]);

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
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setHoverTime(clamp((event.clientX - rect.left - TIMELINE_PAD) / scale, 0, duration));
        }}
        onPointerLeave={() => setHoverTime(null)}
      >
        {hoverTime !== null ? (
          <div
            className="nle-ruler__hover-time"
            style={{ left: `${timelineX(hoverTime, scale)}px` }}
            aria-hidden="true"
          >
            {formatFrameTime(hoverTime, frameRate)}
          </div>
        ) : null}
        {minorTicks.map((tick) => (
          <span key={tick} className="nle-ruler__minor-tick" style={{ left: timelineX(tick, scale) }} aria-hidden="true" />
        ))}
        {ticks.map((tick) => (
          <button
            key={tick}
            type="button"
            className="nle-ruler__tick"
            style={{ left: timelineX(tick, scale) }}
            onClick={() => onSeek(tick)}
            aria-label={`Seek to ${formatFrameTime(tick, frameRate)}`}
          >
            <span className="nle-ruler__line" />
            {labeledTicks.has(tick) ? (
              <span className={`nle-ruler__label${Math.abs(tick - duration) < 0.0001 ? " is-end" : ""}`}>
                {formatRulerLabel(tick, majorStep)}
              </span>
            ) : null}
          </button>
        ))}

        {markers.map((marker) => (
          <button
            key={marker.id}
            type="button"
            className="nle-ruler__marker"
            style={{
              left: clamp(timelineX(marker.time, scale), 0, contentWidth),
              ["--marker-color" as string]: marker.color ?? "var(--accent)",
            }}
            onClick={() => onSeek(marker.time)}
            title={marker.label ?? formatFrameTime(marker.time, frameRate)}
            aria-label={marker.label ?? `Marker at ${formatFrameTime(marker.time, frameRate)}`}
          />
        ))}

        <div
          className="nle-ruler__playhead-bubble"
          style={{ transform: `translateX(${timelineX(currentTime, scale)}px)` }}
          aria-hidden="true"
        >
          {formatFrameTime(currentTime, frameRate)}
        </div>
      </div>
    </div>
  );
}

function TimelineOverview({
  duration,
  scale,
  currentTime,
  clips,
  markers,
  scrollRef,
  onSeek,
  onCenter,
}: {
  duration: number;
  scale: number;
  currentTime: number;
  clips: TimelineClip[];
  markers: TimelineMarker[];
  scrollRef: RefObject<HTMLDivElement | null>;
  onSeek: (time: number) => void;
  onCenter: (time: number) => void;
}) {
  const overviewRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ left: 0, width: 1 });
  const contentWidth = Math.max(1, duration * scale);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const sync = () => {
      const usableWidth = Math.max(1, node.clientWidth - SIDEBAR_WIDTH);
      setViewport({
        left: clamp(node.scrollLeft / contentWidth, 0, 1),
        width: clamp(usableWidth / contentWidth, 0.025, 1),
      });
    };
    sync();
    node.addEventListener("scroll", sync, { passive: true });
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    return () => {
      node.removeEventListener("scroll", sync);
      observer.disconnect();
    };
  }, [contentWidth, scrollRef]);

  const seekFromClientX = useCallback(
    (clientX: number, center = false) => {
      const node = overviewRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      const time = clamp(((clientX - rect.left) / rect.width) * duration, 0, duration);
      if (center) onCenter(time);
      else onSeek(time);
    },
    [duration, onCenter, onSeek]
  );

  return (
    <div className="nle-overview" aria-label="Timeline overview">
      <div className="nle-overview__label">Overview</div>
      <div
        ref={overviewRef}
        className="nle-overview__track"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          seekFromClientX(event.clientX, true);
        }}
        onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          seekFromClientX(event.clientX, true);
        }}
      >
        {clips.map((clip) => (
          <span
            key={clip.id}
            className={`nle-overview__clip nle-overview__clip--${clip.type === "camera" ? "effects" : clip.type === "presentation" ? "presentation" : "video"}`}
            style={{ left: `${(clip.start / duration) * 100}%`, width: `${((clip.end - clip.start) / duration) * 100}%` }}
          />
        ))}
        {markers.map((marker) => (
          <span
            key={marker.id}
            className="nle-overview__marker"
            style={{ left: `${(marker.time / duration) * 100}%`, ["--marker-color" as string]: marker.color ?? "var(--accent)" }}
          />
        ))}
        <span className="nle-overview__playhead" style={{ left: `${(currentTime / duration) * 100}%` }} />
        <span
          className="nle-overview__viewport"
          style={{ left: `${viewport.left * 100}%`, width: `${viewport.width * 100}%` }}
          aria-hidden="true"
        />
      </div>
      <span className="nle-overview__time">{formatTimeLabel(currentTime)} / {formatTimeLabel(duration)}</span>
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
  isLocked,
  isPlaying,
  selectedKeyframeId,
  hideZoomKeyframes = false,
  magneticSnapPoints,
  onSelect,
  onMove,
  onResize,
  onKeyframeSelect,
  onKeyframeMove,
  onAddKeyframe,
  snapTimeFn,
  displayLabel,
}: {
  clip: TimelineClip;
  duration: number;
  scale: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  selected: boolean;
  isCurrent: boolean;
  isDimmed: boolean;
  isLocked: boolean;
  isPlaying: boolean;
  selectedKeyframeId: string | null;
  hideZoomKeyframes?: boolean;
  magneticSnapPoints: number[];
  onSelect: () => void;
  onMove: (start: number, end: number) => void;
  onResize: (side: "start" | "end", value: number) => void;
  onKeyframeSelect: (id: string | null) => void;
  onKeyframeMove: (keyframeId: string, time: number) => void;
  onAddKeyframe: (time: number) => void;
  snapTimeFn: (time: number) => number;
  displayLabel?: string;
}) {
  const clipRef = useRef<HTMLDivElement | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const snapLineRef = useRef<HTMLDivElement | null>(null);
  const isDraggingRef = useRef(false);

  const clipLeft = timelineX(clip.start, scale);
  const clipWidth = Math.max(0, timelineX(clip.end, scale) - clipLeft);
  const tone = clip.type === "camera" ? "effects" : clip.type === "presentation" ? "presentation" : "video";
  const visibleKeyframes = clip.keyframes.filter((keyframe) => !(hideZoomKeyframes && keyframe.type === "zoom"));
  const hasKeyframes = visibleKeyframes.length > 0;
  const isTrimmed = clip.start > 0 || clip.end < duration;
  const thumbnails = useClipThumbnails(clip.src, clip.start, clip.end, clipWidth);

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
      if (isLocked) return;
      if ((event.target as HTMLElement).dataset.handle === "resize") return;
      event.preventDefault();
      event.stopPropagation();
      const el = clipRef.current;
      if (!el) return;

      const startX = event.clientX;
      const start = clip.start;
      const end = clip.end;
      const clipDuration = end - start;
      isDraggingRef.current = true;

      // These DOM-owned flags survive the selection render below. React does
      // not receive them as props, so it cannot remove them mid-gesture.
      el.dataset.dragging = "true";
      el.classList.add("is-dragging");

      // Select after the gesture has claimed the element. The selection
      // render is then harmless: the live drag position stays in a CSS var
      // owned by this pointer gesture instead of React's style prop.
      onSelect();

      // Visual lift: show the original-position ghost.
      if (ghostRef.current) ghostRef.current.style.display = "block";

      let lastSnapLeft: number | null = null;

      const onMoveEvent = (moveEvent: PointerEvent) => {
        const deltaPx = moveEvent.clientX - startX;
        const deltaTime = deltaPx / scale;
        const rawStart = Math.max(0, Math.min(duration - clipDuration, start + deltaTime));
        const snappedStart = clamp(resolveMagneticTime(rawStart), 0, duration - clipDuration);
        const snappedDeltaPx = (snappedStart - start) * scale;

        // Keep the hot path outside React. CSS owns the composited transform
        // while the pointer gesture owns the variable value.
        el.style.setProperty("--drag-x", `${deltaPx}px`);
        el.style.setProperty("--drag-scale", "1.02");
        el.style.zIndex = "20";

        // Show magnetic snap indicator
        if (Math.abs(snappedDeltaPx - deltaPx) < 1 && snapLineRef.current) {
          const snapLeft = timelineX(snappedStart, scale);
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
        el.style.removeProperty("--drag-x");
        el.style.removeProperty("--drag-scale");
        el.style.zIndex = "";
        el.removeAttribute("data-dragging");
        el.classList.remove("is-dragging");
        if (ghostRef.current) ghostRef.current.style.display = "none";
        if (snapLineRef.current) snapLineRef.current.style.display = "none";

        // Commit final position
        onMove(snappedStart, snappedStart + clipDuration);
      };

      window.addEventListener("pointermove", onMoveEvent);
      window.addEventListener("pointerup", onUpEvent, { once: true });
    },
    [clip.end, clip.start, duration, isLocked, maybeAutoScroll, onMove, onSelect, resolveMagneticTime, scale]
  );

  const handleResize = useCallback(
    (side: "start" | "end", event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      if (isLocked) return;
      event.preventDefault();
      event.stopPropagation();
      onSelect();

      const el = clipRef.current;
      if (!el) return;

      const startX = event.clientX;
      const startStart = clip.start;
      const startEnd = clip.end;
      isDraggingRef.current = true;
      el.dataset.resizing = "true";
      el.classList.add("is-resizing");

      const onMoveEvent = (moveEvent: PointerEvent) => {
        const deltaPx = moveEvent.clientX - startX;
        const deltaTime = deltaPx / scale;
        let raw: number;
        let visualDelta = 0;
        if (side === "start") {
          raw = Math.max(0, Math.min(startEnd - 0.05, startStart + deltaTime));
          visualDelta = (raw - startStart) * scale;
          el.style.setProperty("--drag-x", `${visualDelta}px`);
          el.style.setProperty("--drag-scale", "1");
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

        el.style.removeProperty("--drag-x");
        el.style.removeProperty("--drag-scale");
        el.style.width = "";
        el.style.zIndex = "";
        el.removeAttribute("data-resizing");
        el.classList.remove("is-resizing");

        onResize(side, snapped);
      };

      window.addEventListener("pointermove", onMoveEvent);
      window.addEventListener("pointerup", onUpEvent, { once: true });
    },
    [clip.end, clip.start, duration, isLocked, maybeAutoScroll, onResize, onSelect, resolveMagneticTime, scale]
  );

  const keyframes = visibleKeyframes.filter(
    (keyframe): keyframe is TimelineKeyframe => keyframe.type === "zoom" || keyframe.type === "camera"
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
          "nle-clip--interactive",
          `nle-clip--${tone}`,
          thumbnails.length ? "has-thumbnails" : "",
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
        {thumbnails.length ? (
          <div className="nle-clip__thumbs" aria-hidden="true">
            {thumbnails.map((frame, index) => (
              <img
                key={`${frame.slice(-24)}-${index}`}
                src={frame}
                alt=""
                draggable={false}
                style={{ ["--thumb-index" as string]: index }}
              />
            ))}
          </div>
        ) : null}
        {thumbnails.length ? <div className="nle-clip__scrim" aria-hidden="true" /> : null}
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
          <div className="nle-clip__name">{displayLabel || clip.label || (clip.type === "camera" ? "Camera" : "Screen")}</div>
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
            left: `${timelineX(transition.start, scale)}px`,
            width: `${Math.max(0, timelineX(transition.end, scale) - timelineX(transition.start, scale))}px`,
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
            left: `${timelineX(marker.time, scale)}px`,
            ["--marker-color" as string]: marker.color ?? "var(--accent)",
          }}
          title={marker.label ?? formatFrameTime(marker.time, 60)}
        />
      ))}
    </div>
  );
}

function ZoomEventBlock({
  marker,
  scale,
  selected,
  locked,
  onSelectClip,
  onSelectKeyframe,
  onMove,
  snapTimeFn,
  width,
  left,
}: {
  marker: ZoomTimelineMarker;
  scale: number;
  selected: boolean;
  locked: boolean;
  onSelectClip: () => void;
  onSelectKeyframe: () => void;
  onMove: (time: number) => void;
  snapTimeFn: (time: number) => number;
  width: number;
  left: number;
}) {
  const pointerRef = useRef<{ pointerId: number; clientX: number; time: number } | null>(null);
  const { clip, keyframe } = marker;
  const zoom = keyframe.zoom ?? keyframe.scale ?? 1;
  const label =
    keyframe.source === "click" && keyframe.label !== "Manual"
      ? "Click"
      : keyframe.source === "dwell"
        ? "Hover"
        : keyframe.label === "Manual"
          ? "Zoom"
          : keyframe.label || "Zoom";

  return (
    <button
      type="button"
      className={`nle-zoom-event${selected ? " is-selected" : ""}`}
      style={{ left: `${left}px`, width: `${width}px`, top: "8px", height: "14px" }}
      title={`${label} zoom · ${zoom.toFixed(2)}× · ${formatTimeLabel(keyframe.time)}`}
      aria-label={`${label} zoom ${zoom.toFixed(2)} times at ${formatTimeLabel(keyframe.time)}`}
      aria-pressed={selected}
      onPointerDown={(event) => {
        if (event.button !== 0 || locked) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        pointerRef.current = { pointerId: event.pointerId, clientX: event.clientX, time: keyframe.time };
        onSelectClip();
        onSelectKeyframe();
      }}
      onPointerMove={(event) => {
        const pointer = pointerRef.current;
        if (!pointer || pointer.pointerId !== event.pointerId || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const rawTime = pointer.time + (event.clientX - pointer.clientX) / scale;
        onMove(snapTimeFn(clamp(rawTime, clip.start, clip.end)));
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        pointerRef.current = null;
      }}
      onPointerCancel={() => { pointerRef.current = null; }}
      onClick={() => { onSelectClip(); onSelectKeyframe(); }}
    >
      {width >= 90 ? <><Search01Icon size={11} strokeWidth={2} /><strong>{zoom.toFixed(2)}×</strong><span>{label}</span></> : width >= 40 ? <strong>{zoom.toFixed(2)}×</strong> : null}
    </button>
  );
}

function TimelineLaneIcon({ type }: { type: LaneModel["type"] }) {
  const iconProps = { size: 13, strokeWidth: 1.8 };
  switch (type) {
    case "zoom": return <Search01Icon {...iconProps} />;
    case "video": return <Film01Icon {...iconProps} />;
    case "audio": return <AudioWave01Icon {...iconProps} />;
    case "effects":
    case "presentation": return <Image01Icon {...iconProps} />;
    case "captions": return <ClosedCaptionIcon {...iconProps} />;
    case "layouts": return <Layout01Icon {...iconProps} />;
  }
}

/**
 * Caption cues as blocks spanning their time range. Click to jump the
 * playhead to a cue, double-click to edit it. With no cues the lane offers
 * "Generate captions" (or shows progress while that runs).
 */
function CaptionCueBlocks({
  scale,
  laneViewport,
  viewportLeft,
  currentTime,
  onSeekFromClientX,
}: {
  scale: number;
  laneViewport: { left: number; width: number };
  viewportLeft: number;
  currentTime: number;
  onSeekFromClientX: (clientX: number) => void;
}) {
  const lane = useContext(CaptionLaneContext);
  const cues = lane?.cues ?? [];
  const visible = useMemo(
    () =>
      cues.filter((cue) => {
        const left = timelineX(cue.start, scale);
        const right = timelineX(cue.end, scale);
        return right >= laneViewport.left - 40 && left <= laneViewport.left + laneViewport.width + 40;
      }),
    [cues, laneViewport.left, laneViewport.width, scale]
  );

  if (!lane) return null;

  if (cues.length === 0) {
    return (
      <div className="nle-captions">
        <button
          type="button"
          className="nle-track__empty nle-track__empty--compact nle-captions-generate"
          style={{ left: viewportLeft + 8 }}
          disabled={!!lane.statusLabel || !lane.onGenerate}
          onClick={() => lane.onGenerate?.()}
          title="Transcribe the recording's audio into captions"
        >
          {lane.statusLabel ?? "✦ Generate captions"}
        </button>
      </div>
    );
  }

  return (
    <div className="nle-captions nle-captions--cues">
      {visible.map((cue) => {
        const left = timelineX(cue.start, scale);
        const width = Math.max(4, (cue.end - cue.start) * scale);
        const isActive = currentTime >= cue.start && currentTime < cue.end;
        return (
          <button
            key={cue.id}
            type="button"
            className={`nle-caption-cue${isActive ? " is-active" : ""}`}
            style={{ left, width }}
            title={cue.text}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onSeekFromClientX(event.currentTarget.getBoundingClientRect().left + 1);
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              lane.onOpen?.(cue.id);
            }}
          >
            {width >= 28 ? <span>{cue.text}</span> : null}
          </button>
        );
      })}
      {lane.statusLabel ? (
        <span className="nle-captions-status" style={{ left: viewportLeft + 8 }}>{lane.statusLabel}</span>
      ) : null}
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
  selectedClip,
  selectedKeyframeId,
  soloLaneId,
  waveform,
  silenceRanges,
  effectMarkers,
  zoomMarkers,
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
  clipLabel,
  onZoomToRange,
  snapTimeFn,
}: {
  lane: LaneModel;
  duration: number;
  scale: number;
  viewport: VirtualViewport;
  scrollRef: RefObject<HTMLDivElement | null>;
  currentTime: number;
  isPlaying: boolean;
  selectedClip: SelectedClipRef | null;
  selectedKeyframeId: string | null;
  soloLaneId: string | null;
  waveform: number[];
  silenceRanges: SilenceRange[];
  effectMarkers: DerivedEffect[];
  zoomMarkers: ZoomTimelineMarker[];
  captionMarkers: TimelineMarker[];
  laneTransitions: TimelineTransition[];
  audioMuted?: boolean;
  magneticSnapPoints: number[];
  onSelectClip: (clipId: string | null, clipType?: LaneModel["type"]) => void;
  onUpdateClip: (clipId: string, patch: Parameters<typeof updateClip>[2]) => void;
  onAddKeyframe: (clipId: string, time: number) => void;
  onSelectKeyframe: (keyframeId: string | null) => void;
  onMoveKeyframe: (clipId: string, keyframeId: string, time: number) => void;
  onSeekFromClientX: (clientX: number) => void;
  onToggleSolo: (laneId: string | null) => void;
  onToggleAudioMute?: () => void;
  onTrimStartAtPlayhead?: () => void;
  onTrimEndAtPlayhead?: () => void;
  clipLabel?: string;
  onZoomToRange: (start: number, end: number) => void;
  snapTimeFn: (time: number) => number;
}) {
  const captionLane = useContext(CaptionLaneContext);
  const layoutLane = useContext(CameraLayoutLaneContext);
  const isSoloed = soloLaneId == null || soloLaneId === lane.id;
  const [isMuted, setIsMuted] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!contextMenu) return;
    const closeMenu = (event: Event) => {
      if (event.type === "keydown" && (event as KeyboardEvent).key !== "Escape") return;
      setContextMenu(null);
    };
    window.addEventListener("pointerdown", closeMenu);
    window.addEventListener("keydown", closeMenu);
    return () => {
      window.removeEventListener("pointerdown", closeMenu);
      window.removeEventListener("keydown", closeMenu);
    };
  }, [contextMenu]);
  const hasCurrentClip = lane.clips.some((clip) => currentTime >= clip.start && currentTime <= clip.end);
  const isLaneActive = lane.type === "audio" || lane.type === "layouts"
    ? true
    : lane.type === "zoom"
      ? zoomMarkers.some(({ keyframe }) => currentTime >= keyframe.time && currentTime <= keyframe.time + (keyframe.duration ?? 0.4))
      : hasCurrentClip;
  const laneViewport = useMemo(
    () => ({ left: viewport.left - SIDEBAR_WIDTH - TIMELINE_COLUMN_GAP - TIMELINE_PAD, width: viewport.width }),
    [viewport.left, viewport.width]
  );
  const visibleClips = useMemo(() => getVisibleClips(lane.clips, laneViewport, scale), [lane.clips, laneViewport, scale]);
  const visibleTransitions = useMemo(
    () => getVisibleMarkers(laneTransitions, laneViewport, scale),
    [laneTransitions, laneViewport, scale]
  );
  const visibleEffects = useMemo(
    () => getVisibleMarkers(effectMarkers, laneViewport, scale),
    [effectMarkers, laneViewport, scale]
  );
  const visibleCaptions = useMemo(
    () =>
      captionMarkers.filter((marker) => {
        const x = timelineX(marker.time, scale);
        return x >= laneViewport.left - 240 && x <= laneViewport.left + laneViewport.width + 240;
      }),
    [captionMarkers, laneViewport, scale]
  );
  const laneOwnsSelection =
    lane.type === "zoom"
      ? selectedClip != null && zoomMarkers.some((marker) => marker.clip.id === selectedClip.id && marker.keyframe.id === selectedKeyframeId)
      : selectedClip != null &&
        (selectedClip.type === lane.type || (selectedClip.type === "presentation" && lane.type === "effects")) &&
        lane.clips.some((clip) => clip.id === selectedClip.id);
  const visibleZoomMarkers = useMemo(
    () => getVisibleMarkers(zoomMarkers.map((marker) => ({ ...marker, time: marker.keyframe.time })), laneViewport, scale)
      .sort((left, right) => left.time - right.time),
    [scale, laneViewport, zoomMarkers]
  );
  const zoomMarkerLayouts = useMemo(() => {
    const groups: Array<{ markers: typeof visibleZoomMarkers; left: number; end: number }> = [];
    for (const marker of visibleZoomMarkers) {
      const left = timelineX(marker.keyframe.time, scale);
      const eventWidth = Math.max(1, timelineX(marker.keyframe.time + (marker.keyframe.duration ?? 0.4), scale) - left);
      const group = groups[groups.length - 1];
      if (group && left <= group.end + 2) {
        group.markers.push(marker);
        group.end = Math.max(group.end, left + eventWidth);
      } else {
        groups.push({ markers: [marker], left, end: left + eventWidth });
      }
    }
    return groups.map((group) => ({ ...group, width: group.end - group.left, clustered: group.markers.length > 1 }));
  }, [scale, visibleZoomMarkers]);
  const laneClass = [
    "nle-track",
    `nle-track--${lane.type}`,
    !isSoloed || (selectedClip != null && !laneOwnsSelection) ? "is-dimmed" : "",
    isPlaying && isLaneActive ? "is-playing" : "",
    laneOwnsSelection ? "is-selected" : "",
    !isVisible ? "is-hidden" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={laneClass} style={{ ["--track-height" as string]: `${lane.height}px` }}>
      <div
        className="nle-sidebar"
        data-track-type={lane.type}
        data-active={isLaneActive ? "true" : "false"}
        onContextMenu={(event) => {
          event.preventDefault();
          setContextMenu({ x: event.clientX, y: event.clientY });
        }}
      >
        <div className="nle-sidebar__head">
          <div className="nle-sidebar__badge" data-track-type={lane.type} aria-hidden="true"><TimelineLaneIcon type={lane.type} /></div>
          <div className="nle-sidebar__label">{lane.label}</div>
        </div>
        <div className="nle-sidebar__actions">
          {lane.type === "layouts" && layoutLane ? (
            <button type="button" className="nle-sidebar__action" onClick={() => layoutLane.onSplitAtPlayhead()} title="Split layout at playhead" aria-label="Split layout at playhead">
              <Scissor01Icon size={14} />
            </button>
          ) : null}
          {lane.type === "captions" && captionLane?.onOpen ? (
            <button type="button" className="nle-sidebar__action" onClick={() => captionLane.onOpen?.()} title="Edit captions" aria-label="Edit captions">
              <PencilEdit01Icon size={14} />
            </button>
          ) : null}
          <button type="button" className="nle-sidebar__action nle-sidebar__action--visibility" aria-pressed={!isVisible} onClick={() => setIsVisible((value) => !value)} title={isVisible ? "Hide track lane" : "Show track lane"} aria-label={isVisible ? `Hide ${lane.label} lane` : `Show ${lane.label} lane`}>{isVisible ? <EyeIcon size={14} /> : <ViewOffIcon size={14} />}</button>
        </div>
        {contextMenu && (
          <div
            className="nle-track-context-menu"
            role="menu"
            aria-label={`${lane.label} track actions`}
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <button type="button" role="menuitem" onClick={() => { setIsMuted((value) => !value); if (lane.type === "audio") onToggleAudioMute?.(); setContextMenu(null); }}>
              {isMuted ? <VolumeMute01Icon size={14} /> : <VolumeHighIcon size={14} />}{isMuted ? "Unmute track" : "Mute track"}
            </button>
            <button type="button" role="menuitem" onClick={() => { onToggleSolo(soloLaneId === lane.id ? null : lane.id); setContextMenu(null); }}>
              <Radio01Icon size={14} />{soloLaneId === lane.id ? "Unsolo track" : "Solo track"}
            </button>
            <button type="button" role="menuitem" onClick={() => { setIsLocked((value) => !value); setContextMenu(null); }}>
              {isLocked ? <SquareUnlock01Icon size={14} /> : <SquareLock01Icon size={14} />}{isLocked ? "Unlock track" : "Lock track"}
            </button>
          </div>
        )}
      </div>

      <div
        className="nle-track__lane"
        style={{ width: timelineX(duration, scale) + TIMELINE_PAD }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          if (isLocked) return;
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          onSelectClip(null);
          onSelectKeyframe(null);
          onSeekFromClientX(event.clientX);
        }}
      >
        {lane.type === "captions" ? (
          <MarkerOverlay
            markers={visibleCaptions}
            scale={scale}
            currentTime={currentTime}
          />
        ) : null}

        {lane.type === "zoom" && visibleZoomMarkers.length > 0 ? (
          <div className="nle-zoom-events">
            {zoomMarkerLayouts.map(({ markers: group, width, left, clustered }) => {
              if (clustered) {
                const startTime = Math.min(...group.map(({ keyframe }) => keyframe.time));
                const endTime = Math.max(...group.map(({ keyframe }) => keyframe.time + (keyframe.duration ?? 0.4)));
                return (
                  <button
                    key={`zoom-cluster-${group.map(({ keyframe }) => keyframe.id).join("-")}`}
                    type="button"
                    className="nle-zoom-event nle-zoom-event--cluster"
                    style={{ left, width, top: "8px", height: "14px" }}
                    title={`${group.length} zooms · ${formatTimeLabel(startTime)}–${formatTimeLabel(endTime)}. Click to zoom into this range.`}
                    aria-label={`Zoom into ${group.length} zooms from ${formatTimeLabel(startTime)} to ${formatTimeLabel(endTime)}`}
                    onClick={() => onZoomToRange(startTime, endTime)}
                  >{group.length} zooms</button>
                );
              }
              const marker = group[0];
              if (!marker) return null;
              return (
                <ZoomEventBlock
                  key={marker.keyframe.id}
                  marker={marker}
                  scale={scale}
                  selected={selectedKeyframeId === marker.keyframe.id}
                  locked={isLocked}
                  onSelectClip={() => onSelectClip(marker.clip.id, getLaneTypeForClipType(marker.clip.type))}
                  onSelectKeyframe={() => onSelectKeyframe(marker.keyframe.id)}
                  onMove={(time) => onMoveKeyframe(marker.clip.id, marker.keyframe.id, time)}
                  snapTimeFn={snapTimeFn}
                  width={width}
                  left={left}
                />
              );
            })}
          </div>
        ) : null}

        {lane.type === "zoom" && visibleZoomMarkers.length === 0 ? (
          <div className="nle-track__empty nle-track__empty--compact">No zoom events</div>
        ) : null}

        {lane.type === "audio" ? (
          <div className="nle-audio" style={{ left: timelineX(0, scale), width: timelineX(duration, scale) - timelineX(0, scale) }} aria-hidden="true">
            {waveform.length ? (
              <TimelineWaveform
                waveform={waveform}
                duration={duration}
                width={duration * scale}
                height={Math.min(26, lane.height)}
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

        {lane.type === "video" && visibleEffects.length ? (
          <div className="nle-effects nle-effects--grouped" aria-hidden="true">
            {visibleEffects.map((effect) => (
              <div
                key={effect.id}
                className={`nle-effects__chip nle-effects__chip--${effect.type}`}
                style={{ left: `${timelineX(effect.start, scale)}px` }}
              >
                {effect.label}
              </div>
            ))}
          </div>
        ) : null}

        {lane.type === "effects" ? (
          <div className="nle-effects" aria-hidden="true">
            {visibleEffects.length ? (
              visibleEffects.map((effect) => (
                <div
                  key={effect.id}
                  className={`nle-effects__chip nle-effects__chip--${effect.type}`}
                  style={{ left: `${timelineX(effect.start, scale)}px` }}
                >
                  {effect.label}
                </div>
              ))
            ) : (
              <div className="nle-track__empty nle-graphics-empty">
                <span className="nle-graphics-empty__label" style={{ left: viewport.left + 8 }}>
                  No effects yet · drop text, images or shapes here
                </span>
              </div>
            )}
          </div>
        ) : null}

        {lane.type === "layouts" ? (
          <CameraLayoutBlocks
            scale={scale}
            laneViewport={laneViewport}
            currentTime={currentTime}
            isLocked={isLocked}
            snapTimeFn={snapTimeFn}
          />
        ) : null}

        {lane.type === "captions" ? (
          <CaptionCueBlocks
            scale={scale}
            laneViewport={laneViewport}
            viewportLeft={viewport.left}
            currentTime={currentTime}
            onSeekFromClientX={onSeekFromClientX}
          />
        ) : null}

        {visibleClips.map((clip) => {
          // Selection requires BOTH the clip id and this lane's kind to match.
          // Audio-lane mirrors of screen clips therefore never light up from a
          // video-lane click, and vice versa.
              const clipLaneType = getLaneTypeForClipType(clip.type);
          const isClipSelected = isClipSelectedInLane(selectedClip, clip.id, lane.type);
          return (
            <TimelineClipBlock
              key={clip.id}
              clip={clip}
              displayLabel={lane.type === "video" ? clipLabel : undefined}
              duration={duration}
              scale={scale}
              scrollRef={scrollRef}
              selected={isClipSelected}
              isCurrent={currentTime >= clip.start && currentTime <= clip.end}
              isDimmed={!isSoloed || (selectedClip != null && !isClipSelected)}
              isLocked={isLocked}
              isPlaying={isPlaying && currentTime >= clip.start && currentTime <= clip.end}
              selectedKeyframeId={selectedKeyframeId}
              hideZoomKeyframes={lane.type === "video"}
              magneticSnapPoints={magneticSnapPoints.filter((point) => point < clip.start - 0.001 || point > clip.end + 0.001)}
              onSelect={() => onSelectClip(clip.id, clipLaneType)}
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
          );
        })}

        {visibleClips.length === 0 && lane.clips.length === 0 && (lane.type === "video" || lane.type === "presentation") ? (
          <div className="nle-track__empty">{lane.emptyLabel}</div>
        ) : null}
      </div>
    </div>
  );
}

function TimelineTracks({
  lanes,
  zoomMarkers,
  duration,
  scale,
  viewport,
  scrollRef,
  currentTime,
  isPlaying,
  selectedClip,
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
  clipLabel,
  onZoomToRange,
  snapTimeFn,
}: {
  lanes: LaneModel[];
  zoomMarkers: ZoomTimelineMarker[];
  duration: number;
  scale: number;
  viewport: VirtualViewport;
  scrollRef: RefObject<HTMLDivElement | null>;
  currentTime: number;
  isPlaying: boolean;
  selectedClip: SelectedClipRef | null;
  selectedKeyframeId: string | null;
  soloLaneId: string | null;
  waveform: number[];
  silenceRanges: SilenceRange[];
  effectMarkers: DerivedEffect[];
  captionMarkers: TimelineMarker[];
  transitionsByLane: Map<string, TimelineTransition[]>;
  audioMuted?: boolean;
  magneticSnapPoints: number[];
  onSelectClip: (clipId: string | null, clipType?: LaneModel["type"]) => void;
  onUpdateClip: (clipId: string, patch: Parameters<typeof updateClip>[2]) => void;
  onAddKeyframe: (clipId: string, time: number) => void;
  onSelectKeyframe: (keyframeId: string | null) => void;
  onMoveKeyframe: (clipId: string, keyframeId: string, time: number) => void;
  onSeekFromClientX: (clientX: number) => void;
  onToggleSolo: (laneId: string | null) => void;
  onToggleAudioMute?: () => void;
  onTrimStartAtPlayhead?: () => void;
  onTrimEndAtPlayhead?: () => void;
  clipLabel?: string;
  onZoomToRange: (start: number, end: number) => void;
  snapTimeFn: (time: number) => number;
}) {
  const isEmpty =
    lanes.every((lane) => lane.clips.length === 0) &&
    waveform.length === 0 &&
    zoomMarkers.length === 0 &&
    effectMarkers.length === 0 &&
    captionMarkers.length === 0;

  if (isEmpty) {
    return (
      <div className="nle-empty" style={{ width: SIDEBAR_WIDTH + TIMELINE_COLUMN_GAP + duration * scale + TIMELINE_PAD * 2 }}>
        Drop footage to start cutting.
      </div>
    );
  }

  return (
    <div className="nle-tracks" style={{ width: SIDEBAR_WIDTH + TIMELINE_COLUMN_GAP + duration * scale + TIMELINE_PAD * 2 }}>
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
          selectedClip={selectedClip}
          selectedKeyframeId={selectedKeyframeId}
          soloLaneId={soloLaneId}
          waveform={waveform}
          silenceRanges={silenceRanges}
          effectMarkers={
            lane.type === "video"
              ? effectMarkers
              : effectMarkers.filter((effect) => effect.trackId === lane.id)
          }
          zoomMarkers={zoomMarkers}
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
          clipLabel={clipLabel}
          onZoomToRange={onZoomToRange}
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
  onScrubStart,
  onScrubEnd,
}: {
  left: number;
  height: number;
  currentTime: number;
  frameRate: number;
  onDrag: (clientX: number) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
}) {
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const scrubFrameRef = useRef<number | null>(null);
  const positionFrameRef = useRef<number | null>(null);
  const pendingClientXRef = useRef(0);

  // Keep playhead motion on the compositor. Playback updates still flow
  // through the editor state for seeking, but the visible line avoids a
  // synchronous layout write on every render.
  useEffect(() => {
    if (positionFrameRef.current !== null) {
      cancelAnimationFrame(positionFrameRef.current);
    }

    positionFrameRef.current = requestAnimationFrame(() => {
      positionFrameRef.current = null;
      playheadRef.current?.style.setProperty(
        "transform",
        `translate3d(${left}px, 0, 0)`
      );
    });

    return () => {
      if (positionFrameRef.current !== null) {
        cancelAnimationFrame(positionFrameRef.current);
        positionFrameRef.current = null;
      }
    };
  }, [left]);

  useEffect(
    () => () => {
      if (scrubFrameRef.current !== null) cancelAnimationFrame(scrubFrameRef.current);
      if (positionFrameRef.current !== null) cancelAnimationFrame(positionFrameRef.current);
    },
    []
  );

  return (
    <div
      ref={playheadRef}
      className="nle-playhead"
      style={{ height, willChange: "transform" }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        onScrubStart();
        playheadRef.current?.classList.add("is-scrubbing");

        // Pointermove fires faster than frames. Seeking on every event makes
        // the editor's state round-trip stutter, so coalesce moves to one
        // seek per animation frame.
        pendingClientXRef.current = event.clientX;
        const onMove = (moveEvent: PointerEvent) => {
          pendingClientXRef.current = moveEvent.clientX;
          if (scrubFrameRef.current !== null) return;
          scrubFrameRef.current = requestAnimationFrame(() => {
            scrubFrameRef.current = null;
            onDrag(pendingClientXRef.current);
          });
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          if (scrubFrameRef.current !== null) {
            cancelAnimationFrame(scrubFrameRef.current);
            scrubFrameRef.current = null;
          }
          // Land exactly where the pointer stopped.
          onDrag(pendingClientXRef.current);
          playheadRef.current?.classList.remove("is-scrubbing");
          onScrubEnd();
        };

        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp, { once: true });
      }}
    >
    </div>
  );
}

export default function TimelineEditor({
  captions,
  cameraLayouts,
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
  onTogglePlay,
  clipLabel,
}: TimelineEditorProps) {
  // Selection is a composite of clip id + lane kind. Each clip renders in
  // exactly one lane today, but the lane type in the key guarantees a future
  // mirrored clip can never light up two tracks from one click.
  const [selectedClip, setSelectedClip] = useState<SelectedClipRef | null>(null);
  const [selectedKeyframeId, setSelectedKeyframeId] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [snapMode, setSnapMode] = useState<SnapMode>("seconds");
  const [snapStepIndex, setSnapStepIndex] = useState(2);
  const [soloLaneId, setSoloLaneId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingRef = useRef(false);

  const safeTimeline = useMemo(() => sanitizeTimelineState(timeline), [timeline]);
  const safeDuration = Number.isFinite(safeTimeline.duration) ? safeTimeline.duration : 1;
  const snapStep =
    snapMode === "frames" ? 1 / Math.max(1, frameRate) : SNAP_STEPS[snapStepIndex] ?? 0.5;
  const snapStepLabel =
    snapMode === "frames"
      ? `1f @ ${Math.max(1, Math.round(frameRate))}`
      : `${snapStep >= 1 ? snapStep.toFixed(0) : snapStep.toFixed(3)}s`;
  const { animateTo, onWheel, onMiddlePointerDown } = useTimelineScrollController(scrollRef);
  const { viewport, syncViewport } = useTimelineViewport(scrollRef);
  const fitPixelsPerSecond = useMemo(
    () => Math.max(0.001, (Math.max(1, viewport.width - SIDEBAR_WIDTH - TIMELINE_COLUMN_GAP) - TIMELINE_PAD * 2) / Math.max(1, safeDuration)),
    [safeDuration, viewport.width]
  );
  const scale = useMemo(() => fitPixelsPerSecond * zoomLevel, [fitPixelsPerSecond, zoomLevel]);
  const contentWidth = useMemo(
    () => Math.max(TIMELINE_PAD * 2, safeDuration * scale + TIMELINE_PAD * 2),
    [safeDuration, scale]
  );

  const lanes = useMemo(() => buildTimelineLanes(safeTimeline), [safeTimeline]);
  const displayLanes = useMemo(() => {
    if (lanes.length < 3) return lanes;

    const compactHeight: Record<LaneModel["type"], number> = {
      zoom: 30,
      video: 56,
      audio: 36,
      effects: 30,
      captions: 30,
      presentation: 30,
      layouts: 40,
    };

    return lanes.map((lane) => ({
      ...lane,
      height: compactHeight[lane.type],
    }));
  }, [lanes]);
  const transitions = useMemo(() => buildDerivedTransitions(safeTimeline), [safeTimeline]);
  const effects = useMemo(() => buildDerivedEffects(safeTimeline), [safeTimeline]);
  const zoomMarkers = useMemo<ZoomTimelineMarker[]>(
    () => safeTimeline.clips.flatMap((clip) =>
      clip.keyframes
        .filter((keyframe) => keyframe.type === "zoom")
        .map((keyframe) => ({ clip, keyframe }))
    ),
    [safeTimeline.clips]
  );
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
      displayLanes.reduce((sum, lane) => sum + lane.height, 0) +
      Math.max(0, displayLanes.length - 1) * 4,
    [displayLanes]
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
      setSelectedClip({ id: clipId, type: getLaneTypeForClipType(clip.type) });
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

  // Selections are scoped to a lane kind ("video" vs "audio") because the
  // audio lane mirrors the screen clips. Passing null clears the selection.
  const handleSelectClip = useCallback(
    (clipId: string | null, clipType?: LaneModel["type"]) => {
      setSelectedClip(clipId && clipType ? { id: clipId, type: clipType } : null);
    },
    []
  );

  const seekAtClientX = useCallback(
    (clientX: number) => {
      const container = scrollRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const localX = clientX - rect.left + container.scrollLeft - SIDEBAR_WIDTH - TIMELINE_COLUMN_GAP - TIMELINE_PAD;
      onSeek(snapTimeFn(localX / scale));

      // Keep a dragged playhead in the comfortable middle 50% of the view.
      // This runs on the pointer event itself instead of waiting for React's
      // timeline state update, so the viewport stays glued to the gesture.
      if (!isScrubbingRef.current) return;
      const edge = container.clientWidth * 0.25;
      if (clientX < rect.left + edge) {
        animateTo(container.scrollLeft - (rect.left + edge - clientX));
      } else if (clientX > rect.right - edge) {
        animateTo(container.scrollLeft + (clientX - (rect.right - edge)));
      }
    },
    [animateTo, onSeek, scale, snapTimeFn]
  );

  const setZoom = useCallback(
    (nextZoom: number, focusTimeOverride?: number, focusClientX?: number) => {
      const node = scrollRef.current;
      const clampedZoom = clamp(nextZoom, 0.25, 40);
      if (!node) {
        setZoomLevel(clampedZoom);
        return;
      }

      const focusTime = clamp(focusTimeOverride ?? safeTimeline.currentTime, 0, safeDuration);
      const nextScale = Math.max(0.001, (Math.max(1, node.clientWidth - SIDEBAR_WIDTH - TIMELINE_COLUMN_GAP) - TIMELINE_PAD * 2) / safeDuration) * clampedZoom;
      const focusX = focusClientX ?? node.clientWidth * 0.5;
      const nextScrollLeft = SIDEBAR_WIDTH + TIMELINE_COLUMN_GAP + TIMELINE_PAD + focusTime * nextScale - focusX;

      setZoomLevel(clampedZoom);
      requestAnimationFrame(() => {
        if (clampedZoom === 1) node.scrollLeft = 0;
        else animateTo(nextScrollLeft);
        syncViewport();
      });
    },
    [animateTo, safeDuration, safeTimeline.currentTime, syncViewport]
  );

  const fitTimelineToView = useCallback(() => {
    setZoom(1);
  }, [setZoom]);

  const selectedClipModel = selectedClip
    ? safeTimeline.clips.find((clip) => clip.id === selectedClip.id) ?? null
    : null;
  const selectedKeyframeClip = selectedKeyframeId
    ? safeTimeline.clips.find((clip) => clip.keyframes.some((keyframe) => keyframe.id === selectedKeyframeId)) ?? null
    : null;
  const deleteSelectedKeyframe = useCallback(() => {
    if (!selectedKeyframeClip || !selectedKeyframeId) return;
    onUpdateClip(selectedKeyframeClip.id, {
      keyframes: selectedKeyframeClip.keyframes.filter((keyframe) => keyframe.id !== selectedKeyframeId),
    });
    setSelectedKeyframeId(null);
  }, [onUpdateClip, selectedKeyframeClip, selectedKeyframeId]);
  const addZoomAtPlayhead = useCallback(() => {
    const screenClip = safeTimeline.clips.find((clip) => clip.type === "video");
    if (!screenClip || safeTimeline.currentTime < screenClip.start || safeTimeline.currentTime > screenClip.end) return;
    onAddKeyframe(screenClip.id, safeTimeline.currentTime);
  }, [onAddKeyframe, safeTimeline.clips, safeTimeline.currentTime]);
  const zoomToSelection = useCallback(() => {
    if (!selectedClipModel || !scrollRef.current) return;
    const selectionWidth = Math.max(1, selectedClipModel.end - selectedClipModel.start);
    const usableWidth = Math.max(1, scrollRef.current.clientWidth - SIDEBAR_WIDTH - TIMELINE_COLUMN_GAP - TIMELINE_PAD * 2);
    setZoom(usableWidth / (selectionWidth * fitPixelsPerSecond), (selectedClipModel.start + selectedClipModel.end) / 2);
  }, [fitPixelsPerSecond, selectedClipModel, setZoom]);

  const zoomToRange = useCallback((start: number, end: number) => {
    const node = scrollRef.current;
    if (!node) return;
    const range = Math.max(0.1, end - start);
    const usableWidth = Math.max(1, node.clientWidth - SIDEBAR_WIDTH - TIMELINE_COLUMN_GAP - TIMELINE_PAD * 2);
    setZoom((usableWidth * 0.7) / (range * fitPixelsPerSecond), (start + end) / 2);
  }, [fitPixelsPerSecond, setZoom]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container || !isPlaying) return;

    const playheadLeft = SIDEBAR_WIDTH + TIMELINE_COLUMN_GAP + TIMELINE_PAD + safeTimeline.currentTime * scale;
    const viewLeft = container.scrollLeft;
    const viewRight = viewLeft + container.clientWidth;
    const buffer = container.clientWidth * 0.18;

    if (playheadLeft < viewLeft + buffer || playheadLeft > viewRight - buffer) {
      animateTo(playheadLeft - container.clientWidth * 0.2);
    }
  }, [animateTo, isPlaying, safeTimeline.currentTime, scale]);

  const centerOnTime = useCallback(
    (time: number) => {
      const node = scrollRef.current;
      if (!node) return;
      const nextTime = snapTimeFn(time);
      onSeek(nextTime);
      animateTo(SIDEBAR_WIDTH + TIMELINE_COLUMN_GAP + TIMELINE_PAD + nextTime * scale - node.clientWidth * 0.5);
    },
    [animateTo, onSeek, scale, snapTimeFn]
  );

  return (
    <CaptionLaneContext.Provider value={captions ?? null}>
    <CameraLayoutLaneContext.Provider value={cameraLayouts ?? null}>
    <TimelineContextProvider
      value={{
        duration: safeTimeline.duration,
        currentTime: safeTimeline.currentTime,
        scale,
        frameRate,
      }}
    >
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
        isPlaying={isPlaying}
        onTogglePlay={onTogglePlay}
        onAddZoom={addZoomAtPlayhead}
        canAddZoom={safeTimeline.clips.some((clip) => clip.type === "video" && safeTimeline.currentTime >= clip.start && safeTimeline.currentTime <= clip.end)}
        hasSelectedKeyframe={!!selectedKeyframeClip}
        onDeleteSelectedKeyframe={deleteSelectedKeyframe}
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
        onSeek={(time) => onSeek(snapTimeFn(time))}
        hasSelection={Boolean(selectedClipModel)}
        onZoomToSelection={zoomToSelection}
      />

      <TimelineOverview
        duration={safeTimeline.duration}
        scale={scale}
        currentTime={safeTimeline.currentTime}
        clips={safeTimeline.clips}
        markers={captionMarkers}
        scrollRef={scrollRef}
        onSeek={(time) => onSeek(snapTimeFn(time))}
        onCenter={centerOnTime}
      />

      <div
        ref={scrollRef}
        className="nle-scroll timeline-scroll-container"
        tabIndex={0}
        role="application"
        aria-label="Timeline editor. Use Space to play or pause, left and right arrows to move one frame, Shift plus arrow for larger steps, and Delete to remove a selected keyframe."
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          const step = event.shiftKey ? 1 : 1 / Math.max(1, frameRate);
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            const direction = event.key === "ArrowLeft" ? -1 : 1;
            onSeek(snapTimeFn(safeTimeline.currentTime + direction * step));
          } else if (event.key === "Delete" || event.key === "Backspace") {
            if (!selectedKeyframeClip) return;
            event.preventDefault();
            deleteSelectedKeyframe();
          } else if (event.key === " ") {
            event.preventDefault();
            onTogglePlay?.();
          } else if (event.key === "Home" || event.key === "End") {
            event.preventDefault();
            onSeek(event.key === "Home" ? 0 : safeTimeline.duration);
          }
        }}
        onWheel={(event) => {
          if ((event.target as HTMLElement).closest(".timeline-ruler")) {
            event.preventDefault();
            const wheel = event.deltaY !== 0 ? event.deltaY : event.deltaX;
            const rect = event.currentTarget.getBoundingClientRect();
            const laneX = event.clientX - rect.left + event.currentTarget.scrollLeft - SIDEBAR_WIDTH - TIMELINE_COLUMN_GAP - TIMELINE_PAD;
            setZoom(zoomLevel - wheel * 0.0012, laneX / scale, event.clientX - rect.left);
            return;
          }
          if (event.ctrlKey) {
            event.preventDefault();
            const wheel = event.deltaY !== 0 ? event.deltaY : event.deltaX;
            const rect = event.currentTarget.getBoundingClientRect();
            const laneX = event.clientX - rect.left + event.currentTarget.scrollLeft - SIDEBAR_WIDTH - TIMELINE_COLUMN_GAP - TIMELINE_PAD;
            setZoom(zoomLevel - wheel * 0.0012, laneX / scale, event.clientX - rect.left);
            return;
          }

          onWheel(event);
        }}
        onPointerDown={(event) => {
          onMiddlePointerDown(event);
        }}
      >
        <div className="nle-canvas" style={{ width: SIDEBAR_WIDTH + TIMELINE_COLUMN_GAP + contentWidth }}>
          <TimelineRuler
            duration={safeTimeline.duration}
            contentWidth={contentWidth}
            scale={scale}
            viewportLeft={viewport.left}
            frameRate={frameRate}
            markers={captionMarkers}
            currentTime={safeTimeline.currentTime}
            onSeek={onSeek}
            onSeekFromClientX={seekAtClientX}
          />

          <TimelineTracks
            lanes={displayLanes}
            zoomMarkers={zoomMarkers}
            duration={safeTimeline.duration}
            scale={scale}
            viewport={viewport}
            scrollRef={scrollRef}
            currentTime={safeTimeline.currentTime}
            isPlaying={isPlaying}
            selectedClip={selectedClip}
            selectedKeyframeId={selectedKeyframeId}
            soloLaneId={soloLaneId}
            waveform={waveform}
            silenceRanges={silenceRanges}
            effectMarkers={effects}
            captionMarkers={captionMarkers}
            transitionsByLane={transitionsByLane}
            audioMuted={audioMuted}
            magneticSnapPoints={magneticSnapPoints}
            onSelectClip={handleSelectClip}
            onUpdateClip={onUpdateClip}
            onAddKeyframe={onAddKeyframe}
            onSelectKeyframe={setSelectedKeyframeId}
            onMoveKeyframe={onMoveKeyframe}
            onSeekFromClientX={seekAtClientX}
            onToggleSolo={setSoloLaneId}
            onToggleAudioMute={onToggleAudioMute}
            onTrimStartAtPlayhead={onTrimStartAtPlayhead}
            onTrimEndAtPlayhead={onTrimEndAtPlayhead}
            clipLabel={clipLabel}
            onZoomToRange={zoomToRange}
            snapTimeFn={snapTimeFn}
          />

          <Playhead
            left={SIDEBAR_WIDTH + TIMELINE_COLUMN_GAP + TIMELINE_PAD + snapTimeFn(safeTimeline.currentTime) * scale}
            height={playheadHeight}
            currentTime={safeTimeline.currentTime}
            frameRate={frameRate}
            onDrag={seekAtClientX}
            onScrubStart={() => {
              isScrubbingRef.current = true;
            }}
            onScrubEnd={() => {
              isScrubbingRef.current = false;
            }}
          />
        </div>
      </div>
    </div>
    </TimelineContextProvider>
    </CameraLayoutLaneContext.Provider>
    </CaptionLaneContext.Provider>
  );
}
