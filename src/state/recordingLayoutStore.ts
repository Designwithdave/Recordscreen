/**
 * recordingLayoutStore.ts
 *
 * Camera layout chosen in the recorder — before a take and while recording.
 *
 *   Before:  the layout picked in the setup panel is the take's first layout
 *            (remembered across sessions).
 *   During:  each switch (setup panel, floating controls, Alt+1…5) is stamped
 *            with the take's own clock — recording time, pauses excluded —
 *            so it lines up with the recorded video.
 *   After:   `takeLayoutSegments()` turns the switches into Layout-lane
 *            segments for the editor, where they can still be moved or
 *            changed.
 *
 * Lives in the main window, which owns the recording; the floating controls
 * send their picks here as toolbar commands.
 */
import { create } from "zustand";
import {
  isCameraLayoutKind,
  makeLayoutSegmentId,
  type CameraLayoutKind,
  type CameraLayoutSegment,
} from "@/lib/cameraLayouts";
import { LEGACY_RECTANGLE_ROUNDNESS, isCameraShape, type CameraShape } from "@/lib/cameraStyle";

const STORAGE_KEY = "screenrec.recorder.cameraLayout";
const SHAPE_STORAGE_KEY = "screenrec.recorder.cameraShape";

/**
 * Shape of the overlay bubble, the same five as the editor's Camera tab:
 * Circle, Square, Horizontal, Vertical, Original.
 */
export type RecordingBubbleShape = CameraShape;

/** Switches closer together than this collapse into the later one. */
const MIN_SWITCH_GAP_SECS = 0.25;

export interface LayoutSwitch {
  /** Seconds into the take (recording time, pauses excluded). */
  time: number;
  layout: CameraLayoutKind;
}

interface TakeClock {
  startedAt: number;
  pausedTotal: number;
  pausedAt: number | null;
}

interface RecordingLayoutState {
  /** The layout shown now (and the next take's first layout). */
  layout: CameraLayoutKind;
  /** Switches in the current or last take; empty before the first take. */
  switches: LayoutSwitch[];
  /** True between the start and the end of a take. */
  inTake: boolean;
  /** Overlay bubble shape picked in the recorder; carried into the editor. */
  bubbleShape: RecordingBubbleShape;
}

function readStoredLayout(): CameraLayoutKind {
  try {
    const value = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (isCameraLayoutKind(value)) return value;
  } catch {
    /* storage unavailable */
  }
  return "overlay";
}

function storeLayout(layout: CameraLayoutKind) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, layout);
  } catch {
    /* storage unavailable */
  }
}

function readStoredShape(): RecordingBubbleShape {
  try {
    const stored = globalThis.localStorage?.getItem(SHAPE_STORAGE_KEY);
    // "rectangle" was saved before the five shapes existed: a rounded square.
    if (stored === "rectangle") return "square";
    return isCameraShape(stored) ? stored : "circle";
  } catch {
    return "circle";
  }
}

export const useRecordingLayoutStore = create<RecordingLayoutState>(() => ({
  layout: readStoredLayout(),
  switches: [],
  inTake: false,
  bubbleShape: readStoredShape(),
}));

/** Pick the overlay bubble's shape (remembered across sessions). */
export function setRecordingBubbleShape(shape: RecordingBubbleShape) {
  try {
    globalThis.localStorage?.setItem(SHAPE_STORAGE_KEY, shape);
  } catch {
    /* storage unavailable */
  }
  useRecordingLayoutStore.setState({ bubbleShape: shape });
}

/**
 * Bubble roundness for a shape, on the editor's Roundness scale (0 square …
 * 1 round). Circle is round; the others start with the editor's rounded
 * corners (24%), which the Camera tab can change.
 */
export function roundnessForBubbleShape(shape: RecordingBubbleShape): number {
  return shape === "circle" ? 1 : LEGACY_RECTANGLE_ROUNDNESS;
}

let clock: TakeClock | null = null;
let now: () => number = () => performance.now();

/** Test hook: replace the clock source. */
export function __setRecordingLayoutClock(fn: () => number) {
  now = fn;
}

/** Seconds of recording so far in the current take (pauses excluded). */
export function takeTime(): number {
  if (!clock) return 0;
  const t = now();
  const paused = clock.pausedTotal + (clock.pausedAt !== null ? t - clock.pausedAt : 0);
  return Math.max(0, (t - clock.startedAt - paused) / 1000);
}

/** Pick a layout. During a take the switch is recorded at the take's time. */
export function setRecordingLayout(layout: CameraLayoutKind) {
  if (!isCameraLayoutKind(layout)) return;
  const state = useRecordingLayoutStore.getState();
  storeLayout(layout);
  if (!state.inTake) {
    useRecordingLayoutStore.setState({ layout });
    return;
  }
  if (layout === state.layout) return;
  const time = takeTime();
  const switches = state.switches.slice();
  // Rapid clicking: replace a switch made a moment ago instead of stacking.
  while (switches.length > 1 && time - switches[switches.length - 1].time < MIN_SWITCH_GAP_SECS) {
    switches.pop();
  }
  if (switches.length === 1 && time < MIN_SWITCH_GAP_SECS) {
    switches[0] = { time: 0, layout };
  } else if (switches[switches.length - 1]?.layout !== layout) {
    switches.push({ time, layout });
  }
  useRecordingLayoutStore.setState({ layout, switches });
}

/** Called when recording actually starts (after the countdown). */
export function beginLayoutTake() {
  clock = { startedAt: now(), pausedTotal: 0, pausedAt: null };
  const { layout } = useRecordingLayoutStore.getState();
  useRecordingLayoutStore.setState({ inTake: true, switches: [{ time: 0, layout }] });
}

export function pauseLayoutTake() {
  if (clock && clock.pausedAt === null) clock.pausedAt = now();
}

export function resumeLayoutTake() {
  if (clock && clock.pausedAt !== null) {
    clock.pausedTotal += now() - clock.pausedAt;
    clock.pausedAt = null;
  }
}

/** Called when the take stops; the switches stay until the next take. */
export function endLayoutTake() {
  if (!clock) return;
  pauseLayoutTake();
  clock = null;
  useRecordingLayoutStore.setState({ inTake: false });
}

/**
 * The last take's switches as Layout-lane segments. A take that stayed in
 * "Camera overlay" the whole time returns [] — the editor's default — so it
 * opens exactly as before. The last segment's end is open; the editor clips
 * it to the recording's duration.
 */
export function takeLayoutSegments(
  switches: readonly LayoutSwitch[] = useRecordingLayoutStore.getState().switches
): CameraLayoutSegment[] {
  if (switches.length === 0) return [];
  if (switches.length === 1 && switches[0].layout === "overlay") return [];
  return switches.map((entry, index) => ({
    id: makeLayoutSegmentId(),
    start: index === 0 ? 0 : entry.time,
    end: index + 1 < switches.length ? switches[index + 1].time : Number.MAX_SAFE_INTEGER,
    layout: entry.layout,
  }));
}

/**
 * Follows the recorder's state and drives the take clock: start on the first
 * "recording", pause/resume with the recorder, end when it leaves both.
 */
export function syncLayoutTakeWithRecorder(previous: string | null, next: string) {
  const wasLive = previous === "recording" || previous === "paused";
  const isLive = next === "recording" || next === "paused";
  if (!wasLive && next === "recording") beginLayoutTake();
  else if (wasLive && !isLive) endLayoutTake();
  else if (previous === "recording" && next === "paused") pauseLayoutTake();
  else if (previous === "paused" && next === "recording") resumeLayoutTake();
}
