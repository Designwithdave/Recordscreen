/**
 * What actually bounds the facecam bubble, in each mode, and whether Free Float
 * really escapes the cover card.
 *
 * The travel maths is pure, so this can be settled without a browser: given the
 * scene and card geometry the editor computes, where can the bubble's edges
 * actually land? The answer is asserted against the scene rectangle rather than
 * against the card, because "can it reach the scene corner" is the user-visible
 * question and the card rectangle is an implementation detail.
 */

import { describe, expect, it } from "vitest";

import {
  cameraBubbleSize,
  cameraPxRect,
  cameraSceneLayout,
  cameraTravelRangeForScene,
  cameraTravelRangeForZone,
  clampCameraPosition,
  type CameraKeyframe,
} from "./cameraKeyframes";
import { fitSizeWithinBounds } from "@/components/recorder/editorUtils";

/** Realistic 1280x720 scene with a 1920x1080 source and a 24px scene padding. */
const SCENE = { width: 1280, height: 720 };
const PADDING = 24;
const SOURCE = { width: 1920, height: 1080 };
const SCALE = 1;

/**
 * Mirrors the editor's derivation: the padded frame is the stage minus the
 * padding, and the card is contain-fitted into that.
 */
function layout() {
  const frame = {
    width: SCENE.width - PADDING * 2,
    height: SCENE.height - PADDING * 2,
  };
  const card = fitSizeWithinBounds(
    SOURCE.width / SOURCE.height,
    frame.width,
    frame.height,
  );
  const scene = cameraSceneLayout(
    frame.width,
    frame.height,
    card.width,
    card.height,
    PADDING,
  );
  if (!scene) throw new Error("expected a scene layout");
  return { frame, card, scene };
}

function bubbleState(x: number, y: number): CameraKeyframe {
  return { time: 0, x, y, scale: SCALE, visible: true };
}

describe("facecam bubble bounds", () => {
  it("derives the scene as the full stage, not the padded frame", () => {
    const { scene, card } = layout();
    expect(scene.scene.width).toBeCloseTo(SCENE.width, 6);
    expect(scene.scene.height).toBeCloseTo(SCENE.height, 6);
    expect(scene.scene.left).toBe(0);
    expect(scene.scene.top).toBe(0);
    // The card is inset inside it — that inset is the whole point of free float.
    expect(scene.card.left).toBeGreaterThan(0);
    expect(scene.card.width).toBeLessThan(scene.scene.width);
    expect(card.width).toBeCloseTo(scene.card.width, 6);
  });

  it("keeps the bubble inside the CARD when free float is off", () => {
    const { scene, card } = layout();
    // `undefined` travel is what the editor passes for the restricted mode.
    const state = bubbleState(-999, -999);
    const rect = cameraPxRect(state, card.width, card.height, undefined);

    expect(rect.x).toBe(0);
    expect(rect.y).toBe(0);

    const far = cameraPxRect(bubbleState(999, 999), card.width, card.height);
    expect(far.x + far.width).toBeLessThanOrEqual(card.width + 1e-9);
    expect(far.y + far.height).toBeLessThanOrEqual(card.height + 1e-9);
    expect(scene.card.width).toBeCloseTo(card.width, 6);
  });

  it("lets free float reach every scene corner", () => {
    const { scene, card } = layout();
    const bubblePx = cameraBubbleSize(scene.card.width, scene.card.height, SCALE);
    const travel = cameraTravelRangeForZone(scene.card, scene.scene, bubblePx);

    const extremes = [
      { x: travel.minXPct, y: travel.minYPct },
      { x: travel.maxXPct, y: travel.minYPct },
      { x: travel.minXPct, y: travel.maxYPct },
      { x: travel.maxXPct, y: travel.maxYPct },
    ];

    for (const corner of extremes) {
      const rect = cameraPxRect(
        bubbleState(corner.x, corner.y),
        card.width,
        card.height,
        travel,
      );
      // Place it in the scene the way `cameraFreePlacement` does.
      const sceneX = scene.card.left + rect.x;
      const sceneY = scene.card.top + rect.y;

      expect(sceneX).toBeGreaterThanOrEqual(-1e-9);
      expect(sceneY).toBeGreaterThanOrEqual(-1e-9);
      expect(sceneX + rect.width).toBeLessThanOrEqual(scene.scene.width + 1e-9);
      expect(sceneY + rect.height).toBeLessThanOrEqual(scene.scene.height + 1e-9);
    }
  });

  it("reaches the scene edges exactly, not merely the card edges", () => {
    // The regression this guards: a travel range built from the card (or from the
    // padded frame) instead of the scene would leave the bubble stuck at the
    // card's border, which is the "free float still feels restricted" symptom.
    const { scene } = layout();
    const travel = cameraTravelRangeForScene(scene.scene, scene.card, SCALE);
    const card = { width: scene.card.width, height: scene.card.height };

    const topLeft = cameraPxRect(
      bubbleState(travel.minXPct, travel.minYPct),
      card.width,
      card.height,
      travel,
    );
    expect(scene.card.left + topLeft.x).toBeCloseTo(0, 6);
    expect(scene.card.top + topLeft.y).toBeCloseTo(0, 6);

    const bottomRight = cameraPxRect(
      bubbleState(travel.maxXPct, travel.maxYPct),
      card.width,
      card.height,
      travel,
      // `cameraBubbleSize` is what the export uses for the same range.
    );
    expect(
      scene.card.left + bottomRight.x + bottomRight.width,
    ).toBeCloseTo(scene.scene.width, 6);
    expect(
      scene.card.top + bottomRight.y + bottomRight.height,
    ).toBeCloseTo(scene.scene.height, 6);
  });

  it("gives the preview and the export the same free-float range", () => {
    // The preview builds its range from `cameraTravelRangeForZone(card, scene)`
    // and the export from `cameraTravelRangeForScene(canvas, card)`. If those two
    // ever disagree, a bubble placed in the preview lands somewhere else on the
    // exported frame.
    const { scene } = layout();
    const bubblePx = cameraBubbleSize(scene.card.width, scene.card.height, SCALE);
    const fromPreview = cameraTravelRangeForZone(scene.card, scene.scene, bubblePx);
    const fromExport = cameraTravelRangeForScene(scene.scene, scene.card, SCALE);
    expect(fromPreview).toEqual(fromExport);
  });

  it("clamps a drag to the same range it will render into", () => {
    const { scene, card } = layout();
    const travel = cameraTravelRangeForZone(
      scene.card,
      scene.scene,
      cameraBubbleSize(scene.card.width, scene.card.height, SCALE),
    );

    const clamped = clampCameraPosition(-500, -500, SCALE, travel);
    expect(clamped.x).toBeCloseTo(travel.minXPct, 6);
    expect(clamped.y).toBeCloseTo(travel.minYPct, 6);

    const far = clampCameraPosition(500, 500, SCALE, travel);
    expect(far.x).toBeCloseTo(travel.maxXPct, 6);
    expect(far.y).toBeCloseTo(travel.maxYPct, 6);

    // …and the rendered rect for the clamped value must respect the same edges.
    const rect = cameraPxRect(
      bubbleState(clamped.x, clamped.y),
      card.width,
      card.height,
      travel,
    );
    expect(scene.card.left + rect.x).toBeCloseTo(0, 6);
  });
});
