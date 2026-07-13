/**
 * useHybridRecorder — React hook that orchestrates the hybrid recording pipeline.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Hybrid Architecture
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   Electron (native):
 *     - Video capture via desktopCapturer
 *     - Cursor telemetry via Windows Raw Input (GetCursorPos + WH_MOUSE_LL)
 *     - DPI-aware multi-monitor coordinate mapping
 *     - Persists cursor.json + recording.mp4 to disk
 *
 *   Browser (fallback):
 *     - Video via getDisplayMedia
 *     - Cursor tracking via DOM mouse events + rAF heartbeat
 *     - Telemetry stored in memory as CursorDataset
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  State machine
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   idle → countdown → recording → paused → finished → editing
 *                                 ↑___________|
 */

import React, { useRef, useState, useCallback, useEffect } from "react";
import {
  nativeBridge,
  isElectron,
  getCaptureMode,
  getCaptureCapabilities,
  type CaptureMode,
  type CaptureCapabilities,
  type RecorderStartOptions,
  type RecordingArtifacts,
  type NativeCursorSample,
  type RegionBounds,
  type CaptureSource,
} from "../lib/nativeBridge";
import type { SourceSegment } from "../lib/timelineState";
import { DEFAULT_FRAME_RATE, normalizeFrameRate } from "../lib/frameRate";

export type { RegionBounds };
import {
  CursorDatasetBuilder,
  CursorDatasetAccessor,
  migrateLegacyEvents,
} from "../lib/cursorDataset";
import {
  generateZoomKeyframes,
  type ZoomKeyframe,
  type ZoomKeyframeGeneratorOptions,
} from "../lib/zoomKeyframes";
import {
  getDevicePixelRatio,
  screenToRecordingRegion,
  getRecordingRegionFromTrack,
  type CursorEvent,
} from "../lib/cursorEngine";
import {
  preprocessCursorDataset,
  type PreprocessorOptions,
  type ProcessedCursorDataset,
} from "../lib/cursorPreprocessor";

export interface WebcamLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  shape: "ellipse" | "rectangle";
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RecordingPhase =
  | "idle"
  | "source-selection"
  | "countdown"
  | "recording"
  | "paused"
  | "processing"
  | "preview"
  | "editing"
  | "exporting";

export type RecordingState = RecordingPhase;

export interface HybridRecorderOptions {
  /** Frames per second */
  frameRate?: number;
  /** Resolution preset */
  resolution?: "1080p" | "4K";
  /** Microphone device id */
  micDeviceId?: string | null;
  /** Keep the microphone track available while controlling whether it is audible. */
  micEnabled?: boolean;
  /** Zoom keyframe generation options */
  zoomKeyframeOpts?: ZoomKeyframeGeneratorOptions;
  /** Cursor preprocessing options — applied after recording stops */
  preprocessorOpts?: PreprocessorOptions;
  /**
   * When true, attempts to capture the screen without the system cursor
   * baked into the video frames (Chrome 94+ only).
   * @default true
   */
  suppressSystemCursor?: boolean;
  /** Optional webcam stream recorded as a separate camera track. */
  webcamStream?: MediaStream | null;
  /** Kept for API compatibility; camera is no longer baked into screen video. */
  webcamLayout?: React.MutableRefObject<WebcamLayout | null>;
}

export interface HybridRecorderState {
  recordingState: RecordingState;
  countdown: number;
  elapsedSeconds: number;
  fileSizeBytes: number;

  /** The recorded video as a blob URL (ready for the editor) */
  recordedVideoUrl: string | null;
  /** The recorded video blob */
  recordedBlob: Blob | null;
  /** The recorded camera track as a blob URL */
  cameraVideoUrl: string | null;
  /** The recorded camera track blob */
  cameraBlob: Blob | null;

  /** Full cursor telemetry dataset */
  cursorDataset: CursorDatasetAccessor | null;
  /** Legacy CursorEvent[] derived from the dataset (for useCursorEngine) */
  legacyCursorEvents: CursorEvent[];

  /**
   * Preprocessed cursor dataset — available after recording stops.
   * Contains smoothed path, gap-interpolated, hover-tagged samples.
   * Use this for zoom keyframe generation and export compositing.
   */
  preprocessedDataset: ProcessedCursorDataset | null;

  /** Auto-generated zoom keyframes */
  zoomKeyframes: ZoomKeyframe[];

  /** Path to the video on disk (Electron only) */
  videoPath: string | null;
  /** Path to cursor.json on disk (Electron only) */
  cursorDatasetPath: string | null;

  /** Live cursor sample count during recording */
  liveSampleCount: number;

  /** Whether we're running inside Electron */
  isNative: boolean;

  /**
   * Active capture pipeline mode.
   *
   * "native"           — full feature set (Electron + Windows telemetry)
   * "browser_fallback" — preview-only; Smart Zoom, cursor replacement, and
   *                      zoom keyframe generation are disabled.
   */
  captureMode: CaptureMode;

  /**
   * Full capability set for this capture pipeline.
   * Single source of truth — UI, pipeline, and export must all read from here.
   */
  capabilities: CaptureCapabilities;

  /**
   * Feature flags derived from captureMode.
   * Consumers should check these rather than captureMode directly.
   */
  features: {
    /** Real desktop-wide cursor telemetry available */
    cursorTelemetry: boolean;
    /** OS cursor can be suppressed from the video stream */
    cursorSuppression: boolean;
    /** Custom cursor replay overlay for export is enabled */
    cursorReplacement: boolean;
    /** Smart Zoom / zoom keyframe generation is enabled */
    smartZoom: boolean;
    /** Zoom keyframe generation is enabled */
    zoomKeyframes: boolean;
  };

  /** Whether the browser supports cursor suppression in screen capture */
  supportsCursorSuppression: boolean;
}

export interface HybridRecorderActions {
  startCountdown: () => void;
  stopRecording: () => void;
  pauseRecording: () => void;
  resumeRecording: () => void;
  startEditing: () => void;
  resetToIdle: () => void;
  setRecordingPhase: (phase: RecordingPhase) => void;
  /** Regenerate zoom keyframes with new options */
  regenerateKeyframes: (opts?: ZoomKeyframeGeneratorOptions) => void;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useHybridRecorder(
  opts: HybridRecorderOptions = {}
): HybridRecorderState & HybridRecorderActions & {
  screenStream: MediaStream | null;
  webcamStream: MediaStream | null;
  screenTrack: MediaStreamTrack | null;
  audioLevel: number;
  /** Live canvas capture stream — what the MediaRecorder records. */
  recordingStream: MediaStream | null;
  requestScreenCapture: (preselectedSourceId?: string) => Promise<MediaStream | null>;
  /**
   * Request capture for a pre-selected rectangular region.
   * Captures the full screen stream and records the `bounds` so the pipeline
   * can crop cursor coordinates and the export compositor can apply a crop.
   */
  requestRegionCapture: (bounds: RegionBounds) => Promise<MediaStream | null>;
  stopScreenCapture: () => void;
  /** The selected region bounds (null when recording full screen / window) */
  regionBounds: RegionBounds | null;
  /** Source switching during recording */
  sourceSegments: SourceSegment[];
  currentSourceName: string;
  replaceScreenSource: (source: CaptureSource) => Promise<boolean>;
  /** True while a source switch is in progress (freeze → pick → fade). */
  isSwitchingSource: boolean;
  /** Freeze the canvas before opening the source picker. */
  beginSourceSwitch: () => void;
  /** Cancel a source switch and resume the previous source. */
  cancelSourceSwitch: () => void;
  /** Kept for API compatibility; camera is no longer composited during recording. */
  updateWebcamLayout: (layout: WebcamLayout | null) => void;
} {
  const {
    frameRate,
    resolution = "1080p",
    micDeviceId = "default",
    micEnabled,
    zoomKeyframeOpts,
    preprocessorOpts,
    suppressSystemCursor = true,
    webcamStream: externalWebcamStream = null,
  } = opts;
  const safeFrameRate = normalizeFrameRate(frameRate, DEFAULT_FRAME_RATE);

  // ── Core state ────────────────────────────────────────────────────────────
  const [recordingState, setRecordingState] = useState<RecordingState>("idle");
  const [countdown, setCountdown] = useState(3);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [fileSizeBytes, setFileSizeBytes] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [liveSampleCount, setLiveSampleCount] = useState(0);

  // ── Artifacts ─────────────────────────────────────────────────────────────
  const [recordedVideoUrl, setRecordedVideoUrl] = useState<string | null>(null);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [cameraVideoUrl, setCameraVideoUrl] = useState<string | null>(null);
  const [cameraBlob, setCameraBlob] = useState<Blob | null>(null);
  const [cursorDataset, setCursorDataset] = useState<CursorDatasetAccessor | null>(null);
  const [legacyCursorEvents, setLegacyCursorEvents] = useState<CursorEvent[]>([]);
  const [preprocessedDataset, setPreprocessedDataset] = useState<ProcessedCursorDataset | null>(null);
  const [zoomKeyframesState, setZoomKeyframesState] = useState<ZoomKeyframe[]>([]);
  const [videoPath, setVideoPath] = useState<string | null>(null);
  const [cursorDatasetPath, setCursorDatasetPath] = useState<string | null>(null);

  // ── Media streams ─────────────────────────────────────────────────────────
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [webcamStream, setWebcamStream] = useState<MediaStream | null>(null);
  const [screenTrack, setScreenTrack] = useState<MediaStreamTrack | null>(null);
  /** Null = full screen / window; non-null = region capture mode */
  const [regionBounds, setRegionBounds] = useState<RegionBounds | null>(null);

  // ── Source switching state ────────────────────────────────────────────────
  const [sourceSegments, setSourceSegments] = useState<SourceSegment[]>([]);
  const [currentSourceName, setCurrentSourceName] = useState<string>("");

  // ── Internal refs ─────────────────────────────────────────────────────────
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const combinedStreamRef = useRef<MediaStream | null>(null);
  const cameraRecorderRef = useRef<MediaRecorder | null>(null);
  const screenChunksRef = useRef<Blob[]>([]);
  const cameraChunksRef = useRef<Blob[]>([]);
  const screenRecorderDoneRef = useRef(false);
  const cameraRecorderDoneRef = useRef(true);
  const finalizeDoneRef = useRef(false);
  const nativeArtifactsRef = useRef<RecordingArtifacts | null>(null);
  const nativeTelemetryHandlerRef = useRef<((batch: NativeCursorSample[]) => void) | null>(null);
  const finalizeGenerationRef = useRef(0);
  const stopDurationSecsRef = useRef(0);
  const recordingStartTimeRef = useRef<number>(0);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const countdownRef = useRef<NodeJS.Timeout | null>(null);
  const processingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Browser cursor tracking
  const datasetBuilderRef = useRef<CursorDatasetBuilder | null>(null);
  const mouseRafRef = useRef<number | null>(null);
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null);
  const recordingRegionRef = useRef<{ x: number; y: number; width: number; height: number }>({
    x: 0, y: 0, width: 1920, height: 1080,
  });
  // Throttle cursor samples to 10fps (100ms) to cap timeline growth
  const lastSampleTimeRef = useRef<number>(0);
  const CURSOR_SAMPLE_INTERVAL_MS = 100; // 10fps

