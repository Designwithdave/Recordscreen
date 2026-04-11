import React, { useCallback, useMemo, useRef, useState } from "react";
import TrackRow from "./Track";
import Playhead from "./Playhead";
import { usePlayback } from "@/hooks/usePlayback";
import { clamp, interpolateZoom } from "@/utils/interpolate";

export type Timeline = {
  duration: number;
  tracks: Track[];
};

export type Track = {
  id: string;
  type: "video" | "camera" | "overlay";
  items: TimelineItem[];
};

export type TimelineItem = {
  id: string;
  start: number;
  end: number;
  src?: string;
  keyframes?: Keyframe[];
};

export type Keyframe = {
  id: string;
  time: number;
  value: number;
  type: "zoom";
};

interface TimelineEditorProps {
  initialTimeline: Timeline;
  width?: number;
  height?: number;
}

type CameraRect = {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
};

const LABEL_W = 120;

function toSafeNumber(value: number, fallback = 0): number {
  const safeValue = Number(value);
  return Number.isFinite(safeValue) ? safeValue : fallback;
}

function toSafeDuration(value: number): number {
  const duration = Number(value) || 0;
  return duration > 0 ? duration : 0;
}

function getSafeArrayLength(length: number, context: string): number {
  const safeLength = Math.floor(Number(length));
  if (!Number.isFinite(safeLength) || safeLength <= 0) {
    console.error(`[Timeline] Invalid array length for ${context}:`, length);
    return 0;
  }
  return safeLength;
}

function sanitizeTimeline(timeline: Timeline): Timeline {
  const safeDuration = Math.max(1, toSafeDuration(timeline.duration));
  return {
    duration: safeDuration,
    tracks: timeline.tracks.map((track) => ({
      ...track,
      items: track.items.map((item) => {
        const safeStart = clamp(toSafeNumber(item.start, 0), 0, safeDuration);
        const safeEndRaw = clamp(toSafeNumber(item.end, safeDuration), 0, safeDuration);
        const safeEnd = Math.min(safeDuration, Math.max(safeStart + 0.05, safeEndRaw));
        return {
          ...item,
          start: safeStart,
          end: safeEnd,
          keyframes: item.keyframes?.map((keyframe) => ({
            ...keyframe,
            time: clamp(toSafeNumber(keyframe.time, safeStart), safeStart, safeEnd),
            value: toSafeNumber(keyframe.value, 1),
          })),
        };
      }),
    })),
  };
}

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function findActiveItem(track: Track | undefined, time: number): TimelineItem | undefined {
  if (!track) return undefined;
  const safeTime = toSafeNumber(time, 0);
  return track.items.find((it) => safeTime >= it.start && safeTime <= it.end);
}

async function waitForSeek(video: HTMLVideoElement, t: number) {
  const safeTime = toSafeNumber(t, 0);
  if (Math.abs(video.currentTime - safeTime) < 0.001) return;
  await new Promise<void>((resolve) => {
    const onSeeked = () => {
      video.removeEventListener("seeked", onSeeked);
      resolve();
    };
    video.addEventListener("seeked", onSeeked);
    video.currentTime = safeTime;
  });
}

