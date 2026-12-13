import { describe, expect, it } from "vitest";
import { joinClipEdits } from "./joinedRecording";

const zoom = (time: number) => ({ time, originX: 0.5, originY: 0.5, scale: 2, duration: 0.5, easing: "ease-in-out", source: "manual" }) as never;
const cam = (time: number) => ({ time, x: 10, y: 10, width: 20, height: 20 }) as never;

describe("joinClipEdits", () => {
  it("moves each clip's keyframes to its place and drops ones outside the trim", () => {
    const out = joinClipEdits(
      [
        { zoomKeyframes: [zoom(0.2), zoom(1), zoom(2.9)], cameraKeyframes: [cam(0.5)] },
        { zoomKeyframes: [zoom(0.5)], cameraKeyframes: [cam(0)] },
      ],
      { offsets: [0, 2], durations: [2, 3], trimStarts: [0.5, 0] }
    );
    expect(out.zoomKeyframes.map((k: { time: number }) => +k.time.toFixed(2))).toEqual([0.5, 2.5]);
    expect(out.cameraKeyframes.map((k: { time: number }) => k.time)).toEqual([0, 2]);
  });
});
