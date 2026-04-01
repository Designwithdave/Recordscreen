import React, { useState, useRef, useCallback, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  MousePointer2,
  Monitor,
  Layout,
  Wand2,
  Download,
  ChevronLeft,
  Play,
  Pause,
  ZoomIn,
  Camera,
  Bug,
  Cpu,
  AlertTriangle,
  XCircle,
  Lock,
  Scissors,
  Loader2,
  Volume2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { safeSeek, timeToPercent, percentToTime, clamp } from "@/lib/timeUtils";
import { motion, AnimatePresence, useMotionValue, useSpring, useTransform, useMotionValueEvent } from "framer-motion";
import { useEventDrivenCursor } from "@/hooks/useEventDrivenCursor";
import type { CursorEvent } from "@/lib/cursorEngine";
import type { CursorDatasetAccessor } from "@/lib/cursorDataset";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import { evaluateZoomAtTime } from "@/lib/zoomKeyframes";
import { ZoomKeyframeTimeline } from "./ZoomKeyframeTimeline";
import { NativePipelineStatus } from "./NativePipelineStatus";
import { getCaptureMode, getCaptureCapabilities, type CaptureMode, type CaptureCapabilities } from "@/lib/nativeBridge";
import { getWaveformData } from "@/utils/getWaveform";
import { detectSilence, type SilenceRange } from "@/utils/detectSilence";
import { reduceNoise, type NoiseReductionResult } from "@/utils/reduceNoise";

interface EditorProps {
  onBack: () => void;
  onExport: () => void;
  recordedVideoUrl?: string | null;
  /** Raw recorded Blob — used for real audio waveform extraction */
  recordedBlob?: Blob | null;
  webcamStream?: MediaStream | null;
  mouseEvents?: CursorEvent[];
  /** The screen capture track — used for recording-region DPI mapping */
  screenTrack?: MediaStreamTrack | null;
  /** Native cursor dataset (v2) — from hybrid recorder pipeline */
  cursorDataset?: CursorDatasetAccessor | null;
  /** Auto-generated zoom keyframes from native telemetry */
  zoomKeyframes?: ZoomKeyframe[];
  /** Whether recording used native Electron capture */
  isNative?: boolean;
  /** Active capture pipeline mode — takes precedence over isNative */
  captureMode?: CaptureMode;
  /** Total live samples captured during recording */
  liveSampleCount?: number;
  /** Regenerate zoom keyframes callback */
  onRegenerateKeyframes?: () => void;
}

function detectBestRatio(video: HTMLVideoElement): string {
  const width = video.videoWidth;
  const height = video.videoHeight;

  if (!width || !height) return "16:9";

  const ratio = width / height;

  if (Math.abs(ratio - 1) < 0.1) return "1:1";
  if (ratio < 1) return "9:16";
  if (ratio > 2) return "21:9";

  return "16:9";
}

function formatTime(s: number): string {
  if (!isFinite(s) || isNaN(s)) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

// Webcam video component — isolated so its ref never conflicts with the main video
const WebcamVideo = ({ stream, className }: { stream: MediaStream | null | undefined; className?: string }) => {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (stream) {
      v.srcObject = stream;
      v.play().catch(() => {});
    } else {
      v.srcObject = null;
    }
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted className={className} />;
};

const SidebarSection = ({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) => (
  <div className="space-y-3">
    <div className="flex items-center gap-2">
      {icon}
      <Label className="font-semibold text-sm">{title}</Label>
    </div>
    {children}
  </div>
);

const SliderRow = ({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  unit = "",
}: {
  label: string;
  value: number[];
  onChange: (v: number[]) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}) => (
  <div className="space-y-1.5">
    <div className="flex justify-between text-xs text-muted-foreground">
      <span>{label}</span>
      <span className="font-medium text-foreground/80">{value[0]}{unit}</span>
    </div>
    <Slider value={value} onValueChange={onChange} min={min} max={max} step={step} className="[&_[role=slider]]:h-4 [&_[role=slider]]:w-4" />
  </div>
);

/** Linear interpolation — lightweight, zero allocations, no setState. */
function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

const Editor = ({
  onBack,
  onExport,
  recordedVideoUrl,
  recordedBlob,
  webcamStream,
  mouseEvents = [],
  screenTrack,
  cursorDataset,
  zoomKeyframes: externalKeyframes = [],
  isNative = false,
  captureMode: captureModeFromProps,
  liveSampleCount = 0,
  onRegenerateKeyframes,
}: EditorProps) => {
  // Resolve effective capture mode — prop takes precedence, then infer from isNative/env
  const captureMode = captureModeFromProps ?? getCaptureMode();
  // Resolve full capabilities from the single source of truth
  const capabilities = getCaptureCapabilities();
  const isBrowserFallback = capabilities.mode === "browser_fallback";
  // Resolve the effective cursor events:
  // Prefer the native dataset's legacy events when available (higher quality, DPI-accurate)
  const effectiveMouseEvents = cursorDataset
    ? cursorDataset.toLegacyEvents()
    : mouseEvents;
  const [isPlaying, setIsPlaying] = useState(false);

  const [backgroundType, setBackgroundType] = useState<"color" | "image">("color");
  const [backgroundColor, setBackgroundColor] = useState("bg-gradient-to-br from-purple-900 to-indigo-900");
  const [padding, setPadding] = useState([40]);
  const [borderRadius, setBorderRadius] = useState([12]);
  const [shadow, setShadow] = useState([60]);
  const [aspectRatio, setAspectRatio] = useState("16:9");
  const [autoFit, setAutoFit] = useState(true);

  const aspectMap: Record<string, string> = {
    "16:9": "16 / 9",
    "9:16": "9 / 16",
    "1:1": "1 / 1",
    "21:9": "21 / 9",
    "4:3": "4 / 3",
    "native": "auto",
  };
  // Smart Zoom is ALWAYS off in browser fallback — capabilities gate this feature.
  // The setter below enforces this invariant so no code path can accidentally
  // re-enable zoom when running without native Windows telemetry.
  const [autoZoomRaw, setAutoZoomRaw] = useState(!isBrowserFallback);
  const autoZoom = isBrowserFallback ? false : autoZoomRaw;
  const setAutoZoom = (val: boolean) => {
    if (isBrowserFallback) return; // hard lock — unsupported in this mode
    setAutoZoomRaw(val);
  };
  const [smoothCursor, setSmoothCursor] = useState(true);
  const [cursorSize, setCursorSize] = useState([100]);
  const [showDebug, setShowDebug] = useState(false);
  // Custom cursor & click effect toggles — OFF by default (user-controlled)
  const [useCustomCursor, setUseCustomCursor] = useState(false);
  const [enableClickEffect, setEnableClickEffect] = useState(false);
  // Cursor-follow zoom — OFF by default; makes zoom origin track mouse position
  const [followCursorZoom, setFollowCursorZoom] = useState(false);

  // Webcam face cam state
  const [showWebcam, setShowWebcam] = useState(!!webcamStream);
  const [webcamShape, setWebcamShape] = useState<"ellipse" | "rectangle">("ellipse");
  const [webcamSize, setWebcamSize] = useState([160]);
  const [webcamPos, setWebcamPos] = useState<"bottom-right" | "bottom-left" | "top-right" | "top-left">("bottom-right");

  // Refs for video + canvas — used by the cursor engine
  const videoRef = useRef<HTMLVideoElement>(null);
  const bgVideoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  // ── Auto-fit aspect ratio — fires ONCE on loadedmetadata, no loops ───────────
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handleLoaded = () => {
      if (autoFit) {
        const best = detectBestRatio(video);
        setAspectRatio(best);
      }
    };

    video.addEventListener("loadedmetadata", handleLoaded);
    return () => {
      video.removeEventListener("loadedmetadata", handleLoaded);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFit]);

  // ── Waveform state (precomputed ONCE, never in render/RAF) ──────────────────
  const [waveform, setWaveform] = useState<number[]>([]);
  const waveformCanvasRef = useRef<HTMLCanvasElement>(null);

  // ── Silence detection state — populated on explicit user action only ─────────
  const [silenceRanges, setSilenceRanges] = useState<SilenceRange[]>([]);
  const [isAnalyzingSilence, setIsAnalyzingSilence] = useState(false);

  // ── Noise reduction state — populated on explicit user action only ──────────
  const [isReducingNoise, setIsReducingNoise] = useState(false);
  const [noiseResult, setNoiseResult] = useState<NoiseReductionResult | null>(null);
  const [noiseStrength, setNoiseStrength] = useState(0.02);
  const [smoothing, setSmoothing] = useState(0.1);

  useEffect(() => {
    // Prefer blob for speed; fall back to URL fetch inside getWaveformData
    const source = recordedBlob ?? recordedVideoUrl;
    if (!source) return;
    let cancelled = false;
    getWaveformData(source as Blob | string).then((data) => {
      if (!cancelled) setWaveform(data);
    }).catch(() => { /* silent: no audio track or decode error */ });
    return () => { cancelled = true; };
  }, [recordedBlob, recordedVideoUrl]);

  // Draw waveform onto canvas whenever data changes or canvas mounts
  useEffect(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas || waveform.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = canvas.offsetWidth;
    const h = canvas.offsetHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const barW = w / waveform.length;
    const midY = h / 2;

    waveform.forEach((value, i) => {
      const x = i * barW;
      const halfBar = Math.max(1, value * midY);
      // Gradient bar — mirrored around centre
      const grad = ctx.createLinearGradient(0, midY - halfBar, 0, midY + halfBar);
      grad.addColorStop(0, "rgba(167,139,250,0.9)");   // purple top
      grad.addColorStop(0.5, "rgba(96,165,250,0.95)"); // blue middle
      grad.addColorStop(1, "rgba(167,139,250,0.9)");   // purple bottom
      ctx.fillStyle = grad;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(x, midY - halfBar, Math.max(1, barW - 0.5), halfBar * 2, 1);
      } else {
        ctx.rect(x, midY - halfBar, Math.max(1, barW - 0.5), halfBar * 2);
      }
      ctx.fill();
    });
  }, [waveform]);

  // ── User-triggered silence analysis — runs ONCE per click, never automatically ──
  const handleAnalyzeSilence = async () => {
    // Guard: never run during playback or without a blob
    if (!recordedBlob || isPlaying || isAnalyzingSilence) return;
    const duration = videoRef.current?.duration;
    if (!duration || duration <= 0) return;

    setIsAnalyzingSilence(true);
    try {
      const ranges = await detectSilence(recordedBlob);
      setSilenceRanges(ranges);
    } catch {
      // No audio track or decode error — show nothing
      setSilenceRanges([]);
    } finally {
      setIsAnalyzingSilence(false);
    }
  };

  // ── User-triggered noise reduction — runs ONCE per click, never automatically ──
  const handleReduceNoise = async () => {
    // Guard: never run during playback or without a blob
    if (!recordedBlob || isPlaying || isReducingNoise) return;

    setIsReducingNoise(true);
    try {
      const result = await reduceNoise(recordedBlob, noiseStrength, smoothing);
      setNoiseResult(result);
      console.log(
        `Noise reduced: ${result.gatedPercent}% gated | strength=${noiseStrength} smoothing=${smoothing} | duration=${result.duration.toFixed(1)}s sampleRate=${result.sampleRate}`
      );
    } catch {
      // No audio track or decode error — show nothing
      setNoiseResult(null);
    } finally {
      setIsReducingNoise(false);
    }
  };

  // Timeline / playhead state
  const [zoomMarkers, setZoomMarkers] = useState<number[]>([]);
  const playheadRef = useRef(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);

  // RAF ref for smooth real-time currentTime sync during playback
  const rafRef = useRef<number | null>(null);
  // Track whether timeline is being scrubbed (to pause RAF-driven updates)
  const isTimelineSeeking = useRef(false);

  // Trim state: trimStart/trimEnd as percentage (0-100)
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(100);
  const [isDraggingPlayhead, setIsDraggingPlayhead] = useState(false);
  const [isDraggingTrim, setIsDraggingTrim] = useState<"start" | "end" | null>(null);
  const timelineRef = useRef<HTMLDivElement>(null);

  // Zoom keyframes — start with auto-generated ones, allow user edits
  const [editableKeyframes, setEditableKeyframes] = useState<ZoomKeyframe[]>(externalKeyframes);
  // Sync when external keyframes are regenerated
  useEffect(() => {
    setEditableKeyframes(externalKeyframes);
  }, [externalKeyframes]);

  // ── User-triggered: Add a zoom keyframe at the current playhead position ────
  // Safe: pure state update, never fires inside animation loop
  const addZoomKeyframe = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const time = video.currentTime;
    if (!Number.isFinite(time)) return;

    const newKeyframe: ZoomKeyframe = {
      time,
      originX: 50,
      originY: 50,
      scale: 1.5,
      duration: 0.4,
      easing: "easeOut",
      source: "click",
      label: "Manual",
    };

    setEditableKeyframes((prev) => {
      // Avoid duplicate at same time (within 0.1s)
      const hasDuplicate = prev.some((kf) => Math.abs(kf.time - time) < 0.1);
      if (hasDuplicate) return prev;
      return [...prev, newKeyframe].sort((a, b) => a.time - b.time);
    });
  }, []);

  // Show pipeline tab in sidebar
  const [showPipelineTab, setShowPipelineTab] = useState(false);

  // ── Event-Driven Cursor Engine ─────────────────────────────────────────────
  // Single source of truth for cursor position + click-driven zoom.
  //  - OS cursor: hidden in canvas zone via injected CSS
  //  - Custom cursor: composited INSIDE the video layer (motion.div below)
  //  - Click events: the ONLY zoom trigger — fires zoom at exact click coords
  //  - Preview == export: same interpolation function used in both
  const cursor = useEventDrivenCursor({
    legacyEvents: effectiveMouseEvents,
    hasRecording: effectiveMouseEvents.length > 0,
    autoZoom,
    smooth: smoothCursor,
    canvasRef,
    videoRef,
  });

  const {
    cursorLeft,
    cursorTop,
    zoomOriginX,
    zoomOriginY,
    zoomScaleMV,
    isClickZoomActive,
    activeZoomTrigger,
    zoomScale: engineZoomScale,
    startPlayback,
    stopPlayback,
    onCanvasMouseMove,
    onCanvasMouseLeave,
    onCanvasPointerDown,
    onCanvasPointerUp,
    onCanvasPointerLeave,
    debugSnapshot,
  } = cursor;

  // ── Keyframe-driven zoom MotionValues ──────────────────────────────────────
  // When keyframes are available AND video is playing, override the event-driven
  // zoom with the deterministic keyframe timeline. This is the SAME function
  // the export compositor uses — preview == export guaranteed.
  const kfRawScale = useMotionValue(1);
  const kfRawOriginX = useMotionValue(50);
  const kfRawOriginY = useMotionValue(50);
  const kfScaleMV = useSpring(kfRawScale, { stiffness: 160, damping: 26 });
  const kfOriginX = useTransform(useSpring(kfRawOriginX, { stiffness: 160, damping: 26 }), (v) => v / 100);
  const kfOriginY = useTransform(useSpring(kfRawOriginY, { stiffness: 160, damping: 26 }), (v) => v / 100);

  // ── Cursor-follow zoom MotionValues ───────────────────────────────────────
  // Normalized [0..1] origin driven by mouse position on the canvas.
  // Spring-smoothed so motion is fluid — no jitter.
  const fcRawOriginX = useMotionValue(0.5);
  const fcRawOriginY = useMotionValue(0.5);
  const fcOriginX = useSpring(fcRawOriginX, { stiffness: 120, damping: 22 });
  const fcOriginY = useSpring(fcRawOriginY, { stiffness: 120, damping: 22 });

  // Ref that the mousemove handler writes to — never triggers re-renders
  const cursorNormRef = useRef({ x: 0.5, y: 0.5 });
  // LERP-smoothed cursor position — eliminates raw input jitter before spring
  const smoothCursorRef = useRef({ x: 0.5, y: 0.5 });
  // LERP-smoothed zoom scale — prevents scale snapping/jitter
  const smoothZoomRef = useRef(1);

  // Derived: use keyframe zoom if keyframes exist + video is playing, else event-driven
  const hasKeyframes = editableKeyframes.length > 0;
  const activeScaleMV = hasKeyframes && isPlaying ? kfScaleMV : zoomScaleMV;
  // When followCursorZoom is on, override origin with cursor-follow values
  const activeOriginX = followCursorZoom && autoZoom ? fcOriginX
    : (hasKeyframes && isPlaying ? kfOriginX : zoomOriginX);
  const activeOriginY = followCursorZoom && autoZoom ? fcOriginY
    : (hasKeyframes && isPlaying ? kfOriginY : zoomOriginY);

  // Gate zoom scale behind the autoZoom toggle
  const zoomScale = autoZoom ? engineZoomScale : 1;

  // Debug display state — updated via useMotionValueEvent to avoid re-renders
  const [debugDisplay, setDebugDisplay] = useState({ cursorX: 50, cursorY: 50, zoomX: 50, zoomY: 50, scale: 1 });
  useMotionValueEvent(zoomScaleMV, "change", () => {
    if (showDebug) {
      const snap = debugSnapshot.current;
      setDebugDisplay({ cursorX: snap.cursorX, cursorY: snap.cursorY, zoomX: snap.zoomX, zoomY: snap.zoomY, scale: snap.scale });
    }
  });

  // Wrap canvas pointer-down: fires cursor engine zoom + records timeline keyframe.
  // Using onPointerDown (not onClick) for reliable Windows behaviour.
  // pointer capture is set inside the hook — prevents event loss on rapid moves.
  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      onCanvasPointerDown(e);
      if (!autoZoom) return;
      // Sync keyframe to current playhead position
      const markerPos = playheadRef.current;
      setZoomMarkers((prev) => [
        ...prev.filter((m) => Math.abs(m - markerPos) > 2),
        markerPos,
      ]);
    },
    [onCanvasPointerDown, autoZoom]
  );

  // Keep legacy click handler for browsers that may not fire pointerdown
  const handleCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      cursor.onCanvasClick(e);
    },
    [cursor]
  );

  // ── Inject cursor-hide style (only when custom cursor is enabled) ──────────
  // When useCustomCursor is ON: hide OS cursor inside canvas zone so ONLY the
  // custom overlay (motion.div) is visible — eliminates the duplicate cursor.
  // When OFF: OS cursor is visible, custom overlay is not rendered.
  // Timeline zone always restores normal cursor regardless.
  useEffect(() => {
    // Always inject timeline restore rules (safe, always needed)
    const style = document.createElement("style");
    style.id = "editor-cursor-hide";
    style.textContent = `
      ${useCustomCursor ? `
      /* Hide OS cursor in canvas zone when custom cursor is active */
      .editor-canvas-zone,
      .editor-canvas-zone *,
      .editor-canvas-zone video,
      .editor-canvas-zone video::-webkit-media-controls,
      .editor-canvas-zone img,
      .editor-canvas-zone canvas,
      .editor-canvas-zone button,
      .editor-canvas-zone [role="button"],
      .editor-canvas-zone [class*="cursor"] {
        cursor: none !important;
      }` : ""}
      /* Always restore normal cursor in timeline / controls zone */
      .editor-timeline-zone,
      .editor-timeline-zone *,
      .editor-timeline-zone button,
      .editor-timeline-zone [role="button"] {
        cursor: auto !important;
      }
      .editor-timeline-zone [class*="cursor-pointer"],
      .editor-timeline-zone [data-cursor="pointer"] {
        cursor: pointer !important;
      }
      .editor-timeline-zone [class*="cursor-grab"] {
        cursor: grab !important;
      }
      .editor-timeline-zone [class*="cursor-grabbing"],
      .editor-timeline-zone [class*="active:cursor-grabbing"]:active {
        cursor: grabbing !important;
      }
      /* Windows: prevent browser scroll/touch from interfering with pointer capture */
      .editor-canvas-zone {
        touch-action: none;
        -ms-touch-action: none;
        -webkit-user-select: none;
        user-select: none;
      }
    `;
    document.head.appendChild(style);
    return () => {
      const el = document.getElementById("editor-cursor-hide");
      if (el) document.head.removeChild(el);
    };
  }, [useCustomCursor]);

  // ── Cursor-follow zoom: throttled mousemove on canvas ─────────────────────
  // Only attaches when followCursorZoom is ON. Uses a ticking flag + RAF to
  // guarantee no more than one position read per frame. No setState — writes
  // directly to a ref, which the RAF tick then flushes into MotionValues.
  useEffect(() => {
    if (!followCursorZoom) {
      // Reset to center when disabled so zooms re-anchor to middle
      cursorNormRef.current = { x: 0.5, y: 0.5 };
      smoothCursorRef.current = { x: 0.5, y: 0.5 };
      fcRawOriginX.set(0.5);
      fcRawOriginY.set(0.5);
      return;
    }

    let ticking = false;

    // CURSOR_SMOOTH: how fast smoothed cursor chases raw cursor (0.1=slow, 0.25=fast)
    const CURSOR_SMOOTH = 0.15;

    const handleMove = (e: MouseEvent) => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (rect) {
          // 1. Write raw position into cursorNormRef (target)
          cursorNormRef.current = {
            x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
            y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
          };
          // 2. LERP smoothed position toward target — eliminates raw-input jitter
          const sc = smoothCursorRef.current;
          const cn = cursorNormRef.current;
          sc.x = lerp(sc.x, cn.x, CURSOR_SMOOTH);
          sc.y = lerp(sc.y, cn.y, CURSOR_SMOOTH);
          // 3. Push smoothed value into MotionValue — spring adds final polish
          fcRawOriginX.set(sc.x);
          fcRawOriginY.set(sc.y);
        }
        ticking = false;
      });
    };

    window.addEventListener("mousemove", handleMove, { passive: true });
    return () => window.removeEventListener("mousemove", handleMove);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followCursorZoom]);

  // ── Playback controls ──────────────────────────────────────────────────────
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      bgVideoRef.current?.play().catch(() => {});
      setIsPlaying(true);
      startPlayback();
    } else {
      v.pause();
      bgVideoRef.current?.pause();
      setIsPlaying(false);
      stopPlayback();
    }
  }, [startPlayback, stopPlayback]);

  // ── Sync bg video currentTime with main video on seek ──────────────────────
  useEffect(() => {
    const main = videoRef.current;
    const bg = bgVideoRef.current;
    if (!main || !bg) return;
    const onSeeked = () => { bg.currentTime = main.currentTime; };
    main.addEventListener("seeked", onSeeked);
    return () => main.removeEventListener("seeked", onSeeked);
  }, [recordedVideoUrl]);

  // Sync UI time with video — RAF-driven for smooth, lag-free playhead
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;

    const tick = () => {
      // Skip update while user is scrubbing (avoids fighting the seek drag)
      if (!isTimelineSeeking.current && Number.isFinite(v.currentTime)) {
        const safeCurrent = v.currentTime;
        playheadRef.current = timeToPercent(safeCurrent, v.duration || 1);
        setCurrentTime(safeCurrent);

        if (!videoDuration && v.duration && Number.isFinite(v.duration)) {
          setVideoDuration(v.duration);
        }

        // Drive keyframe zoom MotionValues in sync with video time
        if (autoZoom && editableKeyframes.length > 0) {
          const kzState = evaluateZoomAtTime(editableKeyframes, safeCurrent);
          // LERP-smooth zoom scale before feeding the spring — prevents scale snapping
          // ZOOM_SMOOTH: 0.08=cinematic-slow, 0.12=balanced, 0.2=snappy
          const ZOOM_SMOOTH = 0.1;
          smoothZoomRef.current = lerp(smoothZoomRef.current, kzState.scale, ZOOM_SMOOTH);
          kfRawScale.set(smoothZoomRef.current);
          kfRawOriginX.set(kzState.originX);
          kfRawOriginY.set(kzState.originY);
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoDuration, autoZoom, editableKeyframes, kfRawScale, kfRawOriginX, kfRawOriginY]);

  // Handle video end — reset play state
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;

    const handleEnd = () => {
      setIsPlaying(false);
      stopPlayback();
    };

    v.addEventListener("ended", handleEnd);
    return () => v.removeEventListener("ended", handleEnd);
  }, [stopPlayback]);

  // ── Timeline seek helpers ──────────────────────────────────────────────────
  const seekToPercent = useCallback((pct: number) => {
    const v = videoRef.current;
    if (!v || !v.duration || !Number.isFinite(v.duration)) return;
    const clamped = clamp(pct, 0, 100);
    const targetTime = percentToTime(clamped, v.duration);
    safeSeek(v, targetTime);
    playheadRef.current = clamped;
    if (Number.isFinite(v.currentTime)) setCurrentTime(v.currentTime);
  }, []);

  // ── Preview seek — called while dragging timeline, gives real-time video update ──
  // Safe: only fires on user interaction, never in a loop
  const previewSeek = useCallback((time: number) => {
    if (!Number.isFinite(time)) return;
    const v = videoRef.current;
    if (!v || !v.duration || !Number.isFinite(v.duration)) return;
    isTimelineSeeking.current = true;
    safeSeek(v, time);
    setCurrentTime(time);
  }, []);

  const getTimelinePercent = useCallback((e: React.MouseEvent | MouseEvent): number => {
    const el = timelineRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
  }, []);

  const handleTimelineMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    // Only seek on main track click (not trim handle)
    const target = e.target as HTMLElement;
    if (target.closest("[data-trim-handle]")) return;
    setIsDraggingPlayhead(true);
    isTimelineSeeking.current = true;
    const pct = getTimelinePercent(e);
    seekToPercent(pct);

    const onMove = (ev: MouseEvent) => {
      seekToPercent(getTimelinePercent(ev));
    };
    const onUp = () => {
      setIsDraggingPlayhead(false);
      isTimelineSeeking.current = false;
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }, [getTimelinePercent, seekToPercent]);

  const handleTrimHandleMouseDown = useCallback((
    e: React.MouseEvent<HTMLDivElement>,
    handle: "start" | "end"
  ) => {
    e.stopPropagation();
    setIsDraggingTrim(handle);

    const onMove = (ev: MouseEvent) => {
      const pct = getTimelinePercent(ev);
      if (handle === "start") {
        setTrimStart(Math.min(pct, trimEnd - 2));
      } else {
        setTrimEnd(Math.max(pct, trimStart + 2));
      }
    };
    const onUp = () => {
      setIsDraggingTrim(null);
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }, [getTimelinePercent, trimStart, trimEnd]);

  const gradients = [
    { cls: "bg-gradient-to-br from-purple-900 to-indigo-900", label: "Indigo" },
    { cls: "bg-gradient-to-br from-rose-900 to-pink-900", label: "Rose" },
    { cls: "bg-gradient-to-br from-blue-900 to-cyan-900", label: "Ocean" },
    { cls: "bg-gradient-to-br from-emerald-900 to-teal-900", label: "Forest" },
    { cls: "bg-zinc-900", label: "Dark" },
    { cls: "bg-gradient-to-br from-amber-900 to-orange-900", label: "Amber" },
  ];

  return (
    <div className="fixed inset-0 bg-background z-50 flex flex-col">
      {/* Header — cursor-auto so buttons are usable */}
      <div className="h-13 border-b border-border/40 flex items-center justify-between px-4 bg-card/40 backdrop-blur-sm shrink-0 cursor-auto">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            className="h-8 w-8 rounded-lg hover:bg-white/5"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <div className="h-4 w-px bg-border/60" />
          <span className="text-sm font-semibold">Untitled Recording</span>
          <span className="text-xs px-2 py-0.5 rounded-full bg-purple-500/15 border border-purple-500/20 text-purple-400 font-medium">Editing</span>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setShowDebug((v) => !v)}
            className={cn("h-8 w-8 rounded-lg", showDebug ? "bg-purple-500/20 text-purple-400" : "hover:bg-white/5")}
            title="Toggle zoom debug overlay"
          >
            <Bug className="h-4 w-4" />
          </Button>
          <Button
            onClick={onExport}
            size="sm"
            className="gap-2 bg-gradient-to-r from-purple-600 to-blue-600 hover:from-purple-600/90 hover:to-blue-600/90 shadow-lg shadow-purple-500/20 text-white border-0 h-8"
          >
            <Download className="h-3.5 w-3.5" />
            Export Video
          </Button>
        </div>
      </div>

      {/* Browser fallback mode — hard notice banner */}
      {isBrowserFallback && (
        <div className="shrink-0 flex items-center gap-3 px-4 py-2 bg-amber-500/10 border-b border-amber-500/25 text-xs cursor-auto">
          <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
          <span className="text-amber-300 font-medium">Limited mode: browser only.</span>
          <span className="text-amber-400/70">
            Install the Electron Windows app for native cursor telemetry, DPI-aware mapping, Smart Zoom, and cursor replacement.
          </span>
          <div className="ml-auto flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/30 text-amber-300 font-medium">
            <Monitor className="h-3 w-3" />
            Browser Fallback
          </div>
        </div>
      )}

      <div className="flex-1 flex overflow-hidden">
        {/* Sidebar — cursor-auto restores normal pointer inside controls */}
        <div className="w-72 border-r border-border/40 bg-card/20 overflow-y-auto p-4 space-y-5 shrink-0 cursor-auto">

          <SidebarSection
            icon={<Wand2 className="h-4 w-4 text-purple-400" />}
            title="Auto Zoom"
          >
            {/* Browser fallback — Smart Zoom capability notice */}
            {isBrowserFallback && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-1">
                <div className="flex items-center gap-1.5 text-amber-400 font-medium text-[11px]">
                  <AlertTriangle size={11} />
                  <span>Smart Zoom: Unsupported in browser mode</span>
                </div>
                <p className="text-[10px] text-amber-500/70 leading-relaxed">
                  Requires the Electron Windows app for native cursor telemetry,
                  DPI-aware mapping, and export-grade zoom keyframes.
                </p>
              </div>
            )}
            <div className={cn(
              "flex items-center justify-between p-3 rounded-xl bg-secondary/30 border border-border/40",
              isBrowserFallback && "opacity-50"
            )}>
              <div>
                <div className="flex items-center gap-1.5">
                  <p className="text-xs font-medium">Smart Zoom</p>
                  {isBrowserFallback && <Lock size={10} className="text-amber-400/70" />}
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {isBrowserFallback
                    ? "Cursor-follow · requires native mode"
                    : "Cursor-follow · locks on clicks"}
                </p>
              </div>
              <Switch
                checked={autoZoom}
                onCheckedChange={setAutoZoom}
                className="scale-90"
                disabled={isBrowserFallback}
              />
            </div>
            {autoZoom && !isBrowserFallback && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-purple-500/8 border border-purple-500/15 text-[10px] text-purple-300/80">
                  <ZoomIn className="h-3 w-3 shrink-0" />
                  {effectiveMouseEvents.length > 0
                    ? <span>{effectiveMouseEvents.length.toLocaleString()} samples · {effectiveMouseEvents.filter(e => e.click).length} clicks{cursorDataset ? " · native" : " · browser"}</span>
                    : <span>No cursor data captured · synthetic fallback active</span>
                  }
                </div>
                <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-secondary/20 border border-border/20">
                  <div className={cn(
                    "h-1.5 w-1.5 rounded-full transition-colors",
                    isClickZoomActive
                      ? "bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.8)]"
                      : "bg-muted-foreground/30"
                  )} />
                  <span className="text-[10px] text-muted-foreground">
                    {isClickZoomActive
                      ? `Click zoom ×${zoomScale.toFixed(2)}`
                      : "Zoom idle · waiting for click"}
                  </span>
                </div>
                {/* Keyframe summary */}
                {editableKeyframes.length > 0 && (
                  <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-secondary/20 border border-border/20">
                    <Cpu className="h-3 w-3 text-blue-400 shrink-0" />
                    <span className="text-[10px] text-muted-foreground">
                      {editableKeyframes.filter(k => k.scale > 1).length} zoom keyframes auto-generated
                    </span>
                    {onRegenerateKeyframes && (
                      <button
                        onClick={onRegenerateKeyframes}
                        className="ml-auto text-[9px] text-blue-400 hover:text-blue-300 underline underline-offset-2"
                      >
                        Regen
                      </button>
                    )}
                  </div>
                )}
                {/* Cursor-follow zoom toggle */}
                <div className="flex items-center justify-between">
                  <div>
                    <Label className="text-xs text-muted-foreground">Follow Cursor</Label>
                    <p className="text-[10px] text-muted-foreground/60 mt-0.5">Zoom centers on mouse position</p>
                  </div>
                  <Switch
                    checked={followCursorZoom}
                    onCheckedChange={setFollowCursorZoom}
                    className="scale-90"
                  />
                </div>
              </div>
            )}
          </SidebarSection>

          <div className="h-px bg-border/40" />

          <SidebarSection
            icon={<Layout className="h-4 w-4 text-blue-400" />}
            title="Background"
          >
            <Tabs defaultValue="color" className="w-full">
              <TabsList className="w-full grid grid-cols-2 h-8 bg-secondary/40">
                <TabsTrigger
                  value="color"
                  className="text-xs h-7"
                  onClick={() => setBackgroundType("color")}
                >
                  Color
                </TabsTrigger>
                <TabsTrigger
                  value="image"
                  className="text-xs h-7"
                  onClick={() => setBackgroundType("image")}
                >
                  Image
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <div className="grid grid-cols-6 gap-2">
              {gradients.map((bg, i) => (
                <button
                  key={i}
                  title={bg.label}
                  className={cn(
                    "w-8 h-8 rounded-full ring-2 ring-offset-2 ring-offset-background transition-all hover:scale-110",
                    bg.cls,
                    backgroundColor === bg.cls ? "ring-primary" : "ring-transparent"
                  )}
                  onClick={() => setBackgroundColor(bg.cls)}
                />
              ))}
            </div>

            <SliderRow label="Padding" value={padding} onChange={setPadding} max={100} unit="px" />
          </SidebarSection>

          <div className="h-px bg-border/40" />

          <SidebarSection
            icon={<Monitor className="h-4 w-4 text-green-400" />}
            title="Video Style"
          >
            <SliderRow label="Corner Radius" value={borderRadius} onChange={setBorderRadius} max={32} unit="px" />
            <SliderRow label="Drop Shadow" value={shadow} onChange={setShadow} max={100} unit="%" />

            {/* Auto Fit toggle */}
            <div className="flex items-center justify-between mt-1 px-0.5">
              <span className="text-xs text-muted-foreground">Auto Fit Ratio</span>
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-muted-foreground/60 font-mono">
                  {autoFit ? "auto" : aspectRatio}
                </span>
                <Switch
                  checked={autoFit}
                  onCheckedChange={(v) => {
                    setAutoFit(v);
                    // Re-detect immediately if turning on
                    if (v && videoRef.current?.videoWidth) {
                      setAspectRatio(detectBestRatio(videoRef.current));
                    }
                  }}
                  className="scale-90"
                />
              </div>
            </div>
          </SidebarSection>

          <div className="h-px bg-border/40" />

          <SidebarSection
            icon={<Camera className="h-4 w-4 text-pink-400" />}
            title="Face Cam"
          >
            <div className="flex items-center justify-between p-3 rounded-xl bg-secondary/30 border border-border/40">
              <div>
                <p className="text-xs font-medium">Show Webcam</p>
                <p className="text-[11px] text-muted-foreground mt-0.5">Overlay face on video</p>
              </div>
              <Switch checked={showWebcam} onCheckedChange={setShowWebcam} className="scale-90" />
            </div>

            {showWebcam && (
              <div className="space-y-3 mt-1">
                {/* Shape picker */}
                <div className="space-y-1.5">
                  <p className="text-xs text-muted-foreground">Shape</p>
                  <div className="grid grid-cols-2 gap-2">
                    {(["ellipse", "rectangle"] as const).map((shape) => (
                      <button
                        key={shape}
                        onClick={() => setWebcamShape(shape)}
                        className={cn(
                          "flex flex-col items-center gap-1.5 p-2 rounded-lg border text-xs font-medium transition-all",
                          webcamShape === shape
                            ? "bg-pink-500/20 border-pink-500/50 text-pink-300"
                            : "border-border/40 text-muted-foreground hover:border-border"
                        )}
                      >
                        <div
                          className={cn(
                            "w-8 h-6 bg-gradient-to-br from-pink-500/60 to-purple-500/60 border border-white/20",
                            shape === "ellipse" ? "rounded-full" : "rounded-sm"
                          )}
                        />
                        {shape === "ellipse" ? "Circle" : "Rect"}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Position picker */}
                <div className="space-y-1.5">
                  <p className="text-xs text-muted-foreground">Position</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(["bottom-right", "bottom-left", "top-right", "top-left"] as const).map((pos) => (
                      <button
                        key={pos}
                        onClick={() => setWebcamPos(pos)}
                        className={cn(
                          "text-[11px] py-1 px-2 rounded-lg border transition-all",
                          webcamPos === pos
                            ? "bg-pink-500/20 border-pink-500/50 text-pink-300"
                            : "border-border/40 text-muted-foreground hover:border-border"
                        )}
                      >
                        {pos.replace("-", " ")}
                      </button>
                    ))}
                  </div>
                </div>

                <SliderRow label="Size" value={webcamSize} onChange={setWebcamSize} min={80} max={280} step={10} unit="px" />
              </div>
            )}
          </SidebarSection>

          <div className="h-px bg-border/40" />

          <SidebarSection icon={<MousePointer2 className="h-4 w-4 text-amber-400" />} title="Cursor">
            {isBrowserFallback ? (
              <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[10px] text-amber-400/90">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                <span>Cursor Replacement: Unsupported in browser mode</span>
              </div>
            ) : (
              <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-amber-500/8 border border-amber-500/15 text-[10px] text-amber-300/80">
                <MousePointer2 className="h-3 w-3 shrink-0" />
                <span>Cursor Replacement: Supported · Native Windows</span>
              </div>
            )}
            {/* Custom cursor toggle */}
            <div className="flex items-center justify-between">
              <div>
                <Label className="text-xs text-muted-foreground">Custom Cursor</Label>
                <p className="text-[10px] text-muted-foreground/60 mt-0.5">Replace OS cursor with overlay</p>
              </div>
              <Switch checked={useCustomCursor} onCheckedChange={setUseCustomCursor} className="scale-90" />
            </div>
            {/* Click effect toggle */}
            <div className="flex items-center justify-between">
              <div>
                <Label className="text-xs text-muted-foreground">Click Effect</Label>
                <p className="text-[10px] text-muted-foreground/60 mt-0.5">Ripple animation on click</p>
              </div>
              <Switch checked={enableClickEffect} onCheckedChange={setEnableClickEffect} className="scale-90" />
            </div>
            {useCustomCursor && (
              <>
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-muted-foreground">Smooth Movement</Label>
                  <Switch checked={smoothCursor} onCheckedChange={setSmoothCursor} className="scale-90" />
                </div>
                <SliderRow label="Size" value={cursorSize} onChange={setCursorSize} min={50} max={200} step={10} unit="%" />
              </>
            )}
          </SidebarSection>

          <div className="h-px bg-border/40" />

          {/* Native Pipeline Status */}
          <SidebarSection
            icon={<Cpu className="h-4 w-4 text-blue-400" />}
            title="Capture Pipeline"
          >
            <NativePipelineStatus
              isNative={isNative}
              captureMode={captureMode}
              cursorDataset={cursorDataset ?? null}
              zoomKeyframes={editableKeyframes}
              liveSampleCount={liveSampleCount}
            />
          </SidebarSection>

        </div>

        {/* Canvas — editor-canvas-zone; cursor-none only when custom cursor overlay is active */}
        <div className={cn("flex-1 bg-zinc-950 flex flex-col editor-canvas-zone", useCustomCursor && "cursor-none")}>
          <div className="flex-1 flex items-center justify-center p-10 overflow-hidden">
            <div
              className={cn(
                "w-full h-full flex items-center justify-center transition-all duration-500 rounded-2xl overflow-hidden",
                backgroundType === "color"
                  ? backgroundColor
                  : "bg-[url('https://images.unsplash.com/photo-1550684848-fac1c5b4e853?w=1200&q=80')] bg-cover bg-center"
              )}
              style={{
                padding: `${padding[0]}px`,
                boxShadow: "0 20px 60px rgba(0,0,0,0.55), 0 4px 20px rgba(0,0,0,0.4)",
              }}
            >
              <div
                ref={canvasRef}
                className="relative w-full h-full bg-black overflow-hidden transition-all duration-300 cursor-none"
                style={{
                  borderRadius: `${borderRadius[0]}px`,
                  boxShadow: `0 ${Math.round(shadow[0] * 0.4)}px ${shadow[0] * 1.4}px -8px rgba(0,0,0,${shadow[0] / 100 * 0.75}), 0 0 0 1px rgba(255,255,255,0.04)`,
                }}
                onClick={handleCanvasClick}
                onPointerDown={handleCanvasPointerDown}
                onPointerUp={onCanvasPointerUp}
                onPointerLeave={onCanvasPointerLeave}
                onMouseMove={onCanvasMouseMove}
                onMouseLeave={onCanvasMouseLeave}
              >
                {/* Video or placeholder */}
                {recordedVideoUrl ? (
                  <div className="video-wrapper">
                    <div className="video-container">
                      {/* Blurred background layer — same src, GPU-composited, no extra audio */}
                      <video
                        ref={bgVideoRef}
                        className="video-bg"
                        src={recordedVideoUrl}
                        muted
                        playsInline
                        aria-hidden="true"
                        tabIndex={-1}
                      />
                      {/* Main sharp video */}
                      <motion.video
                        ref={videoRef}
                        src={recordedVideoUrl}
                        controls={false}
                        className="video-main"
                        style={{
                          cursor: useCustomCursor ? "none" : "default",
                          // Keyframe-driven zoom (during playback) or event-driven (live scrubbing).
                          // Both use the same interpolation functions as the export compositor —
                          // preview == export is guaranteed.
                          scale: autoZoom ? activeScaleMV : 1,
                          originX: autoZoom ? activeOriginX : 0.5,
                          originY: autoZoom ? activeOriginY : 0.5,
                        }}
                        onLoadedMetadata={() => { if (videoRef.current) setVideoDuration(videoRef.current.duration); }}
                      />
                      {/* Vignette overlay */}
                      <div className="video-vignette" aria-hidden="true" />
                    </div>
                  </div>
                ) : (
                  <motion.img
                    src="https://images.unsplash.com/photo-1486312338219-ce68d2c6f44d?w=1200&q=80"
                    alt="Video Content"
                    className="w-full h-full object-cover"
                    style={{
                      scale: autoZoom ? activeScaleMV : 1,
                      originX: autoZoom ? activeOriginX : 0.5,
                      originY: autoZoom ? activeOriginY : 0.5,
                    }}
                  />
                )}

                {/* Click ripple — only rendered when enableClickEffect is ON */}
                <AnimatePresence>
                  {enableClickEffect && autoZoom && isClickZoomActive && activeZoomTrigger && (
                    <motion.div
                      key={`${activeZoomTrigger.centerX.toFixed(1)}-${activeZoomTrigger.centerY.toFixed(1)}-${activeZoomTrigger.triggeredAt}`}
                      className="absolute pointer-events-none z-30"
                      style={{
                        left: `${activeZoomTrigger.centerX}%`,
                        top: `${activeZoomTrigger.centerY}%`,
                        translateX: "-50%",
                        translateY: "-50%",
                      }}
                      initial={{ scale: 0, opacity: 0.9 }}
                      animate={{ scale: 3, opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.55, ease: "easeOut" }}
                    >
                      <div className="w-10 h-10 rounded-full border-2 border-amber-400/80" />
                    </motion.div>
                  )}
                </AnimatePresence>
                {/* Webcam face overlay */}
                {showWebcam && (
                  <div
                    className={cn(
                      "absolute z-20 overflow-hidden border-2 border-white/20 shadow-xl",
                      webcamShape === "ellipse" ? "rounded-full" : "rounded-xl",
                      webcamPos === "bottom-right" && "bottom-4 right-4",
                      webcamPos === "bottom-left" && "bottom-4 left-4",
                      webcamPos === "top-right" && "top-4 right-4",
                      webcamPos === "top-left" && "top-4 left-4",
                    )}
                    style={{
                      width: webcamSize[0],
                      height: webcamShape === "ellipse" ? webcamSize[0] : Math.round(webcamSize[0] * 0.75),
                    }}
                  >
                    {webcamStream ? (
                      <WebcamVideo
                        stream={webcamStream}
                        className="w-full h-full object-cover scale-x-[-1]"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-purple-800/80 to-pink-800/80 flex items-center justify-center">
                        <Camera className="h-6 w-6 text-white/50" />
                      </div>
                    )}
                  </div>
                )}

                {/*
                  ─── EVENT-DRIVEN CURSOR OVERLAY ───────────────────────────────
                  Only rendered when useCustomCursor is ON.
                  When OFF: OS cursor is visible normally (no duplication).
                  When ON: OS cursor is hidden via injected CSS, this overlay
                  is the ONLY visible cursor — driven by CursorReplayEvent[].
                */}
                {useCustomCursor && (
                <motion.div
                  className="absolute pointer-events-none z-40"
                  style={{ left: cursorLeft, top: cursorTop }}
                >
                  <motion.div
                    animate={
                      autoZoom && isClickZoomActive
                        ? { scale: (cursorSize[0] / 100) * 1.25 }
                        : { scale: cursorSize[0] / 100 }
                    }
                    style={{ transformOrigin: "top left" }}
                    transition={{ type: "spring", stiffness: 400, damping: 20 }}
                  >
                    <MousePointer2 className="w-5 h-5 text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] fill-white" />
                  </motion.div>
                </motion.div>
                )}

                {/* Debug overlay — verify zoom origin matches cursor position */}
                <AnimatePresence>
                  {showDebug && (
                    <motion.div
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 4 }}
                      className="absolute bottom-2 left-2 z-50 pointer-events-none font-mono text-[10px] leading-relaxed px-2.5 py-2 rounded-lg"
                      style={{ background: "rgba(0,0,0,0.75)", border: "1px solid rgba(139,92,246,0.4)" }}
                    >
                      <div className="text-purple-300 font-bold mb-1">Event-Driven Cursor Debug</div>
                      <div className="text-green-400">Cursor: {debugDisplay.cursorX.toFixed(1)}%, {debugDisplay.cursorY.toFixed(1)}%</div>
                      <div className="text-amber-400">Zoom Origin: {debugDisplay.zoomX.toFixed(1)}%, {debugDisplay.zoomY.toFixed(1)}%</div>
                      <div className="text-blue-400">Scale: ×{debugDisplay.scale.toFixed(3)}</div>
                      <div className="text-cyan-400">
                        Source: {debugSnapshot.current.source} · {effectiveMouseEvents.length.toLocaleString()} samples
                        {effectiveMouseEvents.length === 0 ? " (synthetic)" : cursorDataset ? " (native)" : " (browser)"}
                      </div>
                      <div className="text-purple-300">Keyframes: {editableKeyframes.length} · State: {debugSnapshot.current.interactionState}</div>
                      <div className="text-blue-300 text-[9px]">
                        Zoom mode: {hasKeyframes && isPlaying ? "keyframe-driven (preview==export)" : "event-driven (live)"}
                      </div>
                      <div className={cn("mt-1 text-[9px]",
                        isClickZoomActive ? "text-amber-400" : "text-muted-foreground"
                      )}>
                        {isClickZoomActive ? "⚡ Click zoom active" : "— Zoom idle"}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Play overlay */}
                {!isPlaying && (
                  <div className={cn("absolute inset-0 flex items-center justify-center bg-black/20", useCustomCursor && "cursor-none")}>
                    <motion.button
                      whileHover={{ scale: 1.08 }}
                      whileTap={{ scale: 0.94 }}
                      className={cn("h-16 w-16 rounded-full flex items-center justify-center", useCustomCursor ? "cursor-none" : "cursor-pointer")}
                      style={{
                        background: "rgba(255,255,255,0.12)",
                        border: "1px solid rgba(255,255,255,0.2)",
                        backdropFilter: "blur(8px)",
                      }}
                      onClick={togglePlay}
                    >
                      <Play className="h-7 w-7 fill-white text-white ml-1" />
                    </motion.button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Timeline — editor-timeline-zone restores normal cursor here */}
          <div
            className="border-t border-border/30 px-4 pt-3 pb-3 flex flex-col gap-2.5 shrink-0 cursor-auto editor-timeline-zone"
            style={{
              background: "linear-gradient(to bottom, rgba(255,255,255,0.02), rgba(0,0,0,0.18))",
              backdropFilter: "blur(2px)",
            }}
          >
            {/* Controls bar — grouped play/pause + trim info */}
            <div
              className="flex items-center justify-between rounded-xl px-3 py-2"
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.07)",
              }}
            >
              {/* Left: trim info badge */}
              <div className="flex items-center gap-2 min-w-0">
                {(trimStart > 0 || trimEnd < 100) ? (
                  <span className="text-[10px] text-purple-300/90 px-2 py-0.5 rounded-full bg-purple-500/12 border border-purple-500/25 font-medium">
                    ✂ {formatTime((trimStart / 100) * videoDuration)} – {formatTime((trimEnd / 100) * videoDuration)}
                  </span>
                ) : (
                  <span className="text-[10px] text-muted-foreground/50 font-mono tabular-nums">
                    {formatTime(currentTime)} / {videoDuration > 0 ? formatTime(videoDuration) : "--:--"}
                  </span>
                )}
              </div>

              {/* Center: play button (primary action) */}
              <button
                onClick={togglePlay}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold text-white transition-all active:scale-95"
                style={{
                  background: isPlaying
                    ? "rgba(239,68,68,0.85)"
                    : "linear-gradient(135deg, rgba(124,58,237,0.9), rgba(59,130,246,0.85))",
                  boxShadow: isPlaying
                    ? "0 0 12px rgba(239,68,68,0.35), 0 2px 6px rgba(0,0,0,0.3)"
                    : "0 0 12px rgba(124,58,237,0.3), 0 2px 6px rgba(0,0,0,0.3)",
                }}
              >
                {isPlaying ? (
                  <><Pause className="h-3.5 w-3.5" /> Pause</>
                ) : (
                  <><Play className="h-3.5 w-3.5 fill-white" /> Play</>
                )}
              </button>

              {/* Right: silence detection + reset trim */}
              <div className="flex items-center gap-1 min-w-0 justify-end">
                {/* Analyze Silence button — user-triggered only */}
                {recordedBlob && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className={cn(
                      "h-6 px-2.5 text-[10px] rounded-lg transition-all gap-1",
                      isAnalyzingSilence
                        ? "text-muted-foreground cursor-not-allowed"
                        : silenceRanges.length > 0
                        ? "text-red-400/90 hover:bg-red-500/10 hover:text-red-300"
                        : "text-muted-foreground hover:bg-white/8 hover:text-foreground"
                    )}
                    onClick={handleAnalyzeSilence}
                    disabled={isAnalyzingSilence || isPlaying}
                    title={isPlaying ? "Pause playback before analyzing" : "Detect silent segments"}
                  >
                    {isAnalyzingSilence ? (
                      <><Loader2 className="h-3 w-3 animate-spin" /> Analyzing…</>
                    ) : silenceRanges.length > 0 ? (
                      <><Scissors className="h-3 w-3" /> {silenceRanges.length} silent{silenceRanges.length === 1 ? "" : "s"}</>
                    ) : (
                      <><Scissors className="h-3 w-3" /> Detect Silence</>
                    )}
                  </Button>
                )}
                {/* Noise Reduction — user-triggered, never automatic */}
                <Button
                  variant="ghost"
                  size="sm"
                  className={cn(
                    "h-6 px-2.5 text-[10px] rounded-lg transition-all gap-1",
                    isReducingNoise
                      ? "text-muted-foreground cursor-not-allowed"
                      : noiseResult
                      ? "text-emerald-400/90 hover:bg-emerald-500/10 hover:text-emerald-300"
                      : "text-muted-foreground hover:bg-white/8 hover:text-foreground"
                  )}
                  onClick={handleReduceNoise}
                  disabled={isReducingNoise || isPlaying}
                  title={
                    isPlaying
                      ? "Pause playback before reducing noise"
                      : noiseResult
                      ? `Noise reduced: ${noiseResult.gatedPercent}% gated`
                      : "Apply noise gate to reduce background noise"
                  }
                >
                  {isReducingNoise ? (
                    <><Loader2 className="h-3 w-3 animate-spin" /> Reducing…</>
                  ) : noiseResult ? (
                    <><Volume2 className="h-3 w-3" /> {noiseResult.gatedPercent}% cleaned</>
                  ) : (
                    <><Volume2 className="h-3 w-3" /> Reduce Noise</>
                  )}
                </Button>
                {/* Noise Reduction Sliders — shown when noise button is visible */}
                {!isPlaying && (
                  <div className="flex items-center gap-3 ml-1 pl-2 border-l border-white/10">
                    {/* Noise Strength */}
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] text-muted-foreground/70 whitespace-nowrap">Strength</span>
                      <input
                        type="range"
                        min="0"
                        max="0.1"
                        step="0.005"
                        value={noiseStrength}
                        onChange={(e) => {
                          setNoiseStrength(Number(e.target.value));
                          setNoiseResult(null); // reset result when settings change
                        }}
                        className="w-16 h-0.5 accent-violet-500 cursor-pointer"
                        title={`Noise strength: ${noiseStrength.toFixed(3)} (0.01=light, 0.02–0.04=balanced, 0.05+=aggressive)`}
                      />
                      <span className="text-[9px] text-muted-foreground/50 font-mono w-8 tabular-nums">
                        {noiseStrength.toFixed(3)}
                      </span>
                    </div>
                    {/* Smoothing */}
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] text-muted-foreground/70 whitespace-nowrap">Smooth</span>
                      <input
                        type="range"
                        min="0"
                        max="0.5"
                        step="0.05"
                        value={smoothing}
                        onChange={(e) => {
                          setSmoothing(Number(e.target.value));
                          setNoiseResult(null); // reset result when settings change
                        }}
                        className="w-16 h-0.5 accent-violet-500 cursor-pointer"
                        title={`Smoothing: ${smoothing.toFixed(2)} (0.05=subtle, 0.1–0.2=natural, 0.3+=soft)`}
                      />
                      <span className="text-[9px] text-muted-foreground/50 font-mono w-6 tabular-nums">
                        {smoothing.toFixed(2)}
                      </span>
                    </div>
                  </div>
                )}
                {(trimStart > 0 || trimEnd < 100) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2.5 text-[10px] text-muted-foreground hover:bg-white/8 hover:text-foreground rounded-lg"
                    onClick={() => { setTrimStart(0); setTrimEnd(100); }}
                  >
                    Reset Trim
                  </Button>
                )}
              </div>
            </div>

            {/* Time ruler */}
            <div className="flex items-center justify-between text-[10px] text-muted-foreground/60 font-mono px-0.5">
              <span>00:00</span>
              <span>{videoDuration > 0 ? formatTime(videoDuration / 4) : "00:15"}</span>
              <span className="font-bold text-foreground/70 tabular-nums">{formatTime(currentTime)}</span>
              <span>{videoDuration > 0 ? formatTime((videoDuration * 3) / 4) : "00:45"}</span>
              <span>{videoDuration > 0 ? formatTime(videoDuration) : "01:00"}</span>
            </div>

            {/* Main track */}
            <div
              ref={timelineRef}
              className="relative overflow-visible cursor-pointer select-none rounded-xl hover:brightness-110 transition-[filter]"
              style={{
                height: "48px",
                background: "linear-gradient(to bottom, rgba(255,255,255,0.06), rgba(0,0,0,0.35))",
                border: "1px solid rgba(255,255,255,0.08)",
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.06), 0 2px 12px rgba(0,0,0,0.35)",
              }}
              onMouseDown={handleTimelineMouseDown}
            >
              {/* Trim region shading (dimmed outside trim) */}
              <div
                className="absolute top-0 h-full bg-black/50 rounded-l-xl pointer-events-none z-10"
                style={{ left: 0, width: `${trimStart}%` }}
              />
              <div
                className="absolute top-0 h-full bg-black/50 rounded-r-xl pointer-events-none z-10"
                style={{ left: `${trimEnd}%`, right: 0 }}
              />

              {/* Active trim region highlight */}
              <div
                className="absolute top-0 h-full pointer-events-none z-[5]"
                style={{
                  left: `${trimStart}%`,
                  width: `${trimEnd - trimStart}%`,
                  background: "rgba(124,58,237,0.08)",
                  borderLeft: "2px solid rgba(124,58,237,0.4)",
                  borderRight: "2px solid rgba(124,58,237,0.4)",
                }}
              />

              {/* Waveform canvas — precomputed once, GPU-drawn */}
              <canvas
                ref={waveformCanvasRef}
                className="absolute inset-0 w-full h-full pointer-events-none rounded-xl"
                style={{ opacity: waveform.length > 0 ? 0.45 : 0 }}
              />

              {/* Silence range markers — rendered only when detection has run */}
              {silenceRanges.length > 0 && videoDuration > 0 &&
                silenceRanges.map((range, index) => {
                  const leftPct = (range.start / videoDuration) * 100;
                  const widthPct = ((range.end - range.start) / videoDuration) * 100;
                  // Safety guard: skip degenerate ranges
                  if (widthPct <= 0 || leftPct < 0 || leftPct > 100) return null;
                  return (
                    <div
                      key={`silence-${index}`}
                      className="absolute top-0 h-full pointer-events-none z-[8]"
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        background: "rgba(239,68,68,0.18)",
                        borderLeft: "1px solid rgba(239,68,68,0.55)",
                        borderRight: "1px solid rgba(239,68,68,0.55)",
                      }}
                      title={`Silent: ${range.start.toFixed(1)}s – ${range.end.toFixed(1)}s`}
                    >
                      {/* Label — only shown when region is wide enough */}
                      {widthPct > 4 && (
                        <span
                          className="absolute top-1 left-1/2 -translate-x-1/2 text-[8px] font-semibold text-red-400/80 whitespace-nowrap select-none"
                          style={{ textShadow: "0 1px 3px rgba(0,0,0,0.8)" }}
                        >
                          ✂ silent
                        </span>
                      )}
                    </div>
                  );
                })
              }

              {/* Zoom markers (manual clicks in editor) */}
              {autoZoom && zoomMarkers.length > 0 && (
                <>
                  {zoomMarkers.map((pct, i) => (
                    <div key={i} className="absolute top-0 h-full w-0.5 bg-purple-500/80 z-20" style={{ left: `${pct}%` }}>
                      <div className="absolute top-0 -translate-x-1/2 bg-purple-600 text-[9px] text-white px-1 py-0.5 rounded-b flex items-center gap-0.5">
                        <ZoomIn className="h-2 w-2" /> Z
                      </div>
                    </div>
                  ))}
                </>
              )}

              {/* Click event markers from recorded session */}
              {autoZoom && effectiveMouseEvents.length > 0 && videoDuration > 0 && (() => {
                const clickEvts = effectiveMouseEvents.filter(e => e.click);
                return clickEvts.map((evt, i) => {
                  const pct = timeToPercent(evt.t, videoDuration);
                  return (
                    <div key={`click-${i}`} className="absolute top-0 h-full z-20" style={{ left: `${pct}%` }}>
                      <div className="absolute top-1 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-amber-400 border border-amber-300 shadow-[0_0_5px_rgba(251,191,36,0.9)]" title={`Click at ${evt.t.toFixed(1)}s`} />
                      <div className="absolute top-3 bottom-0 -translate-x-1/2 w-px bg-amber-400/15" />
                    </div>
                  );
                });
              })()}

              {/* Playhead — yellow with top caret + glowing line */}
              <div
                className="absolute top-0 h-full z-30 pointer-events-none"
                style={{ left: `${timeToPercent(currentTime, videoDuration)}%` }}
              >
                {/* Caret triangle */}
                <div
                  className="absolute -translate-x-1/2"
                  style={{
                    top: 0,
                    width: 0,
                    height: 0,
                    borderLeft: "5px solid transparent",
                    borderRight: "5px solid transparent",
                    borderTop: "7px solid #ffd60a",
                    filter: "drop-shadow(0 0 4px rgba(255,214,10,0.8))",
                  }}
                />
                {/* Line */}
                <div
                  className="absolute top-[7px] bottom-0 -translate-x-1/2"
                  style={{
                    width: "2px",
                    background: "linear-gradient(to bottom, #ffd60a, rgba(255,214,10,0.5))",
                    boxShadow: "0 0 6px rgba(255,214,10,0.5)",
                  }}
                />
              </div>

              {/* Trim start handle */}
              <div
                data-trim-handle="start"
                className="absolute top-0 h-full z-40 cursor-ew-resize flex items-center justify-center"
                style={{ left: `${trimStart}%`, width: "14px", transform: "translateX(-50%)" }}
                onMouseDown={(e) => handleTrimHandleMouseDown(e, "start")}
              >
                <div className={cn(
                  "w-1.5 h-full rounded-full transition-colors",
                  isDraggingTrim === "start" ? "bg-purple-300 shadow-[0_0_8px_rgba(167,139,250,0.8)]" : "bg-purple-500/70 hover:bg-purple-400"
                )} />
              </div>

              {/* Trim end handle */}
              <div
                data-trim-handle="end"
                className="absolute top-0 h-full z-40 cursor-ew-resize flex items-center justify-center"
                style={{ left: `${trimEnd}%`, width: "14px", transform: "translateX(-50%)" }}
                onMouseDown={(e) => handleTrimHandleMouseDown(e, "end")}
              >
                <div className={cn(
                  "w-1.5 h-full rounded-full transition-colors",
                  isDraggingTrim === "end" ? "bg-purple-300 shadow-[0_0_8px_rgba(167,139,250,0.8)]" : "bg-purple-500/70 hover:bg-purple-400"
                )} />
              </div>
            </div>

            {/* Zoom Keyframe Timeline — shown when Smart Zoom is on */}
            {autoZoom && (
              <ZoomKeyframeTimeline
                keyframes={editableKeyframes}
                duration={videoDuration || 60}
                currentTime={currentTime}
                onPreviewSeek={previewSeek}
                onSeek={(t) => {
                  isTimelineSeeking.current = false;
                  if (!Number.isFinite(t)) return;
                  const v = videoRef.current;
                  if (!v) return;
                  safeSeek(v, t);
                  if (Number.isFinite(v.currentTime)) setCurrentTime(v.currentTime);
                }}
                onKeyframeChange={setEditableKeyframes}
                onAddKeyframe={addZoomKeyframe}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Editor;

