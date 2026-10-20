/**
 * cameraPresentation.ts
 *
 * Presenter camera state machine: pip → panel → focus.
 *
 * `CameraOverlay` had exactly two pieces of internal state (`isDragging` and a
 * ref) and sized itself from a continuous `scale` float clamped to [0.4, 3].
 * That gives you a bubble you can nudge, but no way to say "I am presenting now,
 * put my face next to the screen" — the thing a presenter actually switches to
 * mid-recording.
 *
 * Three discrete modes, because a presenter picks a mode rather than a
 * magnification factor:
 *
 *   pip    compact preview bubble in a corner
 *   panel  a prominent side panel beside the capture
 *   focus  full-bleed camera
 *
 * The `panel` mode here is *not* the same thing as `studioLayout`'s `split`.
 * They compose: `split` decides the recorded frame's geometry, this decides how
 * the camera layer presents itself inside whatever frame it lands in.
 */

import { clampSplitRatio, DEFAULT_SPLIT_RATIO } from "@/lib/studioLayout";

export type CameraPresentationMode = "pip" | "panel" | "focus";

export const CAMERA_PRESENTATION_MODES: readonly CameraPresentationMode[] = [
  "pip",
  "panel",
  "focus",
] as const;

export const CAMERA_PRESENTATION_LABELS: Record<CameraPresentationMode, string> = {
  pip: "Bubble",
  panel: "Side panel",
  focus: "Full screen",
};

export const CAMERA_PRESENTATION_HINTS: Record<CameraPresentationMode, string> = {
  pip: "Compact preview bubble over the capture",
  panel: "Prominent panel beside the capture",
  focus: "Camera fills the frame",
};

/** Which corner the `pip` bubble occupies. */
export type CameraAnchor = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export const CAMERA_ANCHORS: readonly CameraAnchor[] = [
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
] as const;

export function nextCameraPresentationMode(mode: CameraPresentationMode): CameraPresentationMode {
  const index = CAMERA_PRESENTATION_MODES.indexOf(mode);
  return CAMERA_PRESENTATION_MODES[(index + 1) % CAMERA_PRESENTATION_MODES.length];
}

/** Which corner the user wants the bubble in when cycling anchors. */
export function nextCameraAnchor(anchor: CameraAnchor): CameraAnchor {
  const index = CAMERA_ANCHORS.indexOf(anchor);
  return CAMERA_ANCHORS[(index + 1) % CAMERA_ANCHORS.length];
}

/**
 * Bubble size in `pip`, as a fraction of the frame's short edge.
 *
 * Matches `BASE_CAMERA_SIZE_FRACTION` in `cameraKeyframes.ts` so that expanding
 * a bubble into a panel starts from the size the user was already looking at.
 */
export const PIP_SIZE_FRACTION = 0.22;

/** Camera's share of the frame in `panel`. Shares the split-layout bounds. */
export const PANEL_SIZE_FRACTION = DEFAULT_SPLIT_RATIO;

/** Which panel edge the camera occupies in `panel` mode. */
export type CameraPanelSide = "leading" | "trailing";

export interface CameraPresentationSpec {
  mode: CameraPresentationMode;
  /**
   * Top-left corner as a % of the frame's width/height. Ignored by `focus`,
   * which is always origin-aligned.
   */
  xPct: number;
  yPct: number;
  /** Width as a % of the frame's width. */
  widthPct: number;
  /**
   * Height as a % of the frame's *height* for `pip` and `focus`.
   *
   * `panel` instead sizes by width and derives height from its aspect ratio,
   * because a panel whose height is dictated by the frame would letterbox.
   */
  heightPct: number;
  /** CSS aspect-ratio for the surface. `null` = stretch to fill. */
  aspectRatio: string | null;
  /** Corner radius in px. `9999` is a circle. */
  borderRadiusPx: number;
  /** Corner the bubble is pinned to. Only meaningful for `pip`. */
  anchor: CameraAnchor;
  /** Panel edge for `panel`. Only meaningful for `panel`. */
  panelSide: CameraPanelSide;
  /** Whether the surface may be dragged. `focus` and `panel` are fixed. */
  draggable: boolean;
  /** Whether a caption row is shown beneath the feed. */
  showCaption: boolean;
}

export interface CameraPresentationOptions {
  /** Free-float position of the bubble in `pip`, as a % of the frame. */
  xPct?: number;
  yPct?: number;
  anchor?: CameraAnchor;
  panelSide?: CameraPanelSide;
  /** Override the panel's share of the frame. */
  sizeFraction?: number;
  /** Frame size, used to keep the `pip` bubble square. */
  containerWidth?: number;
  containerHeight?: number;
}

