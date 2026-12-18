import { beforeEach, describe, expect, it } from "vitest";
import { normalizeLayoutSegments } from "@/lib/cameraLayouts";
import {
  __setRecordingLayoutClock,
  setRecordingLayout,
  syncLayoutTakeWithRecorder,
  takeLayoutSegments,
  useRecordingLayoutStore,
} from "./recordingLayoutStore";

let t = 0;
__setRecordingLayoutClock(() => t);

function reset() {
  t = 0;
  syncLayoutTakeWithRecorder("recording", "idle");
  useRecordingLayoutStore.setState({ layout: "overlay", switches: [], inTake: false });
}

describe("recordingLayoutStore", () => {
  beforeEach(reset);

  it("an overlay-only take gives the editor's default (no segments)", () => {
    syncLayoutTakeWithRecorder("countdown", "recording");
    t = 5000;
    syncLayoutTakeWithRecorder("recording", "processing");
    expect(takeLayoutSegments()).toEqual([]);
  });

  it("the layout picked before recording starts the take", () => {
    setRecordingLayout("split");
    syncLayoutTakeWithRecorder("countdown", "recording");
    t = 4000;
    syncLayoutTakeWithRecorder("recording", "processing");
    const segments = normalizeLayoutSegments(takeLayoutSegments(), 4);
    expect(segments.map((s) => [s.start, s.end, s.layout])).toEqual([[0, 4, "split"]]);
  });

  it("switches during a take are stamped with recording time, pauses excluded", () => {
    syncLayoutTakeWithRecorder("countdown", "recording");
    t = 2000;
    setRecordingLayout("camera-full");
    t = 3000;
    syncLayoutTakeWithRecorder("recording", "paused");
    t = 13000; // 10 s paused
    syncLayoutTakeWithRecorder("paused", "recording");
    t = 14000;
    setRecordingLayout("split");
    t = 16000;
    syncLayoutTakeWithRecorder("recording", "processing");
    const segments = normalizeLayoutSegments(takeLayoutSegments(), 6);
    expect(segments.map((s) => [s.start, s.end, s.layout])).toEqual([
      [0, 2, "overlay"],
      [2, 4, "camera-full"],
      [4, 6, "split"],
    ]);
  });

  it("rapid switches collapse into the last one", () => {
    syncLayoutTakeWithRecorder("countdown", "recording");
    t = 2000;
    setRecordingLayout("camera-full");
    t = 2100;
    setRecordingLayout("split");
    expect(useRecordingLayoutStore.getState().switches).toEqual([
      { time: 0, layout: "overlay" },
      { time: 2.1, layout: "split" },
    ]);
  });

  it("a switch right at the start replaces the first layout", () => {
    syncLayoutTakeWithRecorder("countdown", "recording");
    t = 100;
    setRecordingLayout("split");
    expect(useRecordingLayoutStore.getState().switches).toEqual([{ time: 0, layout: "split" }]);
  });

  it("the next take starts from the layout you ended on", () => {
    syncLayoutTakeWithRecorder("countdown", "recording");
    t = 2000;
    setRecordingLayout("screen-only");
    syncLayoutTakeWithRecorder("recording", "processing");
    syncLayoutTakeWithRecorder("countdown", "recording");
    expect(useRecordingLayoutStore.getState().switches).toEqual([{ time: 0, layout: "screen-only" }]);
  });
});

describe("overlay bubble shape", () => {
  it("maps Circle / Rectangle onto the editor's roundness and remembers the pick", async () => {
    const { roundnessForBubbleShape, setRecordingBubbleShape } = await import("./recordingLayoutStore");
    const { LEGACY_RECTANGLE_ROUNDNESS } = await import("@/lib/cameraStyle");
    expect(roundnessForBubbleShape("circle")).toBe(1);
    expect(roundnessForBubbleShape("square")).toBe(LEGACY_RECTANGLE_ROUNDNESS);
    expect(roundnessForBubbleShape("vertical")).toBe(LEGACY_RECTANGLE_ROUNDNESS);
    setRecordingBubbleShape("vertical");
    expect(useRecordingLayoutStore.getState().bubbleShape).toBe("vertical");
    setRecordingBubbleShape("circle");
    expect(useRecordingLayoutStore.getState().bubbleShape).toBe("circle");
  });
});
