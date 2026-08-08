import { describe, expect, it } from "vitest";
import { clampViewport, createZoomEngineState, updateZoomEngine, viewportForCursor, gridCellForCursor } from "./engine";

const W = 1920;
const H = 1080;
const DT = 1 / 60;

/** Run the engine for enough frames that the lerp/spring converge. */
function settle(state: ReturnType<typeof createZoomEngineState>, frames = 240, startNow = 0) {
  let s = state;
  for (let i = 0; i < frames; i++) {
    s = updateZoomEngine(s, W, H, startNow + i * 16);
  }
  return s;
}

describe("dynamic zoom engine", () => {
  it("never lets a zoomed viewport exceed the capture bounds", () => {
    expect(clampViewport(-20, 1920, 2)).toBe(0);
    expect(clampViewport(3000, 1920, 2)).toBe(960);
    expect(clampViewport(500, 1920, 1)).toBe(0);
  });

  it("centers on a cursor while respecting edges", () => {
    expect(viewportForCursor(960, 1920, 2)).toBe(480);
    expect(viewportForCursor(0, 1920, 2)).toBe(0);
  });

  it("maps cursor positions into a 3×3 grid", () => {
    expect(gridCellForCursor(0, 1920, 3)).toBe(0);
    expect(gridCellForCursor(1920, 1920, 3)).toBe(2);
    expect(gridCellForCursor(960, 1920, 3)).toBe(1);
  });

  it("returns the off preset to a native full-screen viewport", () => {
    const state = createZoomEngineState("off");
    state.zoom = 2; state.viewportX = 200; state.viewportY = 100; state.deltaTime = DT;
    const settled = settle(state);
    expect(settled.zoom).toBe(1);
    expect(settled.viewportX).toBe(0);
    expect(settled.viewportY).toBe(0);
  });

  it("focus-click zooms toward a click and settles back to full-screen after the window", () => {
    const s = createZoomEngineState("focus-click");
    s.deltaTime = DT;
    s.cursorScreenX = 960; s.cursorScreenY = 540;
    s.lastClickTime = 0; s.previousClickTime = -Infinity;

    const midClick = updateZoomEngine(s, W, H, 300);
    expect(midClick.targetZoom).toBeGreaterThan(1);
    expect(midClick.targetViewportX).toBeGreaterThan(0);

    // Move the cursor far away and run well past the 900ms focus window.
    s.cursorScreenX = 1600; s.cursorScreenY = 900;
    const settled = settle(s, 180, 2000);
    expect(settled.zoom).toBe(1);
    expect(settled.viewportX).toBe(0);
    expect(settled.viewportY).toBe(0);
  });

  it("focus-click boosts to doubleClickZoom on a double-click", () => {
    let s = createZoomEngineState("focus-click");
    s.deltaTime = DT;
    s.cursorScreenX = 960; s.cursorScreenY = 540;
    s.lastClickTime = 0; s.previousClickTime = -Infinity;
    s = updateZoomEngine(s, W, H, 0);

    s.lastClickTime = 250; s.previousClickTime = 0;
    const boosted = updateZoomEngine(s, W, H, 300);
    expect(boosted.targetZoom).toBe(2);

    const expired = updateZoomEngine(s, W, H, 250 + 1000);
    expect(expired.targetZoom).toBe(1);
  });

  it("manual zoom follows the hotkey, not the mouse button", () => {
    const s = createZoomEngineState("manual");
    s.deltaTime = DT;
    s.cursorScreenX = 960; s.cursorScreenY = 540;

    s.isMouseDown = true; s.isManualHotkeyPressed = false;
    expect(updateZoomEngine(s, W, H, 0).targetZoom).toBe(1);

    s.isMouseDown = false; s.isManualHotkeyPressed = true;
    expect(updateZoomEngine(s, W, H, 0).targetZoom).toBe(2);
  });

  it("cinematic-pan pans the viewport toward the cursor's grid cell", () => {
    let s = createZoomEngineState("cinematic-pan");
    s.deltaTime = DT;
    s.cursorScreenX = 200; s.cursorScreenY = 150;
    const next = updateZoomEngine(s, W, H, 0);
    expect(next.currentGridCell).toEqual({ x: 0, y: 0 });
    expect(next.targetZoom).toBeGreaterThan(1);

    s = settle(next, 120);
    expect(s.viewportX).toBeLessThan(W / 2);
    expect(s.viewportY).toBeLessThan(H / 2);

    s.cursorScreenX = 1800; s.cursorScreenY = 150;
    const panned = settle(updateZoomEngine(s, W, H, 2000), 120, 2000);
    expect(panned.currentGridCell).toEqual({ x: 2, y: 0 });
    expect(panned.viewportX).toBeGreaterThan(400);
  });

  it("auto holds focus while hovering, then eases back to a frozen full-screen viewport", () => {
    let s = createZoomEngineState("auto");
    s.deltaTime = DT;
    s.cursorScreenX = 960; s.cursorScreenY = 540;
    s = updateZoomEngine(s, W, H, 0);

    // Drift 1px/frame — under the 3px movement threshold, so the camera holds
    // focus for the cinematic hold period and only then returns to rest.
    for (let i = 0; i < 400; i++) {
      s.cursorScreenX = 961 + i; s.cursorScreenY = 540;
      s = updateZoomEngine(s, W, H, (i + 1) * 16);
    }

    expect(s.idleTimer).toBeGreaterThan(1500);
    expect(s.zoom).toBe(1);
    expect(s.viewportX).toBe(0);
    expect(s.viewportY).toBe(0);
    expect(s.targetViewportX).toBe(0);
    expect(s.targetViewportY).toBe(0);

    // Targets stay frozen while the cursor keeps idling.
    for (let i = 0; i < 60; i++) {
      s.cursorScreenX = 961 + 400 + i; s.cursorScreenY = 540;
      s = updateZoomEngine(s, W, H, (401 + i) * 16);
      expect(s.targetViewportX).toBe(0);
      expect(s.targetViewportY).toBe(0);
    }
  });

  it("auto pushes in and holds focus on hover, then eases back out", () => {
    let s = createZoomEngineState("auto");
    s.deltaTime = DT;
    s.cursorScreenX = 960; s.cursorScreenY = 540;
    s = updateZoomEngine(s, W, H, 0);

    // Hover without moving: focus delay (300ms), then a cinematic push-in.
    for (let i = 0; i < 90; i++) {
      s = updateZoomEngine(s, W, H, (i + 1) * 16);
    }
    expect(s.autoZoomState.phase).toBe("focused");
    expect(s.zoom).toBeGreaterThan(1.3);

    // Focus is held through the hold window rather than released early.
    for (let i = 90; i < 140; i++) {
      s = updateZoomEngine(s, W, H, (i + 1) * 16);
    }
    expect(s.autoZoomState.phase).toBe("focused");
    expect(s.zoom).toBeGreaterThan(1.4);

    // After the hold expires the camera eases back to a frozen full-screen rest.
    for (let i = 140; i < 500; i++) {
      s = updateZoomEngine(s, W, H, (i + 1) * 16);
    }
    expect(s.autoZoomState.phase).toBe("idle");
    expect(s.zoom).toBe(1);
    expect(s.viewportX).toBe(0);
    expect(s.viewportY).toBe(0);
  });

  it("spotlight never moves the camera off a full-screen viewport", () => {
    let s = createZoomEngineState("spotlight");
    s.deltaTime = DT;
    s.cursorScreenX = 500; s.cursorScreenY = 300;
    for (let i = 0; i < 240; i++) {
      s = updateZoomEngine(s, W, H, (i + 1) * 16);
      expect(s.zoom).toBe(1);
      expect(s.viewportX).toBe(0);
      expect(s.viewportY).toBe(0);
    }
  });

  it("settles the camera to full-screen within 60 frames of switching auto -> off", () => {
    let s = createZoomEngineState("auto");
    s.deltaTime = DT;
    s.cursorScreenX = 960; s.cursorScreenY = 540;
    for (let i = 0; i < 30; i++) s = updateZoomEngine(s, W, H, (i + 1) * 16);
    expect(s.zoom).toBeGreaterThan(1.001);

    s.activePreset = "off";
    let settledAt = -1;
    let s2 = s;
    for (let i = 0; i < 60; i++) {
      s2 = updateZoomEngine(s2, W, H, 3000 + (i + 1) * 16);
      if (settledAt < 0 && s2.zoom === 1 && s2.viewportX === 0 && s2.viewportY === 0) {
        settledAt = i + 1;
      }
    }
    expect(settledAt).toBeGreaterThan(0);
    expect(settledAt).toBeLessThanOrEqual(60);
    expect(s2.zoom).toBe(1);
    expect(s2.viewportX).toBe(0);
    expect(s2.viewportY).toBe(0);
  });

  it("clamps the viewport so a zoomed camera at the (0,0) corner never goes negative", () => {
    let s = createZoomEngineState("auto");
    s.deltaTime = DT;
    s.cursorScreenX = 0; s.cursorScreenY = 0;
    s.zoom = 2.5; s.targetZoom = 2.5;
    s.viewportX = 200; s.viewportY = 120;
    s.targetViewportX = 0; s.targetViewportY = 0;

    for (let i = 0; i < 240; i++) {
      s = updateZoomEngine(s, W, H, (i + 1) * 16);
      expect(s.viewportX).toBeGreaterThanOrEqual(0);
      expect(s.viewportY).toBeGreaterThanOrEqual(0);
    }
    expect(s.viewportX).toBe(0);
    expect(s.viewportY).toBe(0);
  });

  it("decays spring velocity below 0.01 within 120 frames in auto", () => {
    let s = createZoomEngineState("auto");
    s.deltaTime = DT;
    s.cursorScreenX = 960; s.cursorScreenY = 540;
    for (let i = 0; i < 120; i++) s = updateZoomEngine(s, W, H, (i + 1) * 16);
    expect(Math.abs(s.velocityX)).toBeLessThan(0.01);
    expect(Math.abs(s.velocityY)).toBeLessThan(0.01);
  });
});