/**
 * Default top-left for an anchored bubble, in % of the frame.
 *
 * The bubble is sized as a fraction of the frame's short edge but *positioned* in
 * % of each axis it actually measures against, so `widthPct`/`heightPct` are
 * already resolved by the caller. Getting this wrong is what makes a 16:9 bubble
 * hang off the bottom edge.
 */
function anchorOrigin(
  anchor: CameraAnchor,
  widthPct: number,
  heightPct: number
): { xPct: number; yPct: number } {
  const right = anchor.endsWith("right");
  const bottom = anchor.startsWith("bottom");

  // Inset as a % of the frame, so the margin reads the same at every size.
  const marginPct = 4;

  return {
    xPct: right ? 100 - widthPct - marginPct : marginPct,
    yPct: bottom ? 100 - heightPct - marginPct : marginPct,
  };
}

/**
 * Resolve a presentation mode to concrete frame-relative geometry.
 *
 * Pure, so the preview (`CameraOverlay`) and any canvas consumer size the camera
 * identically from the same mode.
 */
export function cameraPresentationSpec(
  mode: CameraPresentationMode,
  options: CameraPresentationOptions = {}
): CameraPresentationSpec {
  const anchor = options.anchor ?? "bottom-right";
  const panelSide = options.panelSide ?? "trailing";

  if (mode === "focus") {
    return {
      mode,
      xPct: 0,
      yPct: 0,
      widthPct: 100,
      heightPct: 100,
      aspectRatio: null,
      borderRadiusPx: 0,
      anchor,
      panelSide,
      // Nothing to drag: the surface is the frame.
      draggable: false,
      showCaption: false,
    };
  }

  if (mode === "panel") {
    const fraction = clampSplitRatio(options.sizeFraction ?? PANEL_SIZE_FRACTION);
    const leading = panelSide === "leading";
    return {
      mode,
      xPct: leading ? 0 : 100 - fraction * 100,
      yPct: 0,
      widthPct: fraction * 100,
      // Height is left to the frame — a panel spans the full cross axis.
      heightPct: 100,
      // 4:3 is the least awkward crop for a face; 16:9 letterboxes a presenter
      // into a stripe.
      aspectRatio: null,
      borderRadiusPx: 0,
      anchor,
      panelSide,
      draggable: false,
      showCaption: true,
    };
  }

  // pip
  const containerW = options.containerWidth ?? 1920;
  const containerH = options.containerHeight ?? 1080;
  const sizePx = Math.min(containerW, containerH) * PIP_SIZE_FRACTION;

  // A square bubble has to be expressed as a *different* percentage on each
  // axis, because the two axes have different lengths. Both resolve to the same
  // pixel size, which is what keeps it circular rather than elliptical.
  const widthPct = (sizePx / containerW) * 100;
  const heightPct = (sizePx / containerH) * 100;

  const freeX = options.xPct;
  const freeY = options.yPct;

  const origin =
    freeX == null || freeY == null
      ? anchorOrigin(anchor, widthPct, heightPct)
      : { xPct: freeX, yPct: freeY };

  return {
    mode,
    xPct: origin.xPct,
    yPct: origin.yPct,
    widthPct,
    heightPct,
    // A square box keeps the rounded shell circular; letting the two ratios
    // disagree turns the bubble into an ellipse.
    aspectRatio: "1 / 1",
    borderRadiusPx: 9999,
    anchor,
    panelSide,
    draggable: true,
    showCaption: false,
  };
}

/**
 * Convert a spec + frame size into a pixel rect for `canvas.drawImage`.
 *
 * The export compositor needs pixels, the preview needs percentages; both come
 * from the same spec so the bubble lands in the same place either way.
 */
export function cameraPresentationPxRect(
  spec: CameraPresentationSpec,
  containerWidth: number,
  containerHeight: number
): { x: number; y: number; width: number; height: number } {
  return {
    x: (spec.xPct / 100) * containerWidth,
    y: (spec.yPct / 100) * containerHeight,
    width: (spec.widthPct / 100) * containerWidth,
    height: (spec.heightPct / 100) * containerHeight,
  };
}

/**
 * Easing + duration for the mode change.
 *
 * One spring for all three transitions so switching modes feels like the same
 * control moving, not three different effects.
 */
export const CAMERA_MODE_TRANSITION = {
  durationSec: 0.42,
  ease: "cubic-bezier(0.23, 1, 0.32, 1)",
} as const;