  // Audio meter
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioRafRef = useRef<number | null>(null);
  const audioInputStreamRef = useRef<MediaStream | null>(null);

  // ── Canvas compositing infrastructure ────────────────────────────────────
  // ONE canvas + ONE video element feeds ONE MediaRecorder for the entire
  // recording session. Source switches swap the video element's srcObject
  // without ever touching the MediaRecorder.
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasVideoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRafRef = useRef<number | null>(null);
  const activeSourceStreamRef = useRef<MediaStream | null>(null);
  const canvasCaptureStreamRef = useRef<MediaStream | null>(null);
const isSwitchingSourceRef = useRef(false);
const canvasCtxRef = useRef<CanvasRenderingContext2D | null>(null);

// ── Source-switch rendering helpers ──────────────────────────────────────
// frozenRef: when true the render loop holds the last captured frame and
//   does NOT draw the live source video. This is asserted before opening the
//   source picker so the picker dialog never appears in the recording.
// switchFadeRef: when set, the render loop cross-fades from the last held
//   frame to the newly attached source over `duration` ms — a smooth
//   transition instead of a hard cut / black flash.
// lastFrameCanvasRef: offscreen canvas holding the most recent composited
//   frame; used both as the freeze source and the fade "from" image.
const frozenRef = useRef(false);
const switchFadeRef = useRef<{ startTime: number; duration: number } | null>(null);
const lastFrameCanvasRef = useRef<HTMLCanvasElement | null>(null);
const renderFrameCountRef = useRef(0);
const lastRenderTimeRef = useRef(0);
const recoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

// Exposed to consumers so the live preview can mirror the *recorded* canvas
// output (freeze/fade included) rather than the raw source stream, and so the
// UI can show a "Switching Source..." overlay during a switch.
const [recordingStream, setRecordingStream] = useState<MediaStream | null>(null);
const [isSwitchingSource, setIsSwitchingSource] = useState(false);

  const isNative = isElectron();
  const captureMode = getCaptureMode();
  const capabilities = getCaptureCapabilities();
  const PROCESSING_TIMEOUT_MS = 8000;
  const shouldRequestMicTrack = micDeviceId !== "none" || micEnabled !== undefined;
  const isMicCaptureEnabled = micEnabled ?? micDeviceId !== "none";

  // Feature flags — derived from capabilities so consumers never have to
  // inspect captureMode directly.
  const features: HybridRecorderState["features"] = {
    cursorTelemetry:   capabilities.hasDesktopTelemetry,
    cursorSuppression: capabilities.supportsCursorSuppression,
    cursorReplacement: capabilities.supportsCursorReplacement,
    smartZoom:         capabilities.supportsSmartZoom,
    zoomKeyframes:     capabilities.supportsSmartZoom,
  };