export default function TimelineEditor({
  initialTimeline,
  width = 960,
  height = 540,
}: TimelineEditorProps) {
  const [timeline, setTimeline] = useState<Timeline>(() => sanitizeTimeline(initialTimeline));
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [selectedKeyframeId, setSelectedKeyframeId] = useState<string | null>(null);
  const [pxPerSec, setPxPerSec] = useState(96);
  const [undoStack, setUndoStack] = useState<Timeline[]>([]);
  const [redoStack, setRedoStack] = useState<Timeline[]>([]);
  const [isExporting, setIsExporting] = useState(false);

  const timelineViewportRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const previewCameraRef = useRef<HTMLVideoElement>(null);

  const [cameraRect, setCameraRect] = useState<CameraRect>({
    xPct: 75,
    yPct: 70,
    wPct: 22,
    hPct: 22,
  });

  const commit = useCallback((next: Timeline) => {
    setUndoStack((prev) => [...prev, timeline]);
    setRedoStack([]);
    setTimeline(sanitizeTimeline(next));
  }, [timeline]);

  const safeTimelineDuration = toSafeDuration(timeline.duration);
  const safePxPerSec = Math.max(1, toSafeNumber(pxPerSec, 96));
  const rulerTickCount = getSafeArrayLength(
    Math.floor(safeTimelineDuration) + 1,
    "timeline ruler"
  );

  const { currentTime, isPlaying, play, pause, toggle, seek } = usePlayback({
    duration: safeTimelineDuration,
  });

  const totalPx = safeTimelineDuration * safePxPerSec;

  const videoTrack = useMemo(
    () => timeline.tracks.find((t) => t.type === "video"),
    [timeline.tracks]
  );
  const cameraTrack = useMemo(
    () => timeline.tracks.find((t) => t.type === "camera"),
    [timeline.tracks]
  );

  const activeVideoItem = findActiveItem(videoTrack, currentTime) ?? videoTrack?.items[0];
  const activeCameraItem = findActiveItem(cameraTrack, currentTime);

  React.useEffect(() => {
    const main = previewVideoRef.current;
    if (!main || !activeVideoItem?.src) return;

    if (main.src !== activeVideoItem.src) main.src = activeVideoItem.src;

    const clipTime = clamp(currentTime - activeVideoItem.start, 0, Math.max(0, activeVideoItem.end - activeVideoItem.start));
    if (Math.abs(main.currentTime - clipTime) > 0.08) {
      main.currentTime = clipTime;
    }

    if (isPlaying) main.play().catch(() => {});
    else main.pause();
  }, [activeVideoItem, currentTime, isPlaying]);

  React.useEffect(() => {
    const cam = previewCameraRef.current;
    if (!cam) return;

    if (!activeCameraItem?.src) {
      cam.pause();
      cam.removeAttribute("src");
      cam.load();
      return;
    }

    if (cam.src !== activeCameraItem.src) cam.src = activeCameraItem.src;

    const clipTime = clamp(currentTime - activeCameraItem.start, 0, Math.max(0, activeCameraItem.end - activeCameraItem.start));
    if (Math.abs(cam.currentTime - clipTime) > 0.08) {
      cam.currentTime = clipTime;
    }

    if (isPlaying) cam.play().catch(() => {});
    else cam.pause();
  }, [activeCameraItem, currentTime, isPlaying]);

  const onUpdateItem = useCallback(
    (trackId: string, itemId: string, patch: Partial<TimelineItem>) => {
      commit({
        ...timeline,
        tracks: timeline.tracks.map((track) =>
          track.id !== trackId
            ? track
            : {
                ...track,
                items: track.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item)),
              }
        ),
      });
    },
    [commit, timeline]
  );

  const onAddKeyframe = useCallback(
    (trackId: string, itemId: string, time: number) => {
      const id = uid("kf");
      commit({
        ...timeline,
        tracks: timeline.tracks.map((track) =>
          track.id !== trackId
            ? track
            : {
                ...track,
                items: track.items.map((item) => {
                  if (item.id !== itemId) return item;
                  const keyframes = [...(item.keyframes ?? []), { id, time, value: 1.5, type: "zoom" as const }].sort((a, b) => a.time - b.time);
                  return { ...item, keyframes };
                }),
              }
        ),
      });
      setSelectedItemId(itemId);
      setSelectedKeyframeId(id);
    },
    [commit, timeline]
  );

  const onMoveKeyframe = useCallback(
    (trackId: string, itemId: string, keyframeId: string, time: number) => {
      onUpdateItem(trackId, itemId, {
        keyframes:
          timeline.tracks
            .find((t) => t.id === trackId)
            ?.items.find((it) => it.id === itemId)
            ?.keyframes?.map((kf) => (kf.id === keyframeId ? { ...kf, time } : kf))
            .sort((a, b) => a.time - b.time) ?? [],
      });
    },
    [onUpdateItem, timeline.tracks]
  );

  const selectedKeyframe = useMemo(() => {
    for (const track of timeline.tracks) {
      for (const item of track.items) {
        const hit = item.keyframes?.find((k) => k.id === selectedKeyframeId);
        if (hit) return { track, item, keyframe: hit };
      }
    }
    return null;
  }, [selectedKeyframeId, timeline.tracks]);

  const onRulerSeek = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const leftPx = e.clientX - rect.left + (timelineViewportRef.current?.scrollLeft ?? 0);
      if (safePxPerSec <= 0) return;
      seek(leftPx / safePxPerSec);
    },
    [safePxPerSec, seek]
  );

  const onPlayheadDrag = useCallback(
    (nextLeft: number) => {
      if (safePxPerSec <= 0) return;
      seek(nextLeft / safePxPerSec);
    },
    [safePxPerSec, seek]
  );

  const onCameraPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const container = previewRef.current;
    if (!container) return;

    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const start = cameraRect;
    const rect = container.getBoundingClientRect();

    const onMove = (moveEvt: PointerEvent) => {
      const dxPct = ((moveEvt.clientX - startX) / rect.width) * 100;
      const dyPct = ((moveEvt.clientY - startY) / rect.height) * 100;
      const nextX = clamp(start.xPct + dxPct, 0, 100 - start.wPct);
      const nextY = clamp(start.yPct + dyPct, 0, 100 - start.hPct);
      setCameraRect((prev) => ({ ...prev, xPct: nextX, yPct: nextY }));
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
  }, [cameraRect]);

  const onUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const nextPrev = [...prev];
      const previous = nextPrev.pop() as Timeline;
      setRedoStack((r) => [...r, timeline]);
      setTimeline(sanitizeTimeline(previous));
      return nextPrev;
    });
  }, [timeline]);

  const onRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const nextPrev = [...prev];
      const next = nextPrev.pop() as Timeline;
      setUndoStack((u) => [...u, timeline]);
      setTimeline(sanitizeTimeline(next));
      return nextPrev;
    });
  }, [timeline]);

  const handleExport = useCallback(async () => {
    if (!activeVideoItem?.src || isExporting) return;
    setIsExporting(true);

    try {
      const duration = Number(safeTimelineDuration) || 0;
      const fps = Number(30) || 30;
      const frames = Math.floor((duration || 0) * (fps || 0));
      const zoom = interpolateZoom(currentTime, activeVideoItem.keyframes, 1);
      console.log("[Timeline] export calculation", {
        duration,
        fps,
        zoom,
        timelineLength: rulerTickCount,
      });
      if (frames <= 0) {
        console.warn("[Timeline] Invalid frames:", { duration, fps });
        return;
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D context unavailable");

      const main = document.createElement("video");
      main.src = activeVideoItem.src;
      main.muted = true;
      main.preload = "auto";
      await new Promise<void>((resolve, reject) => {
        main.onloadedmetadata = () => resolve();
        main.onerror = () => reject(new Error("Cannot load main video"));
      });

      let camera: HTMLVideoElement | null = null;
      if (activeCameraItem?.src) {
        camera = document.createElement("video");
        camera.src = activeCameraItem.src;
        camera.muted = true;
        camera.preload = "auto";
        await new Promise<void>((resolve, reject) => {
          camera!.onloadedmetadata = () => resolve();
          camera!.onerror = () => reject(new Error("Cannot load camera video"));
        });
      }

      const stream = canvas.captureStream(fps);
      const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
        ? "video/webm;codecs=vp9"
        : "video/webm";
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks: Blob[] = [];

      recorder.ondataavailable = (evt) => {
        if (evt.data.size > 0) chunks.push(evt.data);
      };

      const done = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
      });

      recorder.start(100);

      for (let f = 0; f < frames; f += 1) {
        const t = f / fps;
        const currentVideoItem = findActiveItem(videoTrack, t) ?? activeVideoItem;
        const clipTime = clamp(t - currentVideoItem.start, 0, currentVideoItem.end - currentVideoItem.start);
        await waitForSeek(main, clipTime);

        const zoom = interpolateZoom(t, currentVideoItem.keyframes, 1);
        const sourceW = main.videoWidth / zoom;
        const sourceH = main.videoHeight / zoom;
        const sx = (main.videoWidth - sourceW) / 2;
        const sy = (main.videoHeight - sourceH) / 2;

        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(main, sx, sy, sourceW, sourceH, 0, 0, width, height);

        if (camera) {
          const currentCamItem = findActiveItem(cameraTrack, t) ?? activeCameraItem;
          if (currentCamItem) {
            const camTime = clamp(t - currentCamItem.start, 0, currentCamItem.end - currentCamItem.start);
            await waitForSeek(camera, camTime);
            const dx = (cameraRect.xPct / 100) * width;
            const dy = (cameraRect.yPct / 100) * height;
            const dw = (cameraRect.wPct / 100) * width;
            const dh = (cameraRect.hPct / 100) * height;
            ctx.drawImage(camera, 0, 0, camera.videoWidth, camera.videoHeight, dx, dy, dw, dh);
          }
        }
      }

      recorder.stop();
      const blob = await done;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "timeline-export.webm";
      a.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error("Render error:", error);
    } finally {
      setIsExporting(false);
    }
  }, [activeCameraItem, activeVideoItem, cameraRect.hPct, cameraRect.wPct, cameraRect.xPct, cameraRect.yPct, cameraTrack, currentTime, height, isExporting, rulerTickCount, safeTimelineDuration, videoTrack, width]);

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <button onClick={toggle} style={{ padding: "6px 10px" }}>{isPlaying ? "Pause" : "Play"}</button>
        <button onClick={() => seek(0)} style={{ padding: "6px 10px" }}>Reset</button>
        <button onClick={onUndo} disabled={undoStack.length === 0} style={{ padding: "6px 10px" }}>Undo</button>
        <button onClick={onRedo} disabled={redoStack.length === 0} style={{ padding: "6px 10px" }}>Redo</button>
        <button onClick={handleExport} disabled={isExporting} style={{ padding: "6px 10px" }}>
          {isExporting ? "Exporting…" : "Export"}
        </button>
        <label style={{ marginLeft: 12, fontSize: 12, color: "#94a3b8" }}>Zoom</label>
        <input
          type="range"
          min={40}
          max={220}
          value={pxPerSec}
          onChange={(e) => setPxPerSec(Number(e.target.value))}
        />
        <span style={{ color: "#cbd5e1", fontSize: 12 }}>{currentTime.toFixed(2)}s</span>
      </div>

      {selectedKeyframe ? (
        <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12, color: "#cbd5e1" }}>
          <span>Keyframe Value</span>
          <input
            type="range"
            min={1}
            max={4}
            step={0.01}
            value={selectedKeyframe.keyframe.value}
            onChange={(e) => {
              const nextValue = Number(e.target.value);
              onUpdateItem(selectedKeyframe.track.id, selectedKeyframe.item.id, {
                keyframes: (selectedKeyframe.item.keyframes ?? []).map((kf) =>
                  kf.id === selectedKeyframe.keyframe.id ? { ...kf, value: nextValue } : kf
                ),
              });
            }}
          />
          <span>{selectedKeyframe.keyframe.value.toFixed(2)}x</span>
        </div>
      ) : null}

      <div
        ref={previewRef}
        style={{
          position: "relative",
          width,
          height,
          background: "#020617",
          borderRadius: 12,
          overflow: "hidden",
          border: "1px solid rgba(148,163,184,0.24)",
        }}
      >
        <video
          ref={previewVideoRef}
          playsInline
          muted
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            transform: "none",
          }}
        />

        {activeCameraItem?.src ? (
          <div
            onPointerDown={onCameraPointerDown}
            style={{
              position: "absolute",
              left: `${cameraRect.xPct}%`,
              top: `${cameraRect.yPct}%`,
              width: `${cameraRect.wPct}%`,
              height: `${cameraRect.hPct}%`,
              borderRadius: 10,
              overflow: "hidden",
              border: "2px solid rgba(255,255,255,0.8)",
              cursor: "grab",
              background: "#0f172a",
            }}
          >
            <video ref={previewCameraRef} playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover", transform: "none" }} />
          </div>
        ) : null}
      </div>

      <div
        ref={timelineViewportRef}
        style={{
          border: "1px solid rgba(148,163,184,0.25)",
          borderRadius: 12,
          overflow: "auto",
          background: "#020617",
          position: "relative",
        }}
      >
        <div style={{ minWidth: LABEL_W + totalPx }}>
          <div style={{ display: "grid", gridTemplateColumns: `${LABEL_W}px 1fr`, borderBottom: "1px solid rgba(148,163,184,0.18)" }}>
            <div style={{ padding: "8px 10px", color: "#94a3b8", fontSize: 12, borderRight: "1px solid rgba(148,163,184,0.18)" }}>Time</div>
            <div onClick={onRulerSeek} style={{ position: "relative", height: 34, width: totalPx, cursor: "pointer" }}>
              {Array.from({ length: rulerTickCount }).map((_, sec) => (
                <div key={sec} style={{ position: "absolute", left: sec * safePxPerSec, top: 0, height: "100%", borderLeft: "1px solid rgba(148,163,184,0.15)", color: "#94a3b8", fontSize: 11, paddingLeft: 4 }}>
                  {sec}s
                </div>
              ))}
            </div>
          </div>

          {timeline.tracks.map((track) => (
            <TrackRow
              key={track.id}
              track={track}
              duration={safeTimelineDuration}
              pxPerSec={safePxPerSec}
              selectedItemId={selectedItemId}
              selectedKeyframeId={selectedKeyframeId}
              onSelectItem={(itemId) => {
                setSelectedItemId(itemId);
                setSelectedKeyframeId(null);
              }}
              onUpdateItem={(itemId, patch) => onUpdateItem(track.id, itemId, patch)}
              onAddKeyframe={(itemId, time) => onAddKeyframe(track.id, itemId, time)}
              onSelectKeyframe={(keyframeId) => setSelectedKeyframeId(keyframeId)}
              onMoveKeyframe={(itemId, keyframeId, time) => onMoveKeyframe(track.id, itemId, keyframeId, time)}
            />
          ))}
        </div>

        <Playhead
          left={LABEL_W + currentTime * safePxPerSec}
          height={34 + timeline.tracks.length * 56}
          onDragToLeft={(nextLeft) => seek((nextLeft - LABEL_W) / safePxPerSec)}
        />
      </div>
    </div>
  );
}

