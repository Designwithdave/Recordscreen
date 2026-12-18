import { describe, expect, it } from "vitest";
import {
  ANNOTATION_CLIP_ID,
  ANNOTATION_TRACK_ID,
  CAMERA_CLIP_ID,
  CAMERA_TRACK_ID,
  LASER_CLIP_ID,
  LASER_TRACK_ID,
  SCREEN_CLIP_ID,
  SCREEN_TRACK_ID,
  buildEditorTimelineState,
  cameraKeyframesToTimelineKeyframes,
  extractSourceSegments,
  getClipById,
  getTrackClips,
  getTransformAtTime,
  sanitizeTimelineState,
  setTimelineCurrentTime,
  timelineKeyframesToCameraKeyframes,
  timelineKeyframesToZoomKeyframes,
  updateClip,
  zoomKeyframesToTimelineKeyframes,
} from "./timelineState";

describe("timelineState", () => {
  describe("setTimelineCurrentTime", () => {
    it("moves only the playhead, keeping clip objects (and memos built on them) as they are", () => {
      const state = buildEditorTimelineState({ currentTime: 0, duration: 10, recordedVideoUrl: "blob://screen" });
      const next = setTimelineCurrentTime(state, 4.2);
      expect(next.currentTime).toBe(4.2);
      expect(next.clips).toBe(state.clips);
      expect(getClipById(next, SCREEN_CLIP_ID)).toBe(getClipById(state, SCREEN_CLIP_ID));
      expect(setTimelineCurrentTime(next, 4.2)).toBe(next);
    });

    it("clamps the playhead to the timeline", () => {
      const state = buildEditorTimelineState({ currentTime: 0, duration: 10, recordedVideoUrl: "blob://screen" });
      expect(setTimelineCurrentTime(state, 25).currentTime).toBe(10);
      expect(setTimelineCurrentTime(state, -3).currentTime).toBe(0);
    });
  });

  describe("buildEditorTimelineState", () => {
    it("creates the default screen track and clip when only a screen recording is provided", () => {
      const state = buildEditorTimelineState({
        currentTime: 0,
        duration: 10,
        recordedVideoUrl: "blob://screen",
      });

      expect(state.duration).toBe(10);
      expect(state.tracks.map((t) => t.id)).toEqual([
        SCREEN_TRACK_ID,
        ANNOTATION_TRACK_ID,
        LASER_TRACK_ID,
        "presentation-track",
      ]);
      expect(state.clips.map((c) => c.id)).toEqual([
        SCREEN_CLIP_ID,
        ANNOTATION_CLIP_ID,
        LASER_CLIP_ID,
      ]);

      const screenClip = getClipById(state, SCREEN_CLIP_ID)!;
      expect(screenClip.trackId).toBe(SCREEN_TRACK_ID);
      expect(screenClip.type).toBe("video");
      expect(screenClip.start).toBe(0);
      expect(screenClip.end).toBe(10);
      expect(screenClip.src).toBe("blob://screen");
    });

    it("adds a camera track and clip when a camera video URL is provided", () => {
      const state = buildEditorTimelineState({
        currentTime: 0,
        duration: 10,
        recordedVideoUrl: "blob://screen",
        cameraVideoUrl: "blob://camera",
      });

      expect(state.tracks.map((t) => t.id)).toEqual([
        SCREEN_TRACK_ID,
        CAMERA_TRACK_ID,
        ANNOTATION_TRACK_ID,
        LASER_TRACK_ID,
        "presentation-track",
      ]);
      expect(state.clips.map((c) => c.id)).toEqual([
        SCREEN_CLIP_ID,
        CAMERA_CLIP_ID,
        ANNOTATION_CLIP_ID,
        LASER_CLIP_ID,
      ]);

      const cameraClip = getClipById(state, CAMERA_CLIP_ID)!;
      expect(cameraClip.trackId).toBe(CAMERA_TRACK_ID);
      expect(cameraClip.type).toBe("camera");
      expect(cameraClip.src).toBe("blob://camera");
    });

    it("honors trim start/end times for the screen clip", () => {
      const state = buildEditorTimelineState({
        currentTime: 0,
        duration: 20,
        recordedVideoUrl: "blob://screen",
        trimStartTime: 2,
        trimEndTime: 15,
      });

      const screenClip = getClipById(state, SCREEN_CLIP_ID)!;
      expect(screenClip.start).toBe(2);
      expect(screenClip.end).toBe(15);
    });

    it("honors camera clip start/end times independently of screen trim", () => {
      const state = buildEditorTimelineState({
        currentTime: 0,
        duration: 20,
        recordedVideoUrl: "blob://screen",
        cameraVideoUrl: "blob://camera",
        trimStartTime: 1,
        trimEndTime: 18,
        cameraClipStartTime: 3,
        cameraClipEndTime: 12,
      });

      expect(getClipById(state, SCREEN_CLIP_ID)!.end).toBe(18);
      const cameraClip = getClipById(state, CAMERA_CLIP_ID)!;
      expect(cameraClip.start).toBe(3);
      expect(cameraClip.end).toBe(12);
    });

    it("expands duration when keyframes extend past the provided duration", () => {
      const state = buildEditorTimelineState({
        currentTime: 0,
        duration: 5,
        recordedVideoUrl: "blob://screen",
        zoomKeyframes: [
          { time: 12, originX: 50, originY: 50, scale: 1.5, duration: 0.4, easing: "easeOut", source: "click" },
        ],
      });

      expect(state.duration).toBe(12);
      const screenClip = getClipById(state, SCREEN_CLIP_ID)!;
      expect(screenClip.end).toBe(12);
      expect(screenClip.keyframes).toHaveLength(1);
      expect(screenClip.keyframes[0].time).toBe(12);
    });

    it("creates source-change markers from source segments", () => {
      const state = buildEditorTimelineState({
        currentTime: 0,
        duration: 30,
        recordedVideoUrl: "blob://screen",
        sourceSegments: [
          { sourceName: "Desktop", sourceId: "desktop", startTime: 0, endTime: 10 },
          { sourceName: "Window", sourceId: "window", startTime: 10, endTime: 30 },
        ],
      });

      expect(state.markers).toHaveLength(2);
      expect(state.markers![0].label).toBe("Desktop");
      expect(state.markers![0].time).toBe(0);
      expect(state.markers![1].label).toBe("Window");
      expect(state.markers![1].time).toBe(10);
    });
  });

  describe("sanitizeTimelineState", () => {
    it("clamps current time to duration", () => {
      const state = sanitizeTimelineState({
        currentTime: 100,
        duration: 10,
        tracks: [],
        clips: [],
      });
      expect(state.currentTime).toBe(10);
    });

    it("ensures clips have a minimum duration of 0.05s", () => {
      const state = sanitizeTimelineState({
        currentTime: 0,
        duration: 10,
        tracks: [{ id: SCREEN_TRACK_ID, type: "video", label: "Screen" }],
        clips: [
          {
            id: SCREEN_CLIP_ID,
            trackId: SCREEN_TRACK_ID,
            type: "video",
            label: "Screen",
            start: 2,
            end: 2,
            keyframes: [],
          },
        ],
      });

      const clip = state.clips[0];
      expect(clip.start).toBe(2);
      expect(clip.end).toBe(2.05);
    });

    it("clamps keyframe times inside their parent clip bounds", () => {
      const state = sanitizeTimelineState({
        currentTime: 0,
        duration: 10,
        tracks: [{ id: SCREEN_TRACK_ID, type: "video", label: "Screen" }],
        clips: [
          {
            id: SCREEN_CLIP_ID,
            trackId: SCREEN_TRACK_ID,
            type: "video",
            label: "Screen",
            start: 2,
            end: 5,
            keyframes: [
              { id: "k1", time: 0, type: "zoom" },
              { id: "k2", time: 3, type: "zoom" },
              { id: "k3", time: 10, type: "zoom" },
            ],
          },
        ],
      });

      const keyframes = state.clips[0].keyframes;
      expect(keyframes[0].time).toBe(2);
      expect(keyframes[1].time).toBe(3);
      expect(keyframes[2].time).toBe(5);
    });

    it("sorts keyframes by time after sanitization", () => {
      const state = sanitizeTimelineState({
        currentTime: 0,
        duration: 10,
        tracks: [{ id: SCREEN_TRACK_ID, type: "video", label: "Screen" }],
        clips: [
          {
            id: SCREEN_CLIP_ID,
            trackId: SCREEN_TRACK_ID,
            type: "video",
            label: "Screen",
            start: 0,
            end: 10,
            keyframes: [
              { id: "k1", time: 8, type: "zoom" },
              { id: "k2", time: 2, type: "zoom" },
            ],
          },
        ],
      });

      expect(state.clips[0].keyframes.map((k) => k.time)).toEqual([2, 8]);
    });

    it("falls back to a duration of 1 when duration is invalid", () => {
      const state = sanitizeTimelineState({
        currentTime: 0,
        duration: NaN,
        tracks: [],
        clips: [],
      });
      expect(state.duration).toBe(1);
    });
  });

  describe("updateClip", () => {
    it("updates a clip and re-sanitizes the timeline", () => {
      const state = buildEditorTimelineState({
        currentTime: 0,
        duration: 10,
        recordedVideoUrl: "blob://screen",
      });

      const next = updateClip(state, SCREEN_CLIP_ID, { start: 2, end: 8 });
      const clip = getClipById(next, SCREEN_CLIP_ID)!;
      expect(clip.start).toBe(2);
      expect(clip.end).toBe(8);
    });

    it("re-sorts keyframes after updating a clip's keyframes", () => {
      const state = buildEditorTimelineState({
        currentTime: 0,
        duration: 10,
        recordedVideoUrl: "blob://screen",
      });

      const next = updateClip(state, SCREEN_CLIP_ID, {
        keyframes: [
          { id: "k1", time: 7, type: "zoom" },
          { id: "k2", time: 1, type: "zoom" },
        ],
      });

      expect(getClipById(next, SCREEN_CLIP_ID)!.keyframes.map((k) => k.time)).toEqual([1, 7]);
    });
  });

  describe("getTrackClips", () => {
    it("returns only clips that belong to the requested track", () => {
      const state = buildEditorTimelineState({
        currentTime: 0,
        duration: 10,
        recordedVideoUrl: "blob://screen",
        cameraVideoUrl: "blob://camera",
      });

      expect(getTrackClips(state, SCREEN_TRACK_ID).map((c) => c.id)).toEqual([SCREEN_CLIP_ID]);
      expect(getTrackClips(state, CAMERA_TRACK_ID).map((c) => c.id)).toEqual([CAMERA_CLIP_ID]);
      expect(getTrackClips(state, ANNOTATION_TRACK_ID).map((c) => c.id)).toEqual([
        ANNOTATION_CLIP_ID,
      ]);
    });
  });

  describe("keyframe conversions", () => {
    it("converts zoom keyframes to timeline keyframes and back", () => {
      const zoomKeyframes = [
        {
          time: 1,
          originX: 25,
          originY: 75,
          scale: 2,
          duration: 0.5,
          easing: "easeOut" as const,
          source: "click" as const,
        },
      ];
      const timeline = zoomKeyframesToTimelineKeyframes(zoomKeyframes);
      expect(timeline[0]).toMatchObject({
        time: 1,
        type: "zoom",
        x: 25,
        y: 75,
        scale: 2,
        duration: 0.5,
        easing: "easeOut",
      });

      const converted = timelineKeyframesToZoomKeyframes(timeline);
      expect(converted[0]).toMatchObject({
        time: 1,
        originX: 25,
        originY: 75,
        scale: 2,
        duration: 0.5,
        easing: "easeOut",
      });
    });

    it("converts camera keyframes to timeline keyframes and back", () => {
      const cameraKeyframes = [{ time: 2, x: 10, y: 20, scale: 0.5, visible: false }];
      const timeline = cameraKeyframesToTimelineKeyframes(cameraKeyframes);
      expect(timeline[0]).toMatchObject({
        time: 2,
        type: "camera",
        x: 10,
        y: 20,
        scale: 0.5,
        visible: false,
      });

      const converted = timelineKeyframesToCameraKeyframes(timeline);
      expect(converted[0]).toMatchObject({
        time: 2,
        x: 10,
        y: 20,
        scale: 0.5,
        visible: false,
      });
    });
  });

  describe("extractSourceSegments", () => {
    it("builds contiguous segments from source-change markers", () => {
      const segments = extractSourceSegments(
        [
          { id: "m1", time: 0, label: "A", type: "source-change" },
          { id: "m2", time: 5, label: "B", type: "source-change" },
          { id: "m3", time: 12, label: "C", type: "source-change" },
        ],
        20
      );

      expect(segments).toEqual([
        { sourceName: "A", sourceId: "m1", startTime: 0, endTime: 5 },
        { sourceName: "B", sourceId: "m2", startTime: 5, endTime: 12 },
        { sourceName: "C", sourceId: "m3", startTime: 12, endTime: 20 },
      ]);
    });

    it("ignores non-source-change markers", () => {
      const segments = extractSourceSegments(
        [
          { id: "m1", time: 0, label: "A", type: "source-change" },
          { id: "m2", time: 5, label: "Chapter", type: "chapter" },
        ],
        10
      );

      expect(segments).toEqual([
        { sourceName: "A", sourceId: "m1", startTime: 0, endTime: 10 },
      ]);
    });
  });

  describe("getTransformAtTime", () => {
    it("returns default transform when the clip has no zoom keyframes", () => {
      const state = buildEditorTimelineState({
        currentTime: 0,
        duration: 10,
        recordedVideoUrl: "blob://screen",
      });

      expect(getTransformAtTime(state, 5)).toEqual({ zoom: 1, x: 50, y: 50, scale: 1 });
    });

    it("returns zoomed transform at the time of a zoom keyframe", () => {
      const state = buildEditorTimelineState({
        currentTime: 0,
        duration: 10,
        recordedVideoUrl: "blob://screen",
        zoomKeyframes: [
          {
            time: 2,
            originX: 30,
            originY: 60,
            scale: 2,
            duration: 0.4,
            easing: "easeOut" as const,
            source: "click" as const,
          },
        ],
      });

      const transform = getTransformAtTime(state, 2);
      expect(transform.scale).toBe(2);
      expect(transform.x).toBe(30);
      expect(transform.y).toBe(60);
    });
  });
});