  // Detect browser cursor suppression support at mount time
  const [supportsCursorSuppression] = useState(() => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices) return false;
    const supported = navigator.mediaDevices.getSupportedConstraints();
    return !!(supported as Record<string, boolean>).cursor;
  });

  // ── Screen capture ────────────────────────────────────────────────────────

  const requestScreenCapture = useCallback(async (preselectedSourceId?: string): Promise<MediaStream | null> => {
    try {
      const [w, h] = resolution === "4K" ? [3840, 2160] : [1920, 1080];

      let stream: MediaStream | null = null;

      if (isNative) {
        // ── Electron path — MUST use desktopCapturer + getUserMedia ─────────
        // getDisplayMedia() fails in Electron ("NotSupportedError: Not supported").
        // The correct approach:
        //   1. Main process runs desktopCapturer.getSources() and returns a sourceId
        //      OR the user already picked one from the SourcePickerModal
        //   2. Renderer calls getUserMedia with chromeMediaSource + chromeMediaSourceId
        const sourceId = preselectedSourceId ?? await nativeBridge.getScreenSourceId();
        if (!sourceId) {
          console.error("[HybridRecorder] No screen source ID returned from main process");
          return null;
        }
        console.log("[HybridRecorder] Got sourceId:", sourceId);

        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            // @ts-ignore — chromeMediaSource is Electron/Chrome-specific
            mandatory: {
              chromeMediaSource: "desktop",
              chromeMediaSourceId: sourceId,
              maxWidth: w,
              maxHeight: h,
              maxFrameRate: safeFrameRate,
            },
          } as MediaTrackConstraints,
          audio: false, // Audio is handled separately (mic or loopback)
        });
        console.log("[HybridRecorder] Screen stream acquired via desktopCapturer ✅");
      } else {
        // ── Browser fallback — use getDisplayMedia ───────────────────────────
        // System cursor suppression is only meaningful in native Electron mode.
        const shouldSuppressCursor =
          captureMode === "native" && suppressSystemCursor && supportsCursorSuppression;

        if (shouldSuppressCursor) {
          try {
            stream = await (navigator.mediaDevices.getDisplayMedia as Function)({
              video: {
                width: w,
                height: h,
                frameRate: safeFrameRate,
                cursor: "never",
              },
              audio: false,
            });
          } catch {
            // Fall through to standard capture
          }
        }

        if (!stream) {
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: { width: w, height: h, frameRate: safeFrameRate },
            audio: false,
          });
        }
      }

      if (!stream) return null;

      const track = stream.getVideoTracks()[0];
      setScreenStream(stream);
      setScreenTrack(track);

      // Update recording region from track
      if (track) {
        recordingRegionRef.current = getRecordingRegionFromTrack(track);
      }

      // Auto-stop when user dismisses the share
      track.addEventListener("ended", () => {
        if (isSwitchingSourceRef.current) {
          console.log("[HybridRecorder] Track ended during source switch — ignored");
          return;
        }
        setScreenStream(null);
        setScreenTrack(null);
      }, { once: true });

      return stream;
    } catch (e) {
      console.warn("[HybridRecorder] Screen capture denied:", e);
      return null;
    }
  }, [resolution, safeFrameRate, captureMode, suppressSystemCursor, supportsCursorSuppression, isNative]);

  const stopScreenCapture = useCallback(() => {
    screenStream?.getTracks().forEach((t) => t.stop());
    setScreenStream(null);
    setScreenTrack(null);
    setRegionBounds(null);
  }, [screenStream]);

  // ── Source switch lifecycle (freeze → pick → swap → fade) ─────────────────
  // beginSourceSwitch: snapshot the current canvas frame, freeze the render
  // loop on that frame, and assert the switching flag. Call BEFORE opening the
  // source picker so the picker dialog never enters the recording.
  const beginSourceSwitch = useCallback(() => {
    console.log("[Source Switch] Started — freezing canvas");
    isSwitchingSourceRef.current = true;
    setIsSwitchingSource(true);
    frozenRef.current = true;
    switchFadeRef.current = null;
    const c = canvasRef.current;
    if (c) {
      let lc = lastFrameCanvasRef.current;
      if (!lc) {
        lc = document.createElement("canvas");
        lc.width = c.width;
        lc.height = c.height;
        lastFrameCanvasRef.current = lc;
      }
      if (lc.width !== c.width || lc.height !== c.height) {
        lc.width = c.width;
        lc.height = c.height;
      }
      lc.getContext("2d")?.drawImage(c, 0, 0);
    }
  }, []);

  // cancelSourceSwitch: the user dismissed the picker without choosing. Resume
  // recording from the previous source — just unfreeze; the old source stream
  // is still alive and immediately renders again.
  const cancelSourceSwitch = useCallback(() => {
    console.log("[Source Switch] Cancelled — resuming previous source");
    frozenRef.current = false;
    switchFadeRef.current = null;
    isSwitchingSourceRef.current = false;
    setIsSwitchingSource(false);
  }, []);

  const replaceScreenSource = useCallback(
    async (source: CaptureSource): Promise<boolean> => {
      const video = canvasVideoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || !mediaRecorderRef.current) {
        console.warn("[HybridRecorder] Cannot replace source — canvas pipeline inactive");
        return false;
      }

      console.log("[Source Switch] Swap started");

      // Assert the switching flag + freeze the canvas. If the caller already
      // invoked beginSourceSwitch() (the normal picker flow) this is a no-op;
      // if replaceScreenSource was called directly it freezes inline so the
      // acquire overlay / new-source loading never flashes black into the
      // recording.
      isSwitchingSourceRef.current = true;
      if (!frozenRef.current) {
        beginSourceSwitch();
      }

      const oldStream = activeSourceStreamRef.current;

      try {
        const [w, h] = resolution === "4K" ? [3840, 2160] : [1920, 1080];
        let newStream: MediaStream | null = null;

        if (isNative) {
          console.log("[Source Switch] Acquiring new Electron source:", source.name);
          newStream = await navigator.mediaDevices.getUserMedia({
            video: {
              // @ts-ignore
              mandatory: {
                chromeMediaSource: "desktop",
                chromeMediaSourceId: source.id,
                maxWidth: w,
                maxHeight: h,
                maxFrameRate: safeFrameRate,
              },
            } as MediaTrackConstraints,
            audio: false,
          });
        } else {
          console.log("[Source Switch] Acquiring new browser display source");
          newStream = await navigator.mediaDevices.getDisplayMedia({
            video: { width: w, height: h, frameRate: safeFrameRate },
            audio: false,
          });
        }

        if (!newStream) {
          console.warn("[Source Switch] No stream returned");
          cancelSourceSwitch();
          return false;
        }

        const newTrack = newStream.getVideoTracks()[0];
        if (!newTrack) {
          newStream.getTracks().forEach((t) => t.stop());
          console.warn("[Source Switch] New stream has no video track");
          cancelSourceSwitch();
          return false;
        }

        const elapsedMs = Date.now() - recordingStartTimeRef.current;
        const elapsedSec = elapsedMs / 1000;
        const oldName = currentSourceName || "Unknown";
        const newName = source.name || "Unknown";

        // ── Swap the active source — point the canvas video at the new stream ──
        // The MediaRecorder is NOT touched. It continues recording the canvas
        // capture stream, which keeps drawing whatever the video shows.
        console.log("[Source Switch] New source attached:", newName, "stream id:", newStream.id);
        console.log("[Source Switch] New track state:", newTrack.readyState);

        video.srcObject = newStream;
        activeSourceStreamRef.current = newStream;
        // Ensure the video element starts playing the new stream immediately
        try {
          await video.play();
          console.log("[Source Switch] Video play() succeeded for new source");
        } catch (playErr) {
          console.warn("[Source Switch] Video play() failed:", playErr);
        }
        console.log("[Current Source Updated]", oldName, "→", newName, "(", source.id, ")");
        console.log("[Canvas Source Updated] video re-pointed to new stream");

        // Wait for the new video to have data before unfreezing so the first
        // frame of the fade has actual pixel content to draw.
        await new Promise<void>((resolve) => {
          const onReady = () => {
            if (video.readyState >= video.HAVE_CURRENT_DATA) {
              video.removeEventListener("loadeddata", onReady);
              resolve();
            }
          };
          video.addEventListener("loadeddata", onReady, { once: true });
          // If already ready (cached / instant switch), resolve immediately
          if (video.readyState >= video.HAVE_CURRENT_DATA) {
            video.removeEventListener("loadeddata", onReady);
            resolve();
            return;
          }
          // Timeout fallback so we never deadlock (prevents permanently frozen canvas)
          setTimeout(() => {
            video.removeEventListener("loadeddata", onReady);
            console.warn("[Source Switch] loadeddata timed out — unfreezing anyway");
            resolve();
          }, 2000);
        });
        console.log("[Source Switch] New source readyState:", video.readyState,
          "videoWidth:", video.videoWidth, "videoHeight:", video.videoHeight);

        // Canvas dimensions stay FIXED for the whole session so the
        // MediaRecorder never sees a mid-recording frame-size change. The
        // render loop letterboxes any source (of any size) into this canvas.
        console.log("[Source Switch] Canvas fixed at:", canvas.width, "x", canvas.height);

        // Unfreeze + start a smooth cross-fade from the held frame to the new
        // source. The "Switching Source..." overlay clears as the fade begins.
        frozenRef.current = false;
        switchFadeRef.current = { startTime: performance.now(), duration: 300 };
        setIsSwitchingSource(false);

        // Update React state
        setCurrentSourceName(newName);
        setScreenTrack(newTrack);
        setScreenStream(newStream);

        // Debug: log the combined (preview) stream state
        const combinedRef = combinedStreamRef.current;
        console.log("[Source Switch] Combined stream:", combinedRef?.id,
          "video tracks:", combinedRef?.getVideoTracks().length,
          "track state:", combinedRef?.getVideoTracks()[0]?.readyState);
        console.log("[Source Switch] Canvas source stream:", newStream.id,
          "canvas video readyState:", video.readyState,
          "track:", newTrack.readyState);
        recordingRegionRef.current = getRecordingRegionFromTrack(newTrack);

        // Source segment tracking
        setSourceSegments((prev) => {
          const next = [
            ...prev,
            {
              sourceName: newName,
              sourceId: source.id,
              startTime: elapsedSec,
              endTime: elapsedSec,
            },
          ];
          if (next.length > 1) {
            next[next.length - 2] = {
              ...next[next.length - 2],
              endTime: elapsedSec,
            };
          }
          return next;
        });

        // Schedule cleanup of the old stream AFTER the new one is rendering
        // to avoid any gap in frames drawn to the canvas. Keep the switching
        // flag asserted THROUGH cleanup so the old track's "ended" event
        // (fired when we stop it) does NOT wipe the new source state.
        console.log("[Source Switch] Old source will be released in 1s");
        if (oldStream) {
          setTimeout(() => {
            oldStream.getTracks().forEach((t) => t.stop());
            console.log("[Source Switch] Old source released");
            isSwitchingSourceRef.current = false;
            console.log("[Source Switch] Recorder alive:", mediaRecorderRef.current?.state);
          }, 1000);
        } else {
          isSwitchingSourceRef.current = false;
        }
        console.log(
          "[Source Switch] Complete:",
          oldName,
          "→",
          newName,
          "at",
          elapsedSec.toFixed(2),
          "s"
        );

        return true;
      } catch (e) {
        console.warn("[Source Switch] Failed:", e);
        cancelSourceSwitch();
        return false;
      }
    },
    [resolution, safeFrameRate, isNative, currentSourceName, beginSourceSwitch, cancelSourceSwitch]
  );

  useEffect(() => {
    audioInputStreamRef.current
      ?.getAudioTracks()
      .forEach((track) => {
        track.enabled = isMicCaptureEnabled;
      });
  }, [isMicCaptureEnabled]);

  /**
   * Capture the full screen then record the region bounds so the pipeline
   * knows which rectangle of the frame to use.
   *
   * In Electron it re-uses the same desktopCapturer path.
   * In browser it calls getDisplayMedia (user picks the screen themselves).
   *
   * The actual pixel-level crop for export is handled by videoExportCompositor;
   * cursor coordinates are remapped from screen-space to region-space.
   */
  const requestRegionCapture = useCallback(
    async (bounds: RegionBounds): Promise<MediaStream | null> => {
      try {
        const [w, h] = [1920, 1080]; // always capture full res then crop

        let stream: MediaStream | null = null;

        if (isNative) {
          // Use the dedicated region channel so the main process can log/handle separately
          const sourceId = (window.electronBridge as any).getScreenSourceIdForRegion
            ? await (window.electronBridge as any).getScreenSourceIdForRegion()
            : await nativeBridge.getScreenSourceId();
          if (!sourceId) return null;
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              // @ts-ignore
              mandatory: {
                chromeMediaSource: "desktop",
                chromeMediaSourceId: sourceId,
                maxWidth: w,
                maxHeight: h,
                maxFrameRate: safeFrameRate,
              },
            } as MediaTrackConstraints,
            audio: false,
          });
        } else {
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: { width: w, height: h, frameRate: safeFrameRate },
            audio: false,
          });
        }

        if (!stream) return null;

        const track = stream.getVideoTracks()[0];
        setScreenStream(stream);
        setScreenTrack(track);
        setRegionBounds(bounds);

        // Cursor region tracks the selected region, not full screen
        recordingRegionRef.current = bounds;

        track.addEventListener(
          "ended",
          () => {
            if (isSwitchingSourceRef.current) {
              console.log("[HybridRecorder] Track ended during source switch — ignored");
              return;
            }
            setScreenStream(null);
            setScreenTrack(null);
            setRegionBounds(null);
          },
          { once: true }
        );

        return stream;
      } catch (e) {
        console.warn("[HybridRecorder] Region capture failed:", e);
        return null;
      }
    },
    [isNative, safeFrameRate]
  );

  // ── Audio meter ───────────────────────────────────────────────────────────

  const startAudioMeter = useCallback((stream: MediaStream) => {
    try {
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      ctx.createMediaStreamSource(stream).connect(analyser);
      audioContextRef.current = ctx;
      analyserRef.current = analyser;
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        setAudioLevel(Math.min(100, Math.round((avg / 128) * 100)));
        audioRafRef.current = requestAnimationFrame(tick);
      };
      audioRafRef.current = requestAnimationFrame(tick);
    } catch {
      // Simulate meter
      const id = setInterval(() => setAudioLevel(Math.floor(Math.random() * 40 + 20)), 300);
      return () => clearInterval(id);
    }
  }, []);

  const stopAudioMeter = useCallback(() => {
    if (audioRafRef.current) cancelAnimationFrame(audioRafRef.current);
    audioContextRef.current?.close().catch(() => {});
    audioContextRef.current = null;
    analyserRef.current = null;
    setAudioLevel(0);
  }, []);

  // ── Browser cursor tracking ───────────────────────────────────────────────

  const startBrowserCursorTracking = useCallback((track: MediaStreamTrack | null) => {
    const region = track
      ? getRecordingRegionFromTrack(track)
      : recordingRegionRef.current;

    recordingRegionRef.current = region;
    const dpr = getDevicePixelRatio();
    const sessionId = `browser-${Date.now()}`;

    const builder = new CursorDatasetBuilder(
      sessionId,
      region,
      dpr,
      "screen",
      "Browser Recording"
    );
    datasetBuilderRef.current = builder;

    // DOM mouse move listener
    const moveHandler = (e: MouseEvent) => {
      lastMousePosRef.current = { x: e.screenX, y: e.screenY };
    };
    const clickHandler = (e: MouseEvent) => {
      if (!datasetBuilderRef.current) return;
      const [px, py] = screenToRecordingRegion(e.screenX, e.screenY, region, dpr);
      const t = (Date.now() - recordingStartTimeRef.current) / 1000;
      builder.addSample({ t, x: px, y: py, click: true });
    };

    document.addEventListener("mousemove", moveHandler, { passive: true, capture: true });
    document.addEventListener("mousedown", clickHandler, { passive: true, capture: true });

    // rAF heartbeat — writes cursor position at throttled rate (10fps)
    // to prevent excessive timeline growth during long recordings.
    const rafTick = () => {
      const pos = lastMousePosRef.current;
      if (pos) {
        const now = Date.now();
        const timeSinceLastSample = now - lastSampleTimeRef.current;
        if (timeSinceLastSample >= CURSOR_SAMPLE_INTERVAL_MS) {
          const [px, py] = screenToRecordingRegion(pos.x, pos.y, region, dpr);
          const t = (now - recordingStartTimeRef.current) / 1000;
          builder.addSample({ t, x: px, y: py });
          lastSampleTimeRef.current = now;
          setLiveSampleCount(builder.sampleCount);
        }
      }
      mouseRafRef.current = requestAnimationFrame(rafTick);
    };
    mouseRafRef.current = requestAnimationFrame(rafTick);

    return () => {
      document.removeEventListener("mousemove", moveHandler, { capture: true });
      document.removeEventListener("mousedown", clickHandler, { capture: true });
      if (mouseRafRef.current) cancelAnimationFrame(mouseRafRef.current);
    };
  }, []);

  const clearProcessingTimeout = useCallback(() => {
    if (!processingTimeoutRef.current) return;
    clearTimeout(processingTimeoutRef.current);
    processingTimeoutRef.current = null;
  }, []);

  // ── Canvas pipeline: ONE canvas + ONE video element + ONE MediaRecorder ───
  // The MediaRecorder records canvas.captureStream(), NOT the raw screen stream.
  // Source switches swap the video element's srcObject without ever touching
  // the recorder, so the recording never breaks.

  const stopCanvasPipeline = useCallback(() => {
    if (recoveryTimerRef.current) {
      clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
    if (canvasRafRef.current) {
      cancelAnimationFrame(canvasRafRef.current);
      canvasRafRef.current = null;
    }
    if (canvasVideoRef.current) {
      canvasVideoRef.current.pause();
      canvasVideoRef.current.srcObject = null;
      canvasVideoRef.current = null;
    }
    canvasCaptureStreamRef.current?.getTracks().forEach((t) => t.stop());
    canvasCaptureStreamRef.current = null;
    canvasCtxRef.current = null;
    canvasRef.current = null;
    activeSourceStreamRef.current = null;
    isSwitchingSourceRef.current = false;
    frozenRef.current = false;
    switchFadeRef.current = null;
    lastFrameCanvasRef.current = null;
    setRecordingStream(null);
    setIsSwitchingSource(false);
    console.log("[HybridRecorder] Canvas pipeline stopped");
  }, []);

  const setupCanvasPipeline = useCallback(
    (source: MediaStream): MediaStreamTrack | null => {
      // Tear down any pipeline left over from a previous session so we never
      // leak a rAF loop or orphan a capture stream. This is only called at
      // recording start, when no recorder is active, so it is safe.
      if (canvasRafRef.current || canvasRef.current) {
        stopCanvasPipeline();
      }
      const videoTrack = source.getVideoTracks()[0];
      if (!videoTrack) return null;

      const settings = videoTrack.getSettings();
      const width = settings.width || 1920;
      const height = settings.height || 1080;

      // Offscreen canvas — the recording source
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvasRef.current = canvas;

      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      canvasCtxRef.current = ctx;

      // Hidden video element pulls frames from the active source stream
      const video = document.createElement("video");
      video.srcObject = source;
      video.muted = true;
      video.playsInline = true;
      canvasVideoRef.current = video;
      activeSourceStreamRef.current = source;
      console.log("[Current Source Updated] initial:", source.id);

      video.play().catch((err) => {
        console.warn("[HybridRecorder] Canvas video playback failed:", err);
      });

      // Render loop — draws the ACTIVE source (canvasVideoRef.current) onto the
      // canvas every frame. The canvas dimensions are FIXED for the whole
      // session so the MediaRecorder never sees a frame-size change; each
      // source is letterboxed (fit-contain) into the fixed canvas.
      //
      // Source-switch rendering rules:
      //  • frozen — hold the last captured frame (picker dialog never enters
      //    the recording; no black flash while the new source loads).
      //  • switchFade — cross-fade from the held frame to the new source.
      //  • otherwise — draw the live source and update the held frame so the
      //    next freeze captures the current content.
      const drawLetterboxed = (cx2: CanvasRenderingContext2D, v2: HTMLVideoElement, c2: HTMLCanvasElement) => {
        const vw = v2.videoWidth || c2.width;
        const vh = v2.videoHeight || c2.height;
        const scale = Math.min(c2.width / vw, c2.height / vh);
        const dw = Math.round(vw * scale);
        const dh = Math.round(vh * scale);
        const dx = Math.round((c2.width - dw) / 2);
        const dy = Math.round((c2.height - dh) / 2);
        cx2.drawImage(v2, dx, dy, dw, dh);
      };
      const renderLoop = () => {
        const v = canvasVideoRef.current;
        const c = canvasRef.current;
        const cx = canvasCtxRef.current;

        renderFrameCountRef.current++;
        lastRenderTimeRef.current = performance.now();
        // Heartbeat log every 300 frames to confirm the loop is alive
        if (renderFrameCountRef.current % 300 === 0) {
          const v = canvasVideoRef.current;
          const ms = v?.srcObject instanceof MediaStream ? v.srcObject : null;
          const track = ms?.getVideoTracks()[0];
          console.log("[RenderLoop] Frame", renderFrameCountRef.current,
            "readyState:", v?.readyState,
            "track:", track?.readyState,
            "stream:", ms?.id,
            "frozen:", frozenRef.current,
            "fade:", !!switchFadeRef.current);
        }

        if (v && c && cx) {
          // Detect whether the video's source track has ended so we never
          // try to drawImage from a video whose underlying stream is gone.
          const srcObj = v.srcObject instanceof MediaStream ? v.srcObject : null;
          const srcTrack = srcObj?.getVideoTracks()[0];
          const ended = srcTrack && srcTrack.readyState === "ended";
          const lost = srcObj && !srcTrack;

          if (ended || lost) {
            // Source stream vanished — hold the last known frame
            const lc = lastFrameCanvasRef.current;
            if (lc) cx.drawImage(lc, 0, 0);
            if (renderFrameCountRef.current % 60 === 0) {
              console.warn("[RenderLoop] Source track ended — holding last frame",
                "track:", srcTrack?.readyState, "stream:", srcObj?.id);
            }
          } else if (frozenRef.current) {
            // Hold the last frame — do NOT read the live source while the
            // picker is open / new source is loading.
            const lc = lastFrameCanvasRef.current;
            if (lc) cx.drawImage(lc, 0, 0);
          } else if (v.readyState >= v.HAVE_CURRENT_DATA) {
            const fade = switchFadeRef.current;
            if (fade) {
              const alpha = Math.min(1, (performance.now() - fade.startTime) / fade.duration);
              const lc = lastFrameCanvasRef.current;
              if (lc && alpha < 1) {
                cx.drawImage(lc, 0, 0);
                cx.globalAlpha = alpha;
                drawLetterboxed(cx, v, c);
                cx.globalAlpha = 1;
              } else {
                drawLetterboxed(cx, v, c);
                switchFadeRef.current = null;
                console.log("[Source Switch] Fade complete");
              }
            } else {
              drawLetterboxed(cx, v, c);
            }
            // Keep the held frame fresh during normal playback so the next
            // freeze captures the current source.
            if (!switchFadeRef.current) {
              let lc = lastFrameCanvasRef.current;
              if (!lc) {
                lc = document.createElement("canvas");
                lc.width = c.width;
                lc.height = c.height;
                lastFrameCanvasRef.current = lc;
              }
              if (lc.width === c.width && lc.height === c.height) {
                lc.getContext("2d")?.drawImage(c, 0, 0);
              }
            }
          } else {
            // Source video not ready yet (early frames) — hold last frame.
            const lc = lastFrameCanvasRef.current;
            if (lc) cx.drawImage(lc, 0, 0);
          }

        }
        canvasRafRef.current = requestAnimationFrame(renderLoop);
      };
      canvasRafRef.current = requestAnimationFrame(renderLoop);

      // Recovery check — periodically verify the render loop is producing
      // frames. If none for > 2000ms, re-attach the source stream and ensure
      // the hidden video is playing.
      const scheduleRecoveryCheck = () => {
        if (recoveryTimerRef.current) clearTimeout(recoveryTimerRef.current);
        recoveryTimerRef.current = setTimeout(() => {
          const elapsed = performance.now() - lastRenderTimeRef.current;
          const v = canvasVideoRef.current;
          if (elapsed > 2000 && v) {
            console.warn("[Recovery] No frames for", elapsed.toFixed(0), "ms — attempting recovery");
            const active = activeSourceStreamRef.current;
            if (active && v.srcObject !== active) {
              console.log("[Recovery] Re-attaching source stream");
              v.srcObject = active;
              v.play().catch((e) => console.warn("[Recovery] play() failed:", e));
            } else if (v.paused) {
              console.log("[Recovery] Video was paused — resuming");
              v.play().catch((e) => console.warn("[Recovery] play() failed:", e));
            }
            scheduleRecoveryCheck();
          } else {
            scheduleRecoveryCheck();
          }
        }, 1000);
      };
      scheduleRecoveryCheck();

      // Canvas capture stream — the MediaRecorder will consume this via a
      // combinedStream created by the caller. We deliberately do NOT call
      // setRecordingStream(captureStream) here: the combinedStream constructor
      // (new MediaStream([canvasVideoTrack])) moves the track OUT of this
      // stream, leaving it trackless. Instead the caller sets recordingStream
      // to combinedStream so the preview always sees an active video track.
      const captureStream = canvas.captureStream(safeFrameRate);
      canvasCaptureStreamRef.current = captureStream;

      const canvasVideoTrack = captureStream.getVideoTracks()[0];
      console.log("[HybridRecorder] Canvas pipeline set up:", {
        width,
        height,
        frameRate: safeFrameRate,
      });
      console.log("[Canvas Source Updated] capture stream ready:", width, "x", height);
      return canvasVideoTrack;
    },
    [safeFrameRate, stopCanvasPipeline]
  );

  // ── Finalize recording artifacts ──────────────────────────────────────────

  const withTimeout = async <T,>(
    promise: Promise<T>,
    label: string,
    timeoutMs = 8000
  ): Promise<T> => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        reject(new Error(`${label} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });

    try {
      return await Promise.race([promise, timeout]);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  };

  const finalizeBackgroundArtifacts = useCallback(
    async (
      sessionToken: number,
      durationSecs: number,
      nativeArtifacts?: RecordingArtifacts | null
    ) => {
      const perfBg = performance.now();
      try {
        if (isNative && nativeArtifacts) {
          console.log("[HybridRecorder] Finalize background: native telemetry hydration started");
          const raw = await withTimeout(
            nativeBridge.loadDataset(nativeArtifacts.cursorDatasetPath),
            "native dataset load",
            8000
          );
          if (finalizeGenerationRef.current !== sessionToken) return;

          const builder = datasetBuilderRef.current;
          const resolvedRaw =
            raw && raw.samples.length > 0
              ? raw
              : builder && builder.sampleCount > 0
                ? builder.build(durationSecs)
                : null;

          if (!resolvedRaw) {
            console.warn("[HybridRecorder] Finalize background: no cursor telemetry available");
            return;
          }

          console.log(
            "[HybridRecorder] Finalize background: native dataset ready",
            resolvedRaw.samples.length,
            "samples"
          );
          const processed = preprocessCursorDataset(resolvedRaw, preprocessorOpts);
          if (finalizeGenerationRef.current !== sessionToken) return;
          const accessor = new CursorDatasetAccessor(processed);
          setCursorDataset(accessor);
          setPreprocessedDataset(processed);
          setLegacyCursorEvents(accessor.toLegacyEvents());
          if (capabilities.supportsSmartZoom) {
            setZoomKeyframesState(generateZoomKeyframes(processed, zoomKeyframeOpts));
          }
          console.log(`[Profiling] Background artifacts: ${(performance.now() - perfBg).toFixed(0)} ms`);
          return;
        }

        const builder = datasetBuilderRef.current;
        if (!builder || builder.sampleCount <= 0) return;

        console.log(
          "[HybridRecorder] Finalize background: browser telemetry ready",
          builder.sampleCount,
          "samples"
        );
        const raw = builder.build(durationSecs);
        if (finalizeGenerationRef.current !== sessionToken) return;
        const processed = preprocessCursorDataset(raw, preprocessorOpts);
        if (finalizeGenerationRef.current !== sessionToken) return;
        const accessor = new CursorDatasetAccessor(processed);
        setCursorDataset(accessor);
        setPreprocessedDataset(processed);
        setLegacyCursorEvents(accessor.toLegacyEvents());
        if (capabilities.supportsSmartZoom) {
          setZoomKeyframesState(generateZoomKeyframes(processed, zoomKeyframeOpts));
        }
        console.log(`[Profiling] Background artifacts (browser): ${(performance.now() - perfBg).toFixed(0)} ms`);
      } catch (error) {
        console.error("[HybridRecorder] Finalize background failed:", error);
      }
    },
    [capabilities.supportsSmartZoom, isNative, preprocessorOpts, zoomKeyframeOpts]
  );

  const finalizeRecording = useCallback(
    (
      screenChunks: Blob[],
      cameraChunks: Blob[],
      durationSecs: number,
      nativeArtifacts?: RecordingArtifacts | null
    ) => {
      const perfFinalize = performance.now();
      console.log(
        "[Profiling] Finalize recording:", durationSecs.toFixed(2), "s",
        "| screen chunks:", screenChunks.length,
        "| camera chunks:", cameraChunks.length,
        "| native:", !!nativeArtifacts
      );
      const videoBlob = new File(screenChunks, "screen.webm", { type: "video/webm" });
      const videoUrl = URL.createObjectURL(videoBlob);
      setRecordedBlob(videoBlob);
      setRecordedVideoUrl(videoUrl);
      // The recorded blob IS the export source — it baked in every active
      // source transition via the canvas pipeline, so export just replays it.
      console.log("[Export Source Updated] recorded blob finalized:", videoBlob.size, "bytes — contains all switched sources via canvas capture stream");
      setFileSizeBytes(nativeArtifacts?.fileSizeBytes ?? videoBlob.size);
      if (nativeArtifacts) {
        console.log("[HybridRecorder] Playback session loaded - video:", nativeArtifacts.videoPath);
        setVideoPath(nativeArtifacts.videoPath);
        setCursorDatasetPath(nativeArtifacts.cursorDatasetPath);
      }

      if (cameraChunks.length > 0) {
        const camBlob = new File(cameraChunks, "camera.webm", { type: "video/webm" });
        const camUrl = URL.createObjectURL(camBlob);
        setCameraBlob(camBlob);
        setCameraVideoUrl(camUrl);
      } else {
        setCameraBlob(null);
        setCameraVideoUrl(null);
      }

      clearProcessingTimeout();
      setRecordingState("preview");

      setSourceSegments((prev) => {
        if (prev.length === 0) return prev;
        const next = [...prev];
        next[next.length - 1] = {
          ...next[next.length - 1],
          endTime: durationSecs,
        };
        return next;
      });

      setCurrentSourceName("");

      const sessionToken = finalizeGenerationRef.current;
      console.log(`[Profiling] Finalize recording complete: ${(performance.now() - perfFinalize).toFixed(0)} ms`);
      window.setTimeout(() => {
        void finalizeBackgroundArtifacts(sessionToken, durationSecs, nativeArtifacts);
      }, 0);
    },
    [clearProcessingTimeout, finalizeBackgroundArtifacts]
  );

  const maybeFinalizeRecording = useCallback(() => {
    if (finalizeDoneRef.current) return;
    if (!screenRecorderDoneRef.current || !cameraRecorderDoneRef.current) return;
    finalizeDoneRef.current = true;
    finalizeRecording(
      screenChunksRef.current,
      cameraChunksRef.current,
      stopDurationSecsRef.current,
      nativeArtifactsRef.current
    );
  }, [finalizeRecording]);

  const startCameraRecording = useCallback(
    (stream: MediaStream) => {
      const cameraMimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
        ? "video/webm;codecs=vp9"
        : "video/webm";
      const cameraRecorder = new MediaRecorder(stream, {
        mimeType: cameraMimeType,
        videoBitsPerSecond: 2_500_000,
      });
      cameraRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) cameraChunksRef.current.push(e.data);
      };
      cameraRecorder.onstop = () => {
        cameraRecorderDoneRef.current = true;
        maybeFinalizeRecording();
      };
      cameraRecorder.start(100);
      cameraRecorderRef.current = cameraRecorder;
      cameraRecorderDoneRef.current = false;
    },
    [maybeFinalizeRecording]
  );

  const stopCameraRecording = useCallback(() => {
    if (cameraRecorderRef.current && cameraRecorderRef.current.state !== "inactive") {
      cameraRecorderRef.current.stop();
    } else {
      cameraRecorderDoneRef.current = true;
    }
    cameraRecorderRef.current = null;
  }, []);

  // ── Countdown → Recording ─────────────────────────────────────────────────

  const startCountdown = useCallback(() => {
    console.log("[HybridRecorder] Button click received — starting countdown");
    setCountdown(3);
    setRecordingState("countdown");
  }, []);

  useEffect(() => {
    if (recordingState !== "countdown") return;

    let count = 3;
    setCountdown(count);

    const tick = () => {
      count -= 1;
      setCountdown(count);
      if (count <= 0) {
        // Start actual recording
        _startActualRecording();
      } else {
        countdownRef.current = setTimeout(tick, 1000);
      }
    };
    countdownRef.current = setTimeout(tick, 1000);

    return () => {
      if (countdownRef.current) clearTimeout(countdownRef.current);
    };
  }, [recordingState]);

  // ── Actual recording start ────────────────────────────────────────────────

  const _startActualRecording = useCallback(async () => {
    finalizeGenerationRef.current += 1;
    clearProcessingTimeout();
    recordingStartTimeRef.current = Date.now();
    screenChunksRef.current = [];
    cameraChunksRef.current = [];
    screenRecorderDoneRef.current = false;
    cameraRecorderDoneRef.current = !externalWebcamStream;
    finalizeDoneRef.current = false;
    nativeArtifactsRef.current = null;
    stopDurationSecsRef.current = 0;
    lastSampleTimeRef.current = 0; // reset throttle clock
    setElapsedSeconds(0);
    setLiveSampleCount(0);
    const initialSourceName = screenTrack?.label || "Screen";
    setSourceSegments([
      {
        sourceName: initialSourceName,
        sourceId: screenTrack?.id || "",
        startTime: 0,
        endTime: 0,
      },
    ]);
    setCurrentSourceName(initialSourceName);

    if (isNative) {
      // ── Electron (native) path ─────────────────────────────────────────────
      console.log("[HybridRecorder] IPC start called — native Electron path");
      try {
        const session = await nativeBridge.startRecording({
          sourceId: "primary",
          width: resolution === "4K" ? 3840 : 1920,
          height: resolution === "4K" ? 2160 : 1080,
          frameRate: safeFrameRate,
          captureAudio: true,
          micDeviceId,
          captureTelemetry: true,
        });
        console.log("[HybridRecorder] Native session started:", session.sessionId);
        if (nativeTelemetryHandlerRef.current) {
          nativeBridge.offTelemetryBatch(nativeTelemetryHandlerRef.current);
          nativeTelemetryHandlerRef.current = null;
        }

        const nativeTrack =
          screenTrack ??
          screenStream?.getVideoTracks()[0] ??
          null;
        const nativeRegion = nativeTrack
          ? getRecordingRegionFromTrack(nativeTrack)
          : recordingRegionRef.current;
        datasetBuilderRef.current = new CursorDatasetBuilder(
          session.sessionId,
          nativeRegion,
          getDevicePixelRatio(),
          regionBounds ? "region" : "screen",
          regionBounds ? "Selected Region" : "Native Recording"
        );

        // Subscribe to live telemetry from the main process
        const batchHandler = (batch: NativeCursorSample[]) => {
          datasetBuilderRef.current?.addBatch(batch);
          setLiveSampleCount((n) => n + batch.length);
        };
        nativeTelemetryHandlerRef.current = batchHandler;
        nativeBridge.onTelemetryBatch(batchHandler);
        console.log("[HybridRecorder] Cursor tracker started (Electron)");

        // In native mode we still use the browser MediaRecorder on the
        // already-acquired screen stream for the video blob.
        // The cursor dataset comes from the main process (120Hz polling).
        const currentStream = screenStream;
        if (!currentStream) {
          console.warn(
            "[HybridRecorder] Native path: no screen stream. " +
            "Call requestScreenCapture() before starting recording."
          );
          // Still proceed — cursor telemetry will work, video won't be recorded
        } else {
          // ── Canvas pipeline: ONE canvas feeds ONE MediaRecorder for the whole
          // session. The recorder records canvas.captureStream(), NEVER the raw
          // screen stream. Source switches re-point the hidden video element
          // feeding the canvas; the recorder is never touched, stopped, or
          // recreated — exactly one continuous recording file.
          const canvasVideoTrack = setupCanvasPipeline(currentStream);
          if (!canvasVideoTrack) {
            console.warn("[HybridRecorder] Canvas pipeline unavailable; video will not be recorded");
          }

          // Microphone audio — captured separately from video and kept alive
          // across source switches so audio never interrupts.
          let audioTracks: MediaStreamTrack[] = [];
          try {
            if (!shouldRequestMicTrack) {
              throw new Error("Microphone disabled");
            }
            const audioStream = await navigator.mediaDevices.getUserMedia({
              audio: micDeviceId
                ? {
                    deviceId: micDeviceId,
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: false,
                    sampleRate: 48000,
                    channelCount: 1,
                  }
                : {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: false,
                    sampleRate: 48000,
                    channelCount: 1,
                  },
              video: false,
            });
            console.log(
              "[HybridRecorder] Mic audio tracks:",
              audioStream.getAudioTracks().length
            );
            audioInputStreamRef.current = audioStream;
            audioStream.getAudioTracks().forEach((track) => {
              track.enabled = isMicCaptureEnabled;
            });
            audioTracks = audioStream.getAudioTracks();
            startAudioMeter(audioStream);
          } catch (audioErr) {
            console.warn("[HybridRecorder] Audio capture failed:", audioErr);
          }

          // Recorder stream = canvas video track + audio tracks. This stream
          // is stable for the entire session — only the hidden video element
          // feeding the canvas changes during a source switch.
          const recorderTracks: MediaStreamTrack[] = [];
          if (canvasVideoTrack) recorderTracks.push(canvasVideoTrack);
          recorderTracks.push(...audioTracks);
          const combinedStream = new MediaStream(recorderTracks);
          setRecordingStream(combinedStream);

          console.log(
            "[HybridRecorder] Recorder stream — video tracks:", combinedStream.getVideoTracks().length,
            "| audio tracks:", combinedStream.getAudioTracks().length
          );

          const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
            ? "video/webm;codecs=vp9,opus"
            : MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
            ? "video/webm;codecs=vp9"
            : "video/webm";

          const mr = new MediaRecorder(combinedStream, {
            mimeType,
            videoBitsPerSecond: resolution === "4K" ? 12_000_000 : 6_000_000,
            audioBitsPerSecond: 128_000,
          });
          mr.ondataavailable = (e) => {
            if (e.data.size > 0) {
              screenChunksRef.current.push(e.data);
              setFileSizeBytes((s) => s + e.data.size);
            }
          };
          mr.onstop = () => {
            stopDurationSecsRef.current = (Date.now() - recordingStartTimeRef.current) / 1000;
            screenRecorderDoneRef.current = true;
            stopAudioMeter();
            maybeFinalizeRecording();
            if (nativeTelemetryHandlerRef.current) {
              nativeBridge.offTelemetryBatch(nativeTelemetryHandlerRef.current);
              nativeTelemetryHandlerRef.current = null;
            }

            void (async () => {
              try {
                const perfSave = performance.now();
                console.log("[Profiling] Native save artifacts started");
                const artifacts = await withTimeout(
                  nativeBridge.stopRecording(),
                  "native stopRecording",
                  8000
                );
                nativeArtifactsRef.current = artifacts ?? null;
                if (!artifacts) return;

                const videoBlob = new Blob(screenChunksRef.current, { type: "video/webm" });
                const arrayBuf = await videoBlob.arrayBuffer();
                const saved = await withTimeout(
                  window.electronBridge!.saveBlob(artifacts.sessionId, arrayBuf),
                  "native saveBlob",
                  8000
                );

                await withTimeout(
                  window.electronBridge!.saveNamedBlob(artifacts.sessionId, "screen.webm", arrayBuf),
                  "native saveNamedBlob(screen)",
                  8000
                );
                if (cameraChunksRef.current.length > 0) {
                  const cameraBlob = new Blob(cameraChunksRef.current, { type: "video/webm" });
                  await withTimeout(
                    window.electronBridge!.saveNamedBlob(
                      artifacts.sessionId,
                      "camera.webm",
                      await cameraBlob.arrayBuffer()
                    ),
                    "native saveNamedBlob(camera)",
                    8000
                  );
                }
                console.log(`[Profiling] Native save artifacts: ${(performance.now() - perfSave).toFixed(0)} ms`);
                window.setTimeout(() => {
                  void finalizeBackgroundArtifacts(
                    finalizeGenerationRef.current,
                    stopDurationSecsRef.current,
                    artifacts
                  );
                }, 0);
              } catch (error) {
                nativeArtifactsRef.current = null;
                console.error("[HybridRecorder] Native recording stop/finalize failed:", error);
              }
            })();
          };
          mr.start(100);
          mediaRecorderRef.current = mr;
          combinedStreamRef.current = combinedStream;

          if (externalWebcamStream) {
            startCameraRecording(externalWebcamStream);
          } else {
            cameraRecorderDoneRef.current = true;
          }
        }
      } catch (e) {
        console.error("[HybridRecorder] Native start failed:", e);
        return;
      }
    } else {
      // ── Browser fallback path ──────────────────────────────────────────────
      console.log("[HybridRecorder] Browser fallback path");
      const currentStream = screenStream;
      if (!currentStream) {
        console.warn("[HybridRecorder] No screen stream — requesting capture");
        return;
      }

      // ── Canvas pipeline: ONE canvas feeds ONE MediaRecorder for the whole
      // session. The recorder records canvas.captureStream(), NEVER the raw
      // screen stream. Source switches re-point the hidden video element
      // feeding the canvas; the recorder is never touched, stopped, or
      // recreated — exactly one continuous recording file.
      const canvasVideoTrack = setupCanvasPipeline(currentStream);
      if (!canvasVideoTrack) {
        console.warn("[HybridRecorder] Canvas pipeline unavailable; video will not be recorded");
      }

      // Collect audio tracks separately so source switches never affect audio.
      const audioTracks: MediaStreamTrack[] = [];

      // Attempt 1: system audio from the display media (tab audio, Windows loopback)
      let gotSystemAudio = false;
      try {
        const displayWithAudio = await navigator.mediaDevices.getDisplayMedia({
          video: false,
          audio: true,
        } as MediaStreamConstraints);
        const sysTracks = displayWithAudio.getAudioTracks();
        if (sysTracks.length > 0) {
          audioTracks.push(...sysTracks);
          gotSystemAudio = true;
          startAudioMeter(displayWithAudio);
          console.log(
            "[HybridRecorder] System audio tracks captured:", sysTracks.length
          );
        }
      } catch (sysAudioErr) {
        console.warn(
          "[HybridRecorder] System audio unavailable, trying microphone:",
          sysAudioErr
        );
      }

      // Attempt 2: microphone fallback
      if (!gotSystemAudio && shouldRequestMicTrack) {
        try {
          const micConstraints: MediaStreamConstraints = {
            audio: micDeviceId
              ? {
                  deviceId: micDeviceId,
                  echoCancellation: true,
                  noiseSuppression: true,
                  autoGainControl: false,
                  sampleRate: 48000,
                  channelCount: 1,
                }
              : {
                  echoCancellation: true,
                  noiseSuppression: true,
                  autoGainControl: false,
                  sampleRate: 48000,
                  channelCount: 1,
                },
            video: false,
          };
          const micStream = await navigator.mediaDevices.getUserMedia(micConstraints);
          const micTracks = micStream.getAudioTracks();
          if (micTracks.length > 0) {
            audioInputStreamRef.current = micStream;
            micTracks.forEach((track) => {
              track.enabled = isMicCaptureEnabled;
            });
            audioTracks.push(...micTracks);
            startAudioMeter(micStream);
            console.log("[HybridRecorder] Mic audio tracks:", micTracks.length);
          } else {
            console.warn("[HybridRecorder] Mic stream had 0 audio tracks");
          }
        } catch (micErr) {
          console.warn("[HybridRecorder] Mic capture also failed:", micErr);
        }
      }

      // Recorder stream = canvas video track + audio tracks. Stable for the
      // whole session — only the hidden video element feeding the canvas
      // changes during a source switch.
      const recorderTracks: MediaStreamTrack[] = [];
      if (canvasVideoTrack) recorderTracks.push(canvasVideoTrack);
      recorderTracks.push(...audioTracks);
      const combinedStream = new MediaStream(recorderTracks);
      setRecordingStream(combinedStream);

      console.log(
        "[HybridRecorder] Recorder stream — video tracks:", combinedStream.getVideoTracks().length,
        "| audio tracks:", combinedStream.getAudioTracks().length
      );

      // Start cursor tracking
      startBrowserCursorTracking(screenTrack);
      console.log("[HybridRecorder] Cursor tracker started (browser DOM)");




      // Record screen and camera independently (separate tracks).
      const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
        ? "video/webm;codecs=vp9,opus"
        : MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
        ? "video/webm;codecs=vp9"
        : "video/webm";

      const mr = new MediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond: resolution === "4K" ? 12_000_000 : 6_000_000,
        audioBitsPerSecond: 128_000,
      });

      mr.ondataavailable = (e) => {
        if (e.data.size > 0) {
          screenChunksRef.current.push(e.data);
          setFileSizeBytes((s) => s + e.data.size);
        }
      };

      mr.onstop = () => {
        stopDurationSecsRef.current = (Date.now() - recordingStartTimeRef.current) / 1000;
        screenRecorderDoneRef.current = true;
        stopAudioMeter();
        console.log("[HybridRecorder] MediaRecorder stopped — finalizing");
        maybeFinalizeRecording();
      };

      mr.start(100); // timeslice 100ms
      mediaRecorderRef.current = mr;
      combinedStreamRef.current = combinedStream;

      if (externalWebcamStream) {
        startCameraRecording(externalWebcamStream);
      } else {
        cameraRecorderDoneRef.current = true;
      }
    }

    setRecordingState("recording");

    // Elapsed timer
    timerRef.current = setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
  }, [clearProcessingTimeout, finalizeBackgroundArtifacts, isNative, resolution, safeFrameRate, micDeviceId, shouldRequestMicTrack, isMicCaptureEnabled, screenStream, screenTrack, regionBounds, startAudioMeter, startBrowserCursorTracking, externalWebcamStream, maybeFinalizeRecording, setupCanvasPipeline]);

  useEffect(() => {
    if (recordingState !== "recording" && recordingState !== "paused") return;

    if (externalWebcamStream) {
      if (!cameraRecorderRef.current && recordingState === "recording") {
        startCameraRecording(externalWebcamStream);
      }
      return;
    }

    if (cameraRecorderRef.current) {
      stopCameraRecording();
    } else {
      cameraRecorderDoneRef.current = true;
    }
  }, [externalWebcamStream, recordingState, startCameraRecording, stopCameraRecording]);

  // ── Stop recording ────────────────────────────────────────────────────────

  const stopRecording = useCallback(async () => {
    const perfStop = performance.now();
    console.log("[Profiling] Recording stopped:", (perfStop - recordingStartTimeRef.current).toFixed(0), "ms total duration");
    setRecordingState("processing");
    clearProcessingTimeout();
    processingTimeoutRef.current = setTimeout(() => {
      console.warn("[HybridRecorder] Processing timeout; forcing preview state");
      if (!finalizeDoneRef.current) {
        finalizeDoneRef.current = true;
        screenRecorderDoneRef.current = true;
        cameraRecorderDoneRef.current = true;
        stopAudioMeter();
        finalizeRecording(
          screenChunksRef.current,
          cameraChunksRef.current,
          stopDurationSecsRef.current || (Date.now() - recordingStartTimeRef.current) / 1000,
          nativeArtifactsRef.current
        );
        return;
      }
      setRecordingState("preview");
    }, PROCESSING_TIMEOUT_MS);
    if (timerRef.current) clearInterval(timerRef.current);
    if (mouseRafRef.current) cancelAnimationFrame(mouseRafRef.current);

    // In both native and browser paths the MediaRecorder onstop handler is
    // responsible for calling finalizeRecording (and in native mode also
    // calling nativeBridge.stopRecording to flush cursor.json to disk).
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
      if (cameraRecorderRef.current && cameraRecorderRef.current.state !== "inactive") {
        cameraRecorderRef.current.stop();
      } else {
        cameraRecorderDoneRef.current = true;
      }
    } else if (cameraRecorderRef.current && cameraRecorderRef.current.state !== "inactive") {
      screenRecorderDoneRef.current = true;
      cameraRecorderRef.current.stop();
    } else if (isNative) {
      // Fallback: no MediaRecorder running — call native stop directly
      if (nativeTelemetryHandlerRef.current) {
        nativeBridge.offTelemetryBatch(nativeTelemetryHandlerRef.current);
        nativeTelemetryHandlerRef.current = null;
      }
      screenRecorderDoneRef.current = true;
      cameraRecorderDoneRef.current = true;
      stopAudioMeter();
      maybeFinalizeRecording();
      void (async () => {
        try {
          const artifacts = await withTimeout(
            nativeBridge.stopRecording(),
            "native stopRecording",
            8000
          );
          nativeArtifactsRef.current = artifacts ?? null;
          console.log(
            "[HybridRecorder] Cursor samples saved:",
            artifacts?.cursorDatasetPath
          );
        } catch (error) {
          nativeArtifactsRef.current = null;
          console.error("[HybridRecorder] Native stop fallback failed:", error);
        }
      })();
    } else {
      screenRecorderDoneRef.current = true;
      cameraRecorderDoneRef.current = true;
      maybeFinalizeRecording();
    }
  }, [
    PROCESSING_TIMEOUT_MS,
    clearProcessingTimeout,
    finalizeRecording,
    isNative,
    maybeFinalizeRecording,
    stopAudioMeter,
  ]);

  // ── Pause / Resume ────────────────────────────────────────────────────────

  const pauseRecording = useCallback(async () => {
    if (isNative) {
      await nativeBridge.pauseRecording();
    }
    // Pause MediaRecorder in both paths
    if (mediaRecorderRef.current?.state === "recording") {
      mediaRecorderRef.current.pause();
    }
    if (cameraRecorderRef.current?.state === "recording") {
      cameraRecorderRef.current.pause();
    }
    if (timerRef.current) clearInterval(timerRef.current);
    setRecordingState("paused");
  }, [isNative]);

  const resumeRecording = useCallback(async () => {
    if (isNative) {
      await nativeBridge.resumeRecording();
    }
    // Resume MediaRecorder in both paths
    if (mediaRecorderRef.current?.state === "paused") {
      mediaRecorderRef.current.resume();
    }
    if (cameraRecorderRef.current?.state === "paused") {
      cameraRecorderRef.current.resume();
    }
    timerRef.current = setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    setRecordingState("recording");
  }, [isNative]);

  // ── Navigate to editor ────────────────────────────────────────────────────

  const startEditing = useCallback(() => {
    setRecordingState("editing");
  }, []);

  const setRecordingPhase = useCallback((phase: RecordingPhase) => {
    setRecordingState(phase);
  }, []);

  // ── Reset ─────────────────────────────────────────────────────────────────

  const resetToIdle = useCallback(() => {
    clearProcessingTimeout();
    if (timerRef.current) clearInterval(timerRef.current);
    if (mouseRafRef.current) cancelAnimationFrame(mouseRafRef.current);
    if (recordedVideoUrl) URL.revokeObjectURL(recordedVideoUrl);
    if (cameraVideoUrl) URL.revokeObjectURL(cameraVideoUrl);
    setRecordingState("idle");
    setElapsedSeconds(0);
    setFileSizeBytes(0);
    setRecordedVideoUrl(null);
    setRecordedBlob(null);
    setCameraVideoUrl(null);
    setCameraBlob(null);
    setCursorDataset(null);
    setLegacyCursorEvents([]);
    setPreprocessedDataset(null);
    setZoomKeyframesState([]);
    setVideoPath(null);
    setCursorDatasetPath(null);
    setLiveSampleCount(0);
    setRegionBounds(null);
    setSourceSegments([]);
    setCurrentSourceName("");
    audioInputStreamRef.current?.getTracks().forEach((track) => track.stop());
    audioInputStreamRef.current = null;
    combinedStreamRef.current = null;
    mediaRecorderRef.current = null;
    // Tear down the canvas pipeline (render loop + hidden video + capture
    // stream). The MediaRecorder is already stopped when we reset.
    stopCanvasPipeline();
    if (nativeTelemetryHandlerRef.current) {
      nativeBridge.offTelemetryBatch(nativeTelemetryHandlerRef.current);
      nativeTelemetryHandlerRef.current = null;
    }
    screenChunksRef.current = [];
    cameraChunksRef.current = [];
    datasetBuilderRef.current = null;
  }, [clearProcessingTimeout, recordedVideoUrl, cameraVideoUrl, stopCanvasPipeline]);

  // ── Regenerate keyframes ──────────────────────────────────────────────────

  const regenerateKeyframes = useCallback(
    (newOpts?: ZoomKeyframeGeneratorOptions) => {
      // Zoom keyframes require real Windows native telemetry.
      // DOM cursor events from browser fallback are NOT DPI-accurate and
      // must not be used to produce export-grade zoom keyframes.
      if (!capabilities.supportsSmartZoom) {
        console.warn(
          "[HybridRecorder] regenerateKeyframes: no-op in browser fallback — " +
          "Smart Zoom requires native Windows telemetry."
        );
        return;
      }
      // Prefer preprocessed dataset (higher quality) over raw accessor
      if (preprocessedDataset) {
        const kfs = generateZoomKeyframes(preprocessedDataset, newOpts ?? zoomKeyframeOpts);
        setZoomKeyframesState(kfs);
        return;
      }
      if (!cursorDataset) return;
      const legacy = cursorDataset.toLegacyEvents();
      const raw = migrateLegacyEvents(legacy, cursorDataset.sessionId);
      const kfs = generateZoomKeyframes(raw, newOpts ?? zoomKeyframeOpts);
      setZoomKeyframesState(kfs);
    },
    [capabilities.supportsSmartZoom, cursorDataset, preprocessedDataset, zoomKeyframeOpts]
  );

  // ── Cleanup on unmount ────────────────────────────────────────────────────

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (countdownRef.current) clearTimeout(countdownRef.current);
      if (processingTimeoutRef.current) clearTimeout(processingTimeoutRef.current);
      if (mouseRafRef.current) cancelAnimationFrame(mouseRafRef.current);
      if (audioRafRef.current) cancelAnimationFrame(audioRafRef.current);
      if (nativeTelemetryHandlerRef.current) {
        nativeBridge.offTelemetryBatch(nativeTelemetryHandlerRef.current);
        nativeTelemetryHandlerRef.current = null;
      }
      audioContextRef.current?.close().catch(() => {});
      audioInputStreamRef.current?.getTracks().forEach((track) => track.stop());
      audioInputStreamRef.current = null;
      stopCanvasPipeline();
    };
  }, [stopCanvasPipeline]);

  return {
    // State
    recordingState,
    countdown,
    elapsedSeconds,
    fileSizeBytes,
    recordedVideoUrl,
    recordedBlob,
    cameraVideoUrl,
    cameraBlob,
    cursorDataset,
    legacyCursorEvents,
    preprocessedDataset,
    zoomKeyframes: zoomKeyframesState,
    videoPath,
    cursorDatasetPath,
    liveSampleCount,
    isNative,
    captureMode,
    capabilities,
    features,
    supportsCursorSuppression,

    // Media
    screenStream,
    webcamStream,
    screenTrack,
    audioLevel,
    /** Live canvas capture stream (what the MediaRecorder records). Bind
     *  the in-app preview to this during recording so preview == recording
     *  (freeze/fade included) and source-picker dialogs never show in it. */
    recordingStream,

    // Actions
    startCountdown,
    stopRecording,
    pauseRecording,
    resumeRecording,
    startEditing,
    resetToIdle,
    setRecordingPhase,
    regenerateKeyframes,

    // Source switching
    sourceSegments,
    currentSourceName,
    replaceScreenSource,
    /** True while a source switch is in progress (freeze → pick → fade).
     *  UI shows a "Switching Source..." overlay while this is asserted. */
    isSwitchingSource,
    /** Call before opening the source picker to freeze the canvas. */
    beginSourceSwitch,
    /** Call when the user dismisses the picker without choosing — resumes
     *  recording from the previous source with no interruption. */
    cancelSourceSwitch,

    // Screen capture control
    requestScreenCapture,
    requestRegionCapture,
    stopScreenCapture,
    regionBounds,

    // Compatibility no-op: camera is recorded as a separate track.
    updateWebcamLayout: () => {},
  };
}


