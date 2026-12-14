import { describe, expect, it } from "vitest";
import type { TimelineClip, TimelineState } from "@/lib/timelineState";
import {
  buildDerivedEffects,
  buildDerivedTransitions,
  buildTimelineLanes,
  getLaneTypeForClipType,
  getMagneticTime,
  getMajorStep,
  getMinorDivisions,
  getVisibleClips,
  getVisibleMarkers,
  isClipSelectedInLane,
  snapTime,
} from "./timelineCore";

const baseState: TimelineState = {
  currentTime: 0,
  duration: 10,
  tracks: [],
  clips: [],
};

describe("timelineCore", () => {
  describe("buildTimelineLanes", () => {
    it("creates a video lane containing screen, camera, annotation and laser clips", () => {
      const state: TimelineState = {
        ...baseState,
        tracks: [
          { id: "screen-track", type: "video", label: "Screen" },
          { id: "camera-track", type: "camera", label: "Camera" },
          { id: "annotation-track", type: "annotation", label: "Annotations" },
          { id: "laser-track", type: "laser", label: "Laser" },
        ],
        clips: [
          {
            id: "screen-clip",
            trackId: "screen-track",
            type: "video",
            label: "Screen",
            start: 0,
            end: 10,
            keyframes: [],
          },
          {
            id: "camera-clip",
            trackId: "camera-track",
            type: "camera",
            label: "Camera",
            start: 0,
            end: 10,
            keyframes: [],
          },
          {
            id: "annotation-clip",
            trackId: "annotation-track",
            type: "annotation",
            label: "Annotations",
            start: 0,
            end: 10,
            keyframes: [],
          },
          {
            id: "laser-clip",
            trackId: "laser-track",
            type: "laser",
            label: "Laser",
            start: 0,
            end: 10,
            keyframes: [],
          },
        ],
      };

      const lanes = buildTimelineLanes(state);
      const videoLane = lanes.find((lane) => lane.id === "video")!;
      expect(videoLane.clips.map((c) => c.id)).toEqual([
        "screen-clip",
        "camera-clip",
        "annotation-clip",
        "laser-clip",
      ]);
    });

    it("keeps the audio lane empty so it only renders the waveform", () => {
      const state: TimelineState = {
        ...baseState,
        clips: [
          {
            id: "screen-clip",
            trackId: "screen-track",
            type: "video",
            label: "Screen",
            start: 0,
            end: 10,
            keyframes: [],
          },
        ],
      };

      const lanes = buildTimelineLanes(state);
      const audioLane = lanes.find((lane) => lane.id === "audio")!;
      expect(audioLane.clips).toHaveLength(0);
    });

    it("always creates empty effects and captions lanes as drop targets", () => {
      const lanes = buildTimelineLanes(baseState);
      const effectsLane = lanes.find((lane) => lane.id === "effects")!;
      const captionsLane = lanes.find((lane) => lane.id === "captions")!;
      expect(effectsLane.clips).toHaveLength(0);
      expect(effectsLane.emptyLabel).toBe("No effects");
      expect(captionsLane.clips).toHaveLength(0);
      expect(captionsLane.emptyLabel).toBe("No captions");
    });

    it("creates a separate lane for each presentation clip", () => {
      const state: TimelineState = {
        ...baseState,
        clips: [
          {
            id: "pres-1",
            trackId: "presentation-track",
            type: "presentation",
            label: "Intro",
            start: 1,
            end: 3,
            keyframes: [],
          },
          {
            id: "pres-2",
            trackId: "presentation-track",
            type: "presentation",
            label: "Outro",
            start: 7,
            end: 9,
            keyframes: [],
          },
        ],
      };

      const lanes = buildTimelineLanes(state);
      const presentationLanes = lanes.filter((lane) => lane.type === "presentation");
      expect(presentationLanes).toHaveLength(2);
      expect(presentationLanes[0].label).toBe("Intro");
      expect(presentationLanes[1].label).toBe("Outro");
    });
  });

  describe("getLaneTypeForClipType", () => {
    it("maps video clips to the video lane", () => {
      expect(getLaneTypeForClipType("video")).toBe("video");
    });

    it("maps presentation clips to the presentation lane", () => {
      expect(getLaneTypeForClipType("presentation")).toBe("presentation");
    });

    it("maps all other clip types to the effects lane", () => {
      expect(getLaneTypeForClipType("camera")).toBe("effects");
      expect(getLaneTypeForClipType("annotation")).toBe("effects");
      expect(getLaneTypeForClipType("laser")).toBe("effects");
      expect(getLaneTypeForClipType("overlay")).toBe("effects");
    });
  });

  describe("isClipSelectedInLane", () => {
    it("matches only when both id and lane type agree", () => {
      expect(isClipSelectedInLane({ id: "c1", type: "video" }, "c1", "video")).toBe(true);
      expect(isClipSelectedInLane({ id: "c1", type: "video" }, "c1", "audio")).toBe(false);
      expect(isClipSelectedInLane({ id: "c1", type: "video" }, "c2", "video")).toBe(false);
      expect(isClipSelectedInLane(null, "c1", "video")).toBe(false);
    });
  });

  describe("getVisibleClips", () => {
    const clips: TimelineClip[] = [
      { id: "a", trackId: "t", type: "video", label: "A", start: 0, end: 2, keyframes: [] },
      { id: "b", trackId: "t", type: "video", label: "B", start: 3, end: 5, keyframes: [] },
      { id: "c", trackId: "t", type: "video", label: "C", start: 8, end: 10, keyframes: [] },
    ];

    it("returns clips that overlap the visible time range", () => {
      // At 120px/s with a 240px pad, the visible span is 1s..7s; clips a and b overlap.
      const visible = getVisibleClips(clips, { left: 360, width: 240 }, 120);
      expect(visible.map((c) => c.id)).toEqual(["a", "b"]);
    });

    it("excludes clips that are completely outside the padded viewport", () => {
      const visible = getVisibleClips(clips, { left: 960, width: 240 }, 120);
      expect(visible.map((c) => c.id)).toEqual(["c"]);
    });
  });

  describe("getVisibleMarkers", () => {
    const markers = [
      { id: "m1", time: 1 },
      { id: "m2", time: 6 },
      { id: "m3", time: 11 },
    ];

    it("returns markers inside the visible time range", () => {
      // At 120px/s the padded viewport covers 2s..7s, isolating m2.
      const visible = getVisibleMarkers(markers, { left: 480, width: 120 }, 120);
      expect(visible.map((m) => m.id)).toEqual(["m2"]);
    });

    it("includes markers within the padding region", () => {
      // Padded viewport covers 5s..11s and pulls in m2 and m3.
      const visible = getVisibleMarkers(markers, { left: 840, width: 240 }, 120);
      expect(visible.map((m) => m.id)).toEqual(["m2", "m3"]);
    });
  });

  describe("snapTime", () => {
    it("snaps to the nearest step", () => {
      expect(snapTime(1.23, 0.5)).toBe(1);
      expect(snapTime(1.26, 0.5)).toBe(1.5);
    });

    it("returns the original time for non-positive steps", () => {
      expect(snapTime(1.23, 0)).toBe(1.23);
      expect(snapTime(1.23, -1)).toBe(1.23);
    });
  });

  describe("getMagneticTime", () => {
    it("snaps to the nearest magnetic point when within threshold", () => {
      expect(getMagneticTime(1.05, 14, 60, [1, 2], (t) => t)).toBe(1);
    });

    it("falls back to the regular snap function when no point is close enough", () => {
      expect(getMagneticTime(1.4, 14, 60, [1, 2], (t) => Math.round(t))).toBe(1);
    });

    it("ignores snap points when none are provided", () => {
      expect(getMagneticTime(1.4, 14, 60, [], (t) => Math.round(t))).toBe(1);
    });
  });

  describe("getMajorStep", () => {
    it("increases the step as the zoom scale decreases", () => {
      expect(getMajorStep(120, 60)).toBe(1);
      expect(getMajorStep(60, 60)).toBe(2);
      expect(getMajorStep(10, 60)).toBe(10);
      expect(getMajorStep(1, 60)).toBe(120);
    });
  });

  describe("getMinorDivisions", () => {
    it("returns sensible subdivisions for each major step", () => {
      expect(getMinorDivisions(0.5, 60, 60)).toBe(2);
      expect(getMinorDivisions(1, 60, 60)).toBe(2);
      expect(getMinorDivisions(5, 60, 60)).toBe(5);
      expect(getMinorDivisions(60, 60, 60)).toBe(4);
    });
  });

  describe("buildDerivedTransitions", () => {
    it("passes transitions through unchanged", () => {
      const transitions = [
        {
          id: "t1",
          trackId: "screen-track",
          clipIds: ["a", "b"] as [string, string],
          start: 2,
          end: 3,
          duration: 1,
          label: "Fade",
        },
      ];
      const state: TimelineState = { ...baseState, transitions };
      expect(buildDerivedTransitions(state)).toEqual(transitions);
    });
  });

  describe("buildDerivedEffects", () => {
    it("returns effects with id, trackId, start, type and label", () => {
      const state: TimelineState = {
        ...baseState,
        effects: [
          {
            id: "e1",
            trackId: "screen-track",
            clipId: "screen-clip",
            start: 1,
            end: 4,
            type: "zoom",
            label: "Push in",
          },
        ],
      };

      expect(buildDerivedEffects(state)).toEqual([
        { id: "e1", trackId: "screen-track", start: 1, type: "zoom", label: "Push in" },
      ]);
    });
  });
});
