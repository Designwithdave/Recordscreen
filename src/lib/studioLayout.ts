/**
 * studioLayout.ts
 *
 * Layout state machine for the recording stage.
 *
 * The only "layout" concepts that existed here before were unrelated:
 * `webcamPosition: "corner" | "side" | "pip"` (which only picks where the camera
 * bubble sits, inside the existing full-screen frame) and
 * `FloatingRecorderLayoutMode` (which places the OS toolbar window). Neither
 * changes how the *recorded frame* is composed, which is what this does.
 *
 * Two modes, deliberately:
 *
 *   fullscreen  the screen capture fills the frame; camera is an overlay
 *   split       screen capture and camera are two panes of one frame
 *
 * The split ratio is stored as a single 0–1 fraction and resolved to flex
 * weights here, so the DOM (`StudioStage`) and any canvas/export consumer get
 * the same geometry from the same number.
 */

/** Where the camera pane sits in a split layout. */
export type StudioSplitSide = "leading" | "trailing";

export type StudioLayoutMode = "fullscreen" | "split";

/** Axis the two panes are stacked along. */
export type StudioSplitAxis = "horizontal" | "vertical";

/** Display order for the mode toggle, and the order `next` cycles through. */
export const STUDIO_LAYOUT_MODES: readonly StudioLayoutMode[] = ["fullscreen", "split"] as const;

export const STUDIO_LAYOUT_LABELS: Record<StudioLayoutMode, string> = {
  fullscreen: "Full screen",
  split: "Split view",
};

export const STUDIO_LAYOUT_HINTS: Record<StudioLayoutMode, string> = {
  fullscreen: "Screen fills the frame, camera stays as an overlay",
  split: "Screen and camera sit side by side as equal panes",
};

/** Default camera share of the frame in a split layout. */
export const DEFAULT_SPLIT_RATIO = 0.28;

/**
 * How far the ratio may travel from its default, as a fraction of the frame.
 *
 * Without this a user can drag the divider until the screen pane is a
 * hairline — technically a valid ratio, useless as a recording.
 */
export const MIN_SPLIT_RATIO = 0.18;
export const MAX_SPLIT_RATIO = 0.45;

export function clampSplitRatio(ratio: number): number {
  // NaN is a programming error, not an extreme value, so it falls back to the
  // default. Infinity is an extreme value and clamps like any other.
  if (Number.isNaN(ratio)) return DEFAULT_SPLIT_RATIO;
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

export function nextStudioLayoutMode(mode: StudioLayoutMode): StudioLayoutMode {
  const index = STUDIO_LAYOUT_MODES.indexOf(mode);
  return STUDIO_LAYOUT_MODES[(index + 1) % STUDIO_LAYOUT_MODES.length];
}

/** A pane's resolved share of the frame. */
export interface StudioPaneLayout {
  /** Flex-grow weight, always summing to 1000 across both panes. */
  flex: number;
  /** Share of the frame, 0–1. */
  ratio: number;
}

export interface StudioLayout {
  mode: StudioLayoutMode;
  axis: StudioSplitAxis;
  /** Which side the camera pane occupies in `split`. Ignored in `fullscreen`. */
  cameraSide: StudioSplitSide;
  /** Screen capture pane. In `fullscreen` this is the whole frame. */
  screen: StudioPaneLayout;
  /** Camera pane. In `fullscreen` this is an overlay, so `ratio` is 0. */
  camera: StudioPaneLayout;
  /** Gap between panes as a percentage of the frame's cross axis. */
  gapPct: number;
}

/** Flex weights are integers so the DOM never accumulates fractional-pixel drift. */
const TOTAL_FLEX = 1000;

export interface ResolveStudioLayoutOptions {
  mode: StudioLayoutMode;
  splitRatio?: number;
  axis?: StudioSplitAxis;
  cameraSide?: StudioSplitSide;
  /** Gap between panes, as a percentage of the frame's cross axis. */
  gapPct?: number;
}

export const DEFAULT_SPLIT_GAP_PCT = 2;

/**
 * Resolve a mode + ratio into concrete pane geometry.
 *
 * Pure: the same inputs always give the same numbers, which is what lets the
 * preview and an export pass agree about where the divider sits.
 */
export function resolveStudioLayout(options: ResolveStudioLayoutOptions): StudioLayout {
  const { mode } = options;
  const axis = options.axis ?? "horizontal";
  const cameraSide = options.cameraSide ?? "trailing";

  if (mode === "fullscreen") {
    // The camera is an overlay on top of the screen, so it gets no share of the
    // frame. Handing it flex anyway would make the overlay a flex child and
    // shrink the capture — the exact bug a "full screen" mode must not have.
    return {
      mode,
      axis,
      cameraSide,
      screen: { flex: TOTAL_FLEX, ratio: 1 },
      camera: { flex: 0, ratio: 0 },
      gapPct: 0,
    };
  }

  const cameraRatio = clampSplitRatio(options.splitRatio ?? DEFAULT_SPLIT_RATIO);
  const screenRatio = 1 - cameraRatio;

  return {
    mode,
    axis,
    cameraSide,
    screen: {
      flex: Math.round(screenRatio * TOTAL_FLEX),
      ratio: screenRatio,
    },
    camera: {
      flex: Math.round(cameraRatio * TOTAL_FLEX),
      ratio: cameraRatio,
    },
    gapPct: Math.max(0, options.gapPct ?? DEFAULT_SPLIT_GAP_PCT),
  };
}

/**
 * The flex-direction that stacks the panes along `axis`.
 *
 * `cameraSide` is expressed in reading order, not left/right, so it survives
 * the axis flip — "camera on the trailing edge" stays true whichever way the
 * panes stack.
 */
export function studioPaneFlexDirection(layout: StudioLayout): "row" | "row-reverse" | "column" | "column-reverse" {
  const trailingFirst = layout.cameraSide === "leading";
  if (layout.axis === "horizontal") return trailingFirst ? "row-reverse" : "row";
  return trailingFirst ? "column-reverse" : "column";
}

/** True when the panes are stacked along the vertical axis. */
export function isVerticalSplit(layout: StudioLayout): boolean {
  return layout.mode === "split" && layout.axis === "vertical";
}

/**
 * Drag a split divider back to a ratio.
 *
 * `deltaPct` is movement along the cross axis as a percentage of the frame, and
 * is signed in reading order: dragging toward the trailing edge grows the
 * camera pane.
 */
export function splitRatioFromDividerDrag(
  currentRatio: number,
  deltaPct: number,
  axis: StudioSplitAxis,
  cameraSide: StudioSplitSide
): number {
  if (!Number.isFinite(deltaPct) || deltaPct === 0) return clampSplitRatio(currentRatio);

  // Along the horizontal axis, +x moves toward the trailing (right) edge; along
  // the vertical axis +y moves toward the bottom, which is also trailing.
  let towardCamera = deltaPct;
  if (cameraSide === "leading") towardCamera = -deltaPct;

  return clampSplitRatio(currentRatio + towardCamera / 100);
}