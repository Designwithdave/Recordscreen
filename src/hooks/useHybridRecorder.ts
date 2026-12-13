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

import { finishInstantShare, startInstantShare } from "@/state/instantShareStore";
import React, { useRef, useState, useCallback, useEffect, useMemo } from "react";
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
  type NativeCaptureFrame,
  type CursorDataset,
  type RegionBounds,
  type CaptureSource,
} from "../lib/nativeBridge";
import type { SourceSegment } from "../lib/timelineState";
import { DEFAULT_FRAME_RATE, normalizeFrameRate } from "../lib/frameRate";
import {
  getCodecProbe,
  resolveCaptureProfile,
  resolveFrameRate,
  resolveRecordingMimeType,
  type CaptureSettings,
  type ContainerId,
  type FrameRateSetting,
  type ResolutionSetting,
  type ResolvedCaptureProfile,
  type SourceInfo,
} from "../lib/captureSettings";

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
import {
  drawVectorCursor,
  drawClickAnimation,
  drawSpotlight,
  drawMotionBlurTrail,
  computeMotionBlurTrail,
  type CursorTrailPoint,
} from "../lib/cursorRenderer";
import { CursorRingBuffer } from "../motion/CursorSmoothingEngine";
import { LiveCursorTracker } from "../lib/liveCursorTracker";
import { computeSpeedCursorScale } from "../lib/cursorSettings";
import { CanvasCompositor, type CompositorFrameContext } from "../lib/canvasCompositor";

export interface WebcamLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  shape: "ellipse" | "rectangle";
}

function alignCursorDatasetDuration(dataset: CursorDataset, duration: number): CursorDataset {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(dataset.duration) || dataset.duration <= 0) {
    return dataset;
  }
  const ratio = duration / dataset.duration;
  if (Math.abs(ratio - 1) < 0.005) return { ...dataset, duration };
  const rebase = <T extends { t: number }>(samples: T[]): T[] =>
    samples.map((sample) => ({ ...sample, t: sample.t * ratio }));
  return {
    ...dataset,
    duration,
    samples: rebase(dataset.samples),
    clicks: rebase(dataset.clicks),
    scrolls: rebase(dataset.scrolls),
  };
}

// ---------------------------------------------------------------------------
// Long-recording limits
// ---------------------------------------------------------------------------

/**
 * Soft cap on the in-memory chunk buffer for the BROWSER fallback path.
 * The native (Electron) path streams chunks straight to disk via
 * appendBlobChunk, so it never accumulates. Browser mode can't do that, so we
 * cap memory instead — once over the cap the oldest chunks are dropped. The
 * recording is still produced from whatever chunks remain; very long browser
 * recordings will be truncated at the head, which is the lesser evil vs OOM.
 */
const BROWSER_CHUNK_CAP_BYTES = 500 * 1024 * 1024; // 500 MB

/**
 * MediaRecorder watchdog: if no chunk arrives for this many ms while in the
 * "recording" state, we force a keyframe via requestData() and log a warning.
 * A stalled recorder is the most common silent failure for long sessions.
 */
const RECORDER_WATCHDOG_MS = 10_000;

/**
 * Force a chunk boundary every N ms so the WebM file has frequent seek points
 * and is more robust to truncation if the process dies mid-recording.
 */
const KEYFRAME_INTERVAL_MS = 60_000;

/**
 * Cross-fade duration when swapping to a new capture source mid-recording.
 * Short enough to feel instant, long enough to hide the hard cut.
 */
const SOURCE_SWITCH_FADE_MS = 300;

export interface LongRecordingLimits {
  /** Stop recording automatically after this many seconds (0 = no limit). */
  maxDurationSecs?: number;
  /** Stop recording automatically when the file exceeds this many bytes (0 = no limit). */
  maxFileBytes?: number;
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

/**
 * Reads the real dimensions of a captured track.
 *
 * This is what makes `"auto"` honest: the encoder bitrate and frame rate are
 * derived from what the source actually delivers, not from what we asked for.
 * `frameRate` doubles as the refresh-rate proxy, because a display captured at
 * its own rate reports that rate back.
 */
function sourceInfoFromTrack(track: MediaStreamTrack | null | undefined): SourceInfo | null {
  const settings = track?.getSettings?.();
  if (!settings?.width || !settings?.height) return null;
  return {
    width: settings.width,
    height: settings.height,
    refreshRate:
      typeof settings.frameRate === "number" ? Math.round(settings.frameRate) : undefined,
  };
}

/** `getDisplayMedia` fields omitted for source-size or auto-frame-rate modes. */
function captureIdealFields(
  profile: { targetWidth: number | null; targetHeight: number | null },
  frameRateCap: number | null
): Record<string, number> {
  return {
    ...(profile.targetWidth ? { width: profile.targetWidth } : {}),
    ...(profile.targetHeight ? { height: profile.targetHeight } : {}),
    ...(frameRateCap ? { frameRate: frameRateCap } : {}),
  };
}

/**
 * Electron's legacy chromeMediaSource getUserMedia path ignores the standard
 * display-capture cursor policy on some Chromium builds. Select the approved
 * desktop source in main, then use getDisplayMedia so `cursor: "never"` is
 * applied by Chromium before any frames reach the recording pipeline.
 */
async function acquireElectronDisplayStream(
  sourceId: string,
  profile: { targetWidth: number | null; targetHeight: number | null },
  frameRateCap: number | null,
  suppressSystemCursor: boolean
): Promise<{ stream: MediaStream; captureRegion: { x: number; y: number; width: number; height: number } | null }> {
  const prepared = await nativeBridge.prepareDisplayCapture(sourceId);
  const captureRegion = prepared.captureRegion;
  if (prepared.nativeCapture && prepared.width && prepared.height && prepared.captureId !== undefined) {
    const canvas = document.createElement("canvas");
    canvas.width = prepared.width;
    canvas.height = prepared.height;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) {
      await nativeBridge.stopDisplayCapture(prepared.captureId);
      throw new Error("Could not create the Windows Graphics Capture frame canvas");
    }

    let disposed = false;
    let latestFrame: NativeCaptureFrame | null = null;
    let decoding = false;
    const drawLatestFrame = async () => {
      if (decoding || disposed) return;
      decoding = true;
      try {
        while (latestFrame && !disposed) {
          const frame = latestFrame;
          latestFrame = null;
          const jpegBytes = new Uint8Array(frame.jpeg);
          const bitmap = await createImageBitmap(
            new Blob([jpegBytes.buffer], { type: "image/jpeg" })
          );
          if (!disposed) {
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          }
          bitmap.close();
        }
      } catch (error) {
        console.warn("[HybridRecorder] WGC frame decode failed:", error);
      } finally {
        decoding = false;
        if (latestFrame && !disposed) void drawLatestFrame();
      }
    };
    const onFrame = (frame: NativeCaptureFrame) => {
      latestFrame = frame;
      void drawLatestFrame();
    };
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      latestFrame = null;
      nativeBridge.offNativeCaptureFrame(onFrame);
      void nativeBridge.stopDisplayCapture(prepared.captureId);
    };

    nativeBridge.onNativeCaptureFrame(onFrame);
    const stream = canvas.captureStream(frameRateCap ?? 60);
    stream.getTracks().forEach((track) => track.addEventListener("ended", dispose, { once: true }));
    console.info("[HybridRecorder] Using Windows Graphics Capture without the system cursor", {
      width: prepared.width,
      height: prepared.height,
    });
    return { stream, captureRegion };
  }

  const videoConstraints = {
    ...captureIdealFields(profile, frameRateCap),
    cursor: suppressSystemCursor ? "never" : "always",
  };
  const stream = await navigator.mediaDevices.getDisplayMedia({
    // Ask Chromium not to composite the system cursor into captured frames.
    video: videoConstraints as MediaTrackConstraints,
    audio: false,
  });
  if (suppressSystemCursor) {
    const track = stream.getVideoTracks()[0];
    if (track) {
      // Some Electron/Chromium builds treat the plain string as a preference.
      // Re-apply it as an exact constraint before returning the stream so the
      // compositor never starts with a cursor-bearing source frame.
      try {
        await track.applyConstraints({
          cursor: { exact: "never" },
        } as MediaTrackConstraints);
      } catch (error) {
        console.warn(
          "[HybridRecorder] Exact system-cursor suppression was rejected by the capture track:",
          error
        );
      }

      const appliedCursorPolicy = (
        track.getSettings() as MediaTrackSettings & { cursor?: string }
      ).cursor;
      console.info("[HybridRecorder] Screen cursor capture policy:", {
        requested: "never",
        applied: appliedCursorPolicy ?? "not reported by Chromium",
      });
      if (appliedCursorPolicy && appliedCursorPolicy !== "never") {
        console.warn(
          "[HybridRecorder] Capture still includes the system cursor; review may show both the captured cursor and replacement."
        );
      }
    }
  }
  return { stream, captureRegion };
}

export interface HybridRecorderOptions {
  /** Frames per second. Omit to follow the source when `frameRate` is `"auto"`. */
  frameRate?: FrameRateSetting;
  /** Output resolution, or `"source"` to never resample. */
  resolution?: ResolutionSetting;
  /**
   * Encoder target bitrate. `undefined`/`"auto"` derives one from the resolution,
   * frame rate, and quality preset — the number the settings UI shows.
   */
  videoBitrate?: number | "auto";
  /** WebM codec variant. */
  container?: ContainerId;
  /** Microphone sample rate in Hz. */
  audioSampleRate?: number;
  /** Microphone bitrate in bits per second. */
  audioBitrate?: number;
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
  /** Long-recording safeguards: auto-stop at duration/size limit. */
  limits?: LongRecordingLimits;
  /**
   * Upload the raw recording to Google Drive while recording (desktop app,
   * Drive connected). The share link is copied when recording stops.
   */
  instantShare?: boolean;
cursorVisible?: boolean;
  cursorSize?: number;
  cursorStyle?: "default" | "dot" | "ring" | "custom-svg";
  cursorColor?: string;
  cursorSpotlight?: boolean;
  cursorSpeedScale?: boolean;
  accentColor?: string;
  cursorSvg?: string | null;
  cursorSvgWidth?: number;
  cursorSvgHeight?: number;
cursorHotspotX?: number;
  cursorHotspotY?: number;
  /** Draw a fading dot trail behind the cursor while it moves. */
  cursorTrail?: boolean;
  /** Trail length in recent frames. @default 8 */
  cursorTrailLength?: number;
  /** Opacity of the newest trail dot. @default 0.3 */
  cursorTrailFade?: number;
  /** Draw translucent cursor ghosts along the recent path while moving fast. */
  cursorMotionBlur?: boolean;
  /** Motion-blur intensity, 0–100. @default 50 */
  cursorMotionBlurStrength?: number;
  /** Ghost sprites drawn at full strength. @default 6 */
  cursorMotionBlurSamples?: number;
  /**
   * Cursor smoothing strength, 0–100, on the same scale as the editor's
   * `smoothingStrength` slider.
   *
   * Forwarded to the live tracker so the overlay and the exported video resolve
   * the same spring. Previously the live path ignored this entirely and always
   * smoothed at a fixed weight, which made the slider appear to do nothing
   * during recording and let the preview disagree with the re-export.
   *
   * @default 50
   */
  cursorSmoothingStrength?: number;
  /** Disable live cursor smoothing entirely. @default true */
  cursorSmoothMotion?: boolean;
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
  /** Native session folder (~/recordings/<id>) once the recording is saved. */
  nativeSessionId: string | null;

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

  /**
   * Capture settings fully resolved against the live source — no `"auto"`
   * placeholders. This is the encoder's actual configuration, so the UI can
   * read its summary from here instead of re-deriving it.
   */
  captureProfile: ResolvedCaptureProfile;

  /**
   * Real dimensions and rate of the captured source, or `null` before capture
   * starts. The settings UI reads this to know which options are reachable
   * instead of guessing at display capabilities.
   */
  captureSource: SourceInfo | null;

  // ── Long-recording safeguards ─────────────────────────────────────────────
  /** Free bytes on the recordings volume (native mode only; null if unknown). */
  diskFreeBytes: number | null;
  /** True when the recordings volume has < 5 GB free before recording starts. */
  diskLow: boolean;
  /** Extrapolated final file size in bytes (current bytes / elapsed × estimated total). */
  estimatedTotalBytes: number;
  /** True when an auto-stop limit is about to trigger (within 60s or 5% of limit). */
  autoStopWarning: boolean;
  /** Reason the recording was auto-stopped, if it was. */
  autoStopReason: string | null;
  /** True when the MediaRecorder watchdog detected a stall and is recovering. */
  recorderStalled: boolean;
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
    frameRate = "auto",
    resolution = "source",
    videoBitrate = "auto",
    container = "webm-vp9",
    audioSampleRate = 48000,
    audioBitrate = 128_000,
    micDeviceId = "default",
    micEnabled,
    zoomKeyframeOpts,
    preprocessorOpts,
    suppressSystemCursor = true,
    webcamStream: externalWebcamStream = null,
    limits = {},
    instantShare = false,
    cursorVisible = true,
    cursorSize = 28,
cursorStyle = "default",
    cursorColor = "#ffffff",
    cursorSpotlight = false,
    cursorSpeedScale = false,
    accentColor = "#fbbf24",
    cursorSvg = null,
    cursorSvgWidth = 24,
    cursorSvgHeight = 24,
cursorHotspotX = 0,
    cursorHotspotY = 0,
    cursorTrail = false,
    cursorTrailLength = 8,
    cursorTrailFade = 0.3,
    cursorMotionBlur = false,
    cursorMotionBlurStrength = 50,
cursorMotionBlurSamples = 6,
    cursorSmoothingStrength = 50,
    cursorSmoothMotion = true,
  } = opts;

  // ── Capture profile ───────────────────────────────────────────────────────
  // Every encoder parameter below is read from this one resolution of the
  // settings, so the numbers the settings panel shows are the numbers the
  // encoder receives. `captureSourceInfo` starts null and is filled in once a
  // track is live, which is what lets `"auto"` follow the real source.
  const captureSettings: CaptureSettings = useMemo(
    () => ({
      preset: null,
      resolution,
      frameRate,
      videoBitrate,
      container,
      audioSampleRate: audioSampleRate === 44100 ? 44100 : 48000,
      audioBitrate,
    }),
    [resolution, frameRate, videoBitrate, container, audioSampleRate, audioBitrate]
  );

  const captureSourceInfoRef = useRef<SourceInfo | null>(null);
  /** Track the live source so `"auto"` settings can be re-derived from it. */
  const captureSourceInfo = captureSourceInfoRef.current;

  /** The live profile. Recomputed whenever the source geometry is refreshed. */
  const captureProfile = useMemo(
    () => resolveCaptureProfile(captureSettings, captureSourceInfo),
    [captureSettings, captureSourceInfo]
  );

  const safeFrameRate = normalizeFrameRate(captureProfile.frameRate, DEFAULT_FRAME_RATE);

  /**
   * Frame-rate cap for the capture constraint.
   *
   * `null` under `"auto"`: leaving the constraint off lets the source deliver its
   * native rate, which is the only honest input to an automatic choice.
   */
  const captureFrameRateCap: number | null =
    frameRate === "auto" ? null : normalizeFrameRate(frameRate, DEFAULT_FRAME_RATE);

  const recordingMimeType = useMemo(
    () => resolveRecordingMimeType(container, getCodecProbe()),
    [container]
  );

  const instantShareRef = useRef(instantShare);
  instantShareRef.current = instantShare;
  const maxDurationSecs = limits.maxDurationSecs ?? 0;
  const maxFileBytes = limits.maxFileBytes ?? 0;

  // ── Core state ────────────────────────────────────────────────────────────
  const [recordingState, setRecordingState] = useState<RecordingState>("idle");
  const [countdown, setCountdown] = useState(3);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [fileSizeBytes, setFileSizeBytes] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [liveSampleCount, setLiveSampleCount] = useState(0);

  // ── Long-recording safeguard state ────────────────────────────────────────
  const [diskFreeBytes, setDiskFreeBytes] = useState<number | null>(null);
  const [diskLow, setDiskLow] = useState(false);
  const [estimatedTotalBytes, setEstimatedTotalBytes] = useState(0);
  const [autoStopWarning, setAutoStopWarning] = useState(false);
  const [autoStopReason, setAutoStopReason] = useState<string | null>(null);
  const [recorderStalled, setRecorderStalled] = useState(false);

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
  /** Native session folder under ~/recordings (screen.webm, camera.webm, …). */
  const [nativeSessionId, setNativeSessionId] = useState<string | null>(null);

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

  // ── Long-recording refs ───────────────────────────────────────────────────
  /** Native session id used to stream chunks to disk via appendBlobChunk. */
  const nativeStreamSessionIdRef = useRef<string | null>(null);
  /** Total bytes written to disk (native) or held in memory (browser). */
  const totalChunkBytesRef = useRef(0);
  /** Timestamp of the last dataavailable event — used by the stall watchdog. */
  const lastChunkTimeRef = useRef(0);
  /** Watchdog interval id. */
  const watchdogRef = useRef<ReturnType<typeof setInterval> | null>(null);
  /** Periodic keyframe-request interval id. */
  const keyframeIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  /** Live sample counter mirror (native) — flushed at most once per second. */
  const liveSampleAccumRef = useRef(0);
  const liveSampleFlushRef = useRef<ReturnType<typeof setInterval> | null>(null);
  /** Auto-stop already fired for this session (guards against re-entry). */
  const autoStopFiredRef = useRef(false);

  // Browser cursor tracking
  const datasetBuilderRef = useRef<CursorDatasetBuilder | null>(null);
  /**
   * Latest pointer position, in raw screen (CSS) px.
   *
   * Split into numeric fields rather than an object so the `mousemove` handler
   * — which fires up to ~1000x/sec on a high-polling mouse — does not allocate
   * on every event.
   */
const lastMouseXRef = useRef(0);
  const lastMouseYRef = useRef(0);
  const hasMousePosRef = useRef(false);
  const mouseRafRef = useRef<number | null>(null);
  const browserCursorCleanupRef = useRef<(() => void) | null>(null);
  const recordingRegionRef = useRef<{ x: number; y: number; width: number; height: number }>({
    x: 0, y: 0, width: 1920, height: 1080,
  });
  // Throttle cursor samples to 10fps (100ms) to cap timeline growth
  const lastSampleTimeRef = useRef<number>(0);
  const CURSOR_SAMPLE_INTERVAL_MS = 100; // 10fps
/**
   * Interpolates 60Hz telemetry onto the compositor's rAF clock.
   *
   * Replaces a plain `{x, y}` ref: raw samples stepped visibly at display
   * refresh rates above the telemetry rate, and parked entirely on a late IPC
   * batch. See `liveCursorTracker.ts` for the model.
   */
  const liveCursorRef = useRef<LiveCursorTracker | null>(null);
  if (liveCursorRef.current === null) {
    liveCursorRef.current = new LiveCursorTracker();
  }
  // Keep the tracker's spring in step with the smoothing the user configured.
  //
  // The tracker is rebuilt whenever the strength changes because its spring is
  // resolved in the constructor. Rebuilding resets position state, so this is
  // gated on a settled value and paired with `reset()` below — see the effect
  // after the overlay ref. Nothing else in the session mutates smoothing
  // mid-recording, so a change here means a new recording anyway.
  const cursorSmoothingKey = `${cursorSmoothMotion ? 1 : 0}:${cursorSmoothingStrength}`;
  const cursorSmoothingKeyRef = useRef(cursorSmoothingKey);
  useEffect(() => {
    if (cursorSmoothingKeyRef.current === cursorSmoothingKey) return;
    cursorSmoothingKeyRef.current = cursorSmoothingKey;
    liveCursorRef.current = new LiveCursorTracker({
      smoothing01: cursorSmoothingStrength / 100,
      smoothingDisabled: !cursorSmoothMotion || cursorSmoothingStrength <= 0,
    });
    cursorTrailRef.current?.buffer.clear();
    if (cursorTrailRef.current) cursorTrailRef.current.lastAt = -1;
  }, [cursorSmoothingKey, cursorSmoothingStrength, cursorSmoothMotion]);
  const cursorImageRef = useRef<HTMLImageElement | null>(null);
  const cursorImageKeyRef = useRef<string | null>(null);

  useEffect(() => {
    cursorImageRef.current = null;
    cursorImageKeyRef.current = cursorSvg;
    if (!cursorSvg) return;
    const image = new Image();
    image.onload = () => {
      if (cursorImageKeyRef.current === cursorSvg) cursorImageRef.current = image;
    };
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cursorSvg)}`;
    return () => {
      image.onload = null;
      if (cursorImageKeyRef.current === cursorSvg) cursorImageRef.current = null;
    };
  }, [cursorSvg]);

  // Audio meter
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioRafRef = useRef<number | null>(null);
  const audioInputStreamRef = useRef<MediaStream | null>(null);

  // ── Canvas compositing infrastructure ────────────────────────────────────
  // ONE canvas + ONE video element feeds ONE MediaRecorder for the entire
  // recording session. Source switches swap the video element's srcObject
  // without ever touching the MediaRecorder.
  //
  // The render loop, hidden video, held-frame snapshot, stall recovery and
  // canvas.captureStream() all live in the framework-free CanvasCompositor.
  // This hook owns only the React-facing concerns: creating the compositor at
  // session start, and painting the cursor overlay onto its frames.
  const compositorRef = useRef<CanvasCompositor | null>(null);
  const isSwitchingSourceRef = useRef(false);

// ── Per-frame overlay inputs ──────────────────────────────────────────────
// The compositor's frame painter is installed once per session, so the current
// cursor settings are published through this ref instead of being captured in a
// stale closure. Mutated on every render — same pattern the smoothing/zoom
// config refs use elsewhere in the codebase.
  const cursorOverlayRef = useRef({
    visible: true,
    size: 28,
    style: "default" as "default" | "dot" | "ring" | "custom-svg",
    color: "#ffffff",
    accentColor: "#fbbf24",
    spotlight: false,
    speedScale: false,
    svgWidth: 24,
    svgHeight: 24,
    hotspotX: 0,
    hotspotY: 0,
    trail: false,
    trailLength: 8,
    trailFade: 0.3,
    motionBlur: false,
    motionBlurStrength: 50,
    motionBlurSamples: 6,
  });
  cursorOverlayRef.current = {
    visible: cursorVisible,
    size: cursorSize,
    style: cursorStyle,
    color: cursorColor,
    accentColor,
    spotlight: cursorSpotlight,
    speedScale: cursorSpeedScale,
    svgWidth: cursorSvgWidth,
    svgHeight: cursorSvgHeight,
    hotspotX: cursorHotspotX,
    hotspotY: cursorHotspotY,
    trail: cursorTrail,
    trailLength: cursorTrailLength,
    trailFade: cursorTrailFade,
    motionBlur: cursorMotionBlur,
    motionBlurStrength: cursorMotionBlurStrength,
    motionBlurSamples: cursorMotionBlurSamples,
  };

// ── Cursor trail buffer ───────────────────────────────────────────────────
// Recent cursor positions in canvas pixels, used for the trail dots and the
// motion-blur streak. `CursorRingBuffer` is fixed-size and allocation-free, and
// `scratch` is refilled in place each frame (shrinking via `.length` avoids
// allocating a new array per frame), so the per-frame cost is a handful of
// field writes rather than a garbage-producing copy.
const CURSOR_TRAIL_CAPACITY = 32;
const cursorTrailRef = useRef<{
  buffer: CursorRingBuffer;
  scratch: CursorTrailPoint[];
  lastAt: number;
} | null>(null);
if (cursorTrailRef.current === null) {
  cursorTrailRef.current = {
    buffer: new CursorRingBuffer(CURSOR_TRAIL_CAPACITY),
    scratch: Array.from({ length: CURSOR_TRAIL_CAPACITY }, () => ({ x: 0, y: 0, t: 0 })),
    lastAt: -1,
  };
}

/**
   * Paints the tracked cursor over each composited frame.
   *
   * Telemetry arrives as [0–100]% of the capture region (from Windows Raw Input
   * in Electron, DOM events in the browser), so it is resolution-independent and
   * converted to canvas pixels here. Runs on held frames too, so the cursor keeps
   * moving while the base layer is frozen during a source switch.
   *
   * `liveCursorRef` interpolates between telemetry samples on the frame clock,
   * so the cursor glides at display refresh rate instead of stepping at the
   * 60Hz telemetry rate.
   *
   * The cursor graphic itself is `cursorImageRef` — a decoded bitmap loaded from
   * `cursorSvg`. Selecting a different theme only changes that SVG (via the
   * effect above), so themes can be swapped mid-recording without restarting the
   * compositor or interrupting the MediaRecorder.
   */
  const paintCursorFrame = useCallback(
    ({ ctx, canvas, now }: CompositorFrameContext) => {
      const tracker = liveCursorRef.current;
      if (!tracker) return;

      const frame = tracker.sample(now);
      if (!frame.hasTarget) return;

      const overlay = cursorOverlayRef.current;
      if (!overlay.visible) return;

      // The OS cursor is outside the captured frame. The recorded video shows
      // nothing here, so neither do we — and critically, we return before
      // pushing a trail point, so re-entering the frame does not drag a streak
      // across it from the border.
      if (!frame.visible) return;

      const x = (frame.x / 100) * canvas.width;
      const y = (frame.y / 100) * canvas.height;

      // Shrink slightly at speed so the pointer stays legible during fast
      // movement. Smoothstepped and resolution-independent (see SPEED_SCALE).
      const speedScale = computeSpeedCursorScale(frame.speed, overlay.speedScale);
      const size = overlay.size * speedScale;

      // Record this position for the trail / motion-blur streak. Held frames
      // repeat `now`, so pushing again would add a zero-duration point and make
      // the trail jump forward by a whole frame.
      //
      // `now` is `performance.now()`, i.e. milliseconds, while CursorTrailPoint
      // carries seconds to match the telemetry timebase. Only deltas are read,
      // so scaling by 0.001 is enough — no epoch needed.
      const trailState = cursorTrailRef.current!;
      if (now > trailState.lastAt) {
        trailState.buffer.push({ x, y, timestamp: now * 0.001 });
        trailState.lastAt = now;
      }

      // Refill the scratch view oldest→newest, reusing the same array.
      let trailCount = 0;
      if (overlay.trail || overlay.motionBlur) {
        trailState.buffer.forEach((point) => {
          const slot = trailState.scratch[trailCount++];
          if (slot) {
            slot.x = point.x;
            slot.y = point.y;
            slot.t = point.timestamp;
          }
        });
        trailState.scratch.length = trailCount;
      }

      // Click ripple sits behind the cursor, matching the export compositor's
      // draw order in videoExportCompositor.ts.
      if (frame.clickProgress >= 0) {
        drawClickAnimation(ctx, x, y, frame.clickProgress);
      }

      const image = cursorImageRef.current;

      if (overlay.style === "custom-svg") {
        // The artwork loads asynchronously. Drawing the generic arrow until it
        // arrives produced a stock-arrow flash at the start of every themed
        // recording; drawing nothing is the honest reading of "the user's cursor
        // is still loading".
        if (!image) return;

        const width = size;
        const height = (width * overlay.svgHeight) / Math.max(1, overlay.svgWidth);

        // Ghosts go down first so the streak sits behind every other layer.
        if (overlay.motionBlur && trailCount >= 2) {
          drawMotionBlurTrail(
            ctx,
            image,
            computeMotionBlurTrail(trailState.scratch, {
              strength: overlay.motionBlurStrength,
              sampleCount: overlay.motionBlurSamples,
              // The trail is in canvas pixels and `now` is milliseconds, so the
              // speed test needs the region size to express the head's travel as
              // %/sec. Without it a streak would need ~20 screen-widths a second
              // to appear and motion blur would never draw.
              regionWidthPx: canvas.width,
              regionHeightPx: canvas.height,
            }),
            { x: overlay.hotspotX, y: overlay.hotspotY },
            width
          );
        }

        if (overlay.spotlight) drawSpotlight(ctx, x, y);
        ctx.drawImage(image, x - width * overlay.hotspotX, y - height * overlay.hotspotY, width, height);
        return;
      }

      if (overlay.spotlight) drawSpotlight(ctx, x, y);

      drawVectorCursor(ctx, x, y, {
        style: overlay.style,
        size,
        color: overlay.color,
        accentColor: overlay.accentColor,
        // The vector styles have no bitmap to ghost, so a fading dot trail is
        // the equivalent read of speed for them.
        trail: overlay.trail && trailCount >= 2 ? trailState.scratch : undefined,
        trailFade: overlay.trailFade,
      });
    },
    []
  );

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
      let stream: MediaStream | null = null;
      let selectedCaptureRegion: { x: number; y: number; width: number; height: number } | null = null;

      if (isNative) {
        // Electron's main-process display handler maps this source ID to the
        // getDisplayMedia request, where Chromium applies cursor suppression.
        const sourceId = preselectedSourceId ?? await nativeBridge.getScreenSourceId();
        if (!sourceId) {
          console.error("[HybridRecorder] No screen source ID returned from main process");
          return null;
        }
        console.log("[HybridRecorder] Got sourceId:", sourceId);

        const capture = await acquireElectronDisplayStream(
          sourceId,
          captureProfile,
          captureFrameRateCap,
          suppressSystemCursor
        );
        stream = capture.stream;
        selectedCaptureRegion = capture.captureRegion;
        console.log("[HybridRecorder] Screen stream acquired via Electron display media ✅");
      } else {
        // ── Browser fallback — use getDisplayMedia ───────────────────────────
        // System cursor suppression is only meaningful in native Electron mode.
        const shouldSuppressCursor =
          captureMode === "native" && suppressSystemCursor && supportsCursorSuppression;
        const ideal = captureIdealFields(captureProfile, captureFrameRateCap);

        if (shouldSuppressCursor) {
          try {
            stream = await (navigator.mediaDevices.getDisplayMedia as Function)({
              video: { ...ideal, cursor: "never" },
              audio: false,
            });
          } catch {
            // Fall through to standard capture
          }
        }

        if (!stream) {
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: ideal,
            audio: false,
          });
        }
      }

      if (!stream) return null;

      const track = stream.getVideoTracks()[0];
      captureSourceInfoRef.current = sourceInfoFromTrack(track);
      setScreenStream(stream);
      setScreenTrack(track);

      // Update recording region from track
      if (track) {
        recordingRegionRef.current = selectedCaptureRegion ?? getRecordingRegionFromTrack(track);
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
  }, [captureProfile, captureFrameRateCap, captureMode, suppressSystemCursor, supportsCursorSuppression, isNative]);

  const stopScreenCapture = useCallback(() => {
    screenStream?.getTracks().forEach((t) => t.stop());
    captureSourceInfoRef.current = null;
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
    compositorRef.current?.freeze();
  }, []);

  // cancelSourceSwitch: the user dismissed the picker without choosing. Resume
  // recording from the previous source — just unfreeze; the old source stream
  // is still alive and immediately renders again.
  const cancelSourceSwitch = useCallback(() => {
    console.log("[Source Switch] Cancelled — resuming previous source");
    compositorRef.current?.unfreeze();
    isSwitchingSourceRef.current = false;
    setIsSwitchingSource(false);
  }, []);

  const replaceScreenSource = useCallback(
    async (source: CaptureSource): Promise<boolean> => {
      const compositor = compositorRef.current;
      if (!compositor || !mediaRecorderRef.current) {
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
      beginSourceSwitch();

      const oldStream = compositor.source;

      try {
        let newStream: MediaStream | null = null;
        let selectedCaptureRegion: { x: number; y: number; width: number; height: number } | null = null;

        if (isNative) {
          console.log("[Source Switch] Acquiring new Electron source:", source.name);
          const capture = await acquireElectronDisplayStream(
            source.id,
            captureProfile,
            captureFrameRateCap,
            suppressSystemCursor
          );
          newStream = capture.stream;
          selectedCaptureRegion = capture.captureRegion;
        } else {
          console.log("[Source Switch] Acquiring new browser display source");
          newStream = await navigator.mediaDevices.getDisplayMedia({
            video: captureIdealFields(captureProfile, captureFrameRateCap),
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

        // The new source may be a different size or refresh rate, which is
        // exactly the input `"auto"` settings resolve against.
        captureSourceInfoRef.current = sourceInfoFromTrack(newTrack);

        // ── Swap the active source — point the canvas video at the new stream ──
        // The MediaRecorder is NOT touched. It continues recording the canvas
        // capture stream, which keeps drawing whatever the video shows.
        console.log("[Source Switch] New source attached:", newName, "stream id:", newStream.id);
        console.log("[Source Switch] New track state:", newTrack.readyState);

        // ── Swap the active source ────────────────────────────────────────────
        // The compositor re-points its hidden video at the new stream and waits
        // for real pixel data before we unfreeze, so the first frame of the
        // fade has actual content to draw. The MediaRecorder is NOT touched —
        // it keeps recording the canvas capture stream.
        const swapped = await compositor.setSource(newStream, { waitForData: true });
        if (!swapped) {
          cancelSourceSwitch();
          return false;
        }

        console.log("[Current Source Updated]", oldName, "→", newName, "(", source.id, ")");
        console.log("[Canvas Source Updated] video re-pointed to new stream");

        const video = compositor.videoElement;
        console.log("[Source Switch] New source readyState:", video?.readyState,
          "videoWidth:", video?.videoWidth, "videoHeight:", video?.videoHeight);

        // Canvas dimensions stay FIXED for the whole session so the
        // MediaRecorder never sees a mid-recording frame-size change. The
        // render loop letterboxes any source (of any size) into this canvas.
        const size = compositor.size;
        console.log("[Source Switch] Canvas fixed at:", size.width, "x", size.height);

        // Unfreeze + start a smooth cross-fade from the held frame to the new
        // source. The "Switching Source..." overlay clears as the fade begins.
        compositor.unfreeze(SOURCE_SWITCH_FADE_MS);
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
        recordingRegionRef.current = selectedCaptureRegion ?? getRecordingRegionFromTrack(newTrack);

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
    [captureProfile, captureFrameRateCap, isNative, currentSourceName, suppressSystemCursor, beginSourceSwitch, cancelSourceSwitch]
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
        // Region capture deliberately records the WHOLE source at its native size
        // and crops at export. Capping dimensions here — the old hard-coded
        // 1920×1080 did exactly that — throws away the pixels the crop needs and
        // softens the recorded region. Only the frame rate is constrained.
        let stream: MediaStream | null = null;

        if (isNative) {
          // Use the dedicated region channel so the main process can log/handle separately
          const sourceId = (window.electronBridge as any).getScreenSourceIdForRegion
            ? await (window.electronBridge as any).getScreenSourceIdForRegion()
            : await nativeBridge.getScreenSourceId();
          if (!sourceId) return null;
          const capture = await acquireElectronDisplayStream(
            sourceId,
            { targetWidth: null, targetHeight: null },
            captureFrameRateCap,
            suppressSystemCursor
          );
          stream = capture.stream;
        } else {
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: captureIdealFields(
              { targetWidth: null, targetHeight: null },
              captureFrameRateCap
            ),
            audio: false,
          });
        }

        if (!stream) return null;

        const track = stream.getVideoTracks()[0];
        captureSourceInfoRef.current = sourceInfoFromTrack(track);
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
    [isNative, captureFrameRateCap, suppressSystemCursor]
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
    browserCursorCleanupRef.current?.();
    // Preserve the user-selected region if it was explicitly set via
    // requestRegionCapture; otherwise fall back to track-based detection.
    const existingRegion = recordingRegionRef.current;
    const isSubRegion = existingRegion
      && (existingRegion.width < window.screen.width
          || existingRegion.height < window.screen.height
          || existingRegion.x > 0
          || existingRegion.y > 0);
    const region = isSubRegion
      ? existingRegion
      : track
        ? getRecordingRegionFromTrack(track)
        : existingRegion;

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

// DOM mouse move listener.
    //
    // Records the latest position only. Pushing straight into the tracker here
    // meant a high-polling mouse (up to ~1000Hz) fed it ~1000 samples/sec while
    // the recorded dataset was being throttled to 10Hz — so the live cursor and
    // the saved telemetry disagreed, the velocity filter saw 1ms intervals, and
    // every event allocated. `rafTick` below now feeds the tracker once per
    // frame instead.
const moveHandler = (e: MouseEvent) => {
         lastMouseXRef.current = e.screenX;
         lastMouseYRef.current = e.screenY;
         hasMousePosRef.current = true;
       };
    const isInsideRegion = (sx: number, sy: number): boolean =>
      sx >= region.x &&
      sx < region.x + region.width &&
      sy >= region.y &&
      sy < region.y + region.height;

    const clickHandler = (e: MouseEvent) => {
      if (!datasetBuilderRef.current) return;
      // e.screenX / e.screenY are logical (CSS) pixels — no DPI division needed
      const [px, py] = screenToRecordingRegion(e.screenX, e.screenY, region);
      const t = (Date.now() - recordingStartTimeRef.current) / 1000;
      const inRegion = isInsideRegion(e.screenX, e.screenY);
      builder.addSample({ t, x: px, y: py, click: true, ...(inRegion ? {} : { visible: false }) });
      // Drive the live ripple too, matching the Electron telemetry path.
      // `performance.now()` here because that is the clock `rafTick` and the
      // compositor both use; a click stamped on `Date.now()` would be rejected
      // as out-of-order against the surrounding frame samples.
      liveCursorRef.current?.push({
        x: px,
        y: py,
        at: performance.now(),
        click: true,
        visible: inRegion,
      });
    };

    document.addEventListener("mousemove", moveHandler, { passive: true, capture: true });
    document.addEventListener("mousedown", clickHandler, { passive: true, capture: true });

    // rAF heartbeat. Two different cadences on purpose:
    //   - tracker:  once per frame, so the live cursor stays smooth at display rate
    //   - dataset:  throttled to 10Hz, to avoid excessive timeline growth
    const rafTick = () => {
      if (hasMousePosRef.current) {
        const now = Date.now();
        // The tracker's clock. Must match the `now` the compositor passes to
        // `sample()`, which is `performance.now()`. Feeding it `Date.now()`
        // (epoch milliseconds, ~1e12) made `frameAt - target.at` hugely
        // negative, which clamps `leadMs` to zero and silently disables
        // extrapolation and latency compensation for the whole browser session.
        const frameNow = performance.now();
        // Last-writer-wins coalescing: several mousemove events between two
        // frames collapse to the single most recent position.
        const [x, y] = screenToRecordingRegion(
          lastMouseXRef.current,
          lastMouseYRef.current,
          region
        );
        // Same off-frame rule as the Electron path: outside the region the
        // normalized x/y are the clamped edge and mean nothing, so the live
        // cursor is hidden rather than pinned to the border.
        const inRegion = isInsideRegion(lastMouseXRef.current, lastMouseYRef.current);
        liveCursorRef.current?.push({ x, y, at: frameNow, visible: inRegion });

        const timeSinceLastSample = now - lastSampleTimeRef.current;
        if (timeSinceLastSample >= CURSOR_SAMPLE_INTERVAL_MS) {
          const t = (now - recordingStartTimeRef.current) / 1000;
          builder.addSample({ t, x, y });
          lastSampleTimeRef.current = now;
          setLiveSampleCount(builder.sampleCount);
        }
      }
      mouseRafRef.current = requestAnimationFrame(rafTick);
    };
    mouseRafRef.current = requestAnimationFrame(rafTick);

    const cleanup = () => {
      document.removeEventListener("mousemove", moveHandler, { capture: true });
      document.removeEventListener("mousedown", clickHandler, { capture: true });
      if (mouseRafRef.current) cancelAnimationFrame(mouseRafRef.current);
      mouseRafRef.current = null;
    };
    browserCursorCleanupRef.current = cleanup;
    return cleanup;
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
    compositorRef.current?.stop();
    compositorRef.current = null;
    isSwitchingSourceRef.current = false;
    setRecordingStream(null);
    setIsSwitchingSource(false);
    console.log("[HybridRecorder] Canvas pipeline stopped");
  }, []);

  const setupCanvasPipeline = useCallback(
    (source: MediaStream): MediaStreamTrack | null => {
      // The compositor owns teardown of any pipeline left over from a
      // previous session, so we never leak a rAF loop or orphan a capture
      // stream. This is only called at recording start, when no recorder is
      // active, so it is safe.
      compositorRef.current?.stop();
      // Resolve `"auto"` against what the source actually delivers rather than
      // against a guess made before the stream existed.
      const profile = resolveCaptureProfile(
        captureSettings,
        sourceInfoFromTrack(source.getVideoTracks()[0])
      );
      const compositor = new CanvasCompositor({
        frameRate: profile.frameRate,
        // Native recordings retain a cursor-free screen video. The editor and
        // export each render the telemetry cursor once above that video;
        // painting it here too creates a second cursor during review.
        paintFrame: isNative ? null : paintCursorFrame,
        logLabel: "HybridRecorder",
      });
      compositorRef.current = compositor;

      const canvasVideoTrack = compositor.start(source);
      if (!canvasVideoTrack) {
        console.warn("[HybridRecorder] Canvas pipeline unavailable");
      }
      return canvasVideoTrack;
    },
    [captureSettings, isNative, paintCursorFrame]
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
      console.log("[BackgroundTask] Cursor telemetry processing started");
      try {
        if (isNative && nativeArtifacts) {
          console.log("[BackgroundTask] Loading native cursor dataset");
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
            console.warn("[BackgroundTask] No cursor telemetry available");
            return;
          }

          console.log(
            "[BackgroundTask] Preprocessing cursor dataset:", resolvedRaw.samples.length, "samples"
          );
          const processed = preprocessCursorDataset(
            alignCursorDatasetDuration(resolvedRaw, durationSecs),
            preprocessorOpts
          );
          if (finalizeGenerationRef.current !== sessionToken) return;
          const accessor = new CursorDatasetAccessor(processed);
          setCursorDataset(accessor);
          setPreprocessedDataset(processed);
          setLegacyCursorEvents(accessor.toLegacyEvents());
          if (capabilities.supportsSmartZoom) {
            console.log("[BackgroundTask] Generating zoom keyframes");
            setZoomKeyframesState(generateZoomKeyframes(processed, zoomKeyframeOpts));
          }
          console.log(`[BackgroundTask] Cursor telemetry processing complete (${(performance.now() - perfBg).toFixed(0)} ms)`);
          return;
        }

        const builder = datasetBuilderRef.current;
        if (!builder || builder.sampleCount <= 0) {
          console.log("[BackgroundTask] No browser cursor samples — skipping");
          return;
        }

        console.log(
          "[BackgroundTask] Building browser cursor dataset:", builder.sampleCount, "samples"
        );
        const raw = builder.build(durationSecs);
        if (finalizeGenerationRef.current !== sessionToken) return;
        const processed = preprocessCursorDataset(
          alignCursorDatasetDuration(raw, durationSecs),
          preprocessorOpts
        );
        if (finalizeGenerationRef.current !== sessionToken) return;
        const accessor = new CursorDatasetAccessor(processed);
        setCursorDataset(accessor);
        setPreprocessedDataset(processed);
        setLegacyCursorEvents(accessor.toLegacyEvents());
        if (capabilities.supportsSmartZoom) {
          console.log("[BackgroundTask] Generating zoom keyframes (browser)");
          setZoomKeyframesState(generateZoomKeyframes(processed, zoomKeyframeOpts));
        }
        console.log(`[BackgroundTask] Cursor telemetry processing complete (browser, ${(performance.now() - perfBg).toFixed(0)} ms)`);
      } catch (error) {
        console.error("[BackgroundTask] Cursor telemetry processing failed:", error);
      }
    },
    [capabilities.supportsSmartZoom, isNative, preprocessorOpts, zoomKeyframeOpts]
  );

  const finalizeRecording = useCallback(
    (screenChunks: Blob[], cameraChunks: Blob[], durationSecs: number, nativeArtifacts?: RecordingArtifacts | null) => {
      const perfFinalize = performance.now();
      console.log(
        "[Transition] Saving recording — finalizing artifacts",
        "| duration:", durationSecs.toFixed(2), "s",
        "| screen chunks:", screenChunks.length,
        "| camera chunks:", cameraChunks.length,
        "| native:", !!nativeArtifacts
      );

      // Native streaming path: chunks went straight to disk, so screenChunks
      // is empty. Build the editor's blob URL by reading the finalized file
      // back from disk once. (For very long recordings this is a one-time
      // read of a file the OS can page in; it doesn't hold the recording in
      // memory during capture, which is the win.)
      const streamSessionId = nativeStreamSessionIdRef.current;
      const buildVideoFromChunks = () => {
        const videoBlob = new File(screenChunks, "screen.webm", { type: "video/webm" });
        const videoUrl = URL.createObjectURL(videoBlob);
        setRecordedBlob(videoBlob);
        setRecordedVideoUrl(videoUrl);
        console.log("[Export Source Updated] recorded blob finalized:", videoBlob.size, "bytes — contains all switched sources via canvas capture stream");
      };

      if (screenChunks.length > 0 || !isNative || !streamSessionId) {
        buildVideoFromChunks();
        setFileSizeBytes(nativeArtifacts?.fileSizeBytes ?? totalChunkBytesRef.current);
      } else {
        // Async-load the streamed file from disk for the editor.
        setFileSizeBytes(nativeArtifacts?.fileSizeBytes ?? totalChunkBytesRef.current);
        const readToken = finalizeGenerationRef.current;
        void (async () => {
          try {
            const result = await withTimeout(
              (async () => {
                const parts: ArrayBuffer[] = [];
                const chunkSize = 64 * 1024 * 1024;
                let offset = 0;
                let fileSizeBytes = 0;
                while (true) {
                  const chunk = await nativeBridge.readRecordingBlobChunk(
                    streamSessionId,
                    "screen.webm",
                    offset,
                    chunkSize
                  );
                  if (!chunk) return null;
                  fileSizeBytes = chunk.fileSizeBytes;
                  if (chunk.buffer.byteLength === 0) break;
                  parts.push(chunk.buffer);
                  offset += chunk.buffer.byteLength;
                  if (offset >= fileSizeBytes) break;
                }
                return { buffer: parts, fileSizeBytes };
              })(),
              "native readRecordingBlobChunks",
              120000
            );
            // A new session started while we were reading — bail.
            if (finalizeGenerationRef.current !== readToken) return;
            if (result && result.buffer.length > 0) {
              const videoBlob = new File(result.buffer, "screen.webm", { type: "video/webm" });
              const videoUrl = URL.createObjectURL(videoBlob);
              setRecordedBlob(videoBlob);
              setRecordedVideoUrl(videoUrl);
              setFileSizeBytes(result.fileSizeBytes);
              console.log(
                "[Export Source Updated] recorded blob loaded from disk:",
                result.fileSizeBytes,
                "bytes"
              );
            } else {
              buildVideoFromChunks();
            }
          } catch (err) {
            console.error("[HybridRecorder] readRecordingBlob failed:", err);
            buildVideoFromChunks();
          }
        })();
      }

      if (nativeArtifacts) {
        console.log("[HybridRecorder] Playback session loaded - video:", nativeArtifacts.videoPath);
        setVideoPath(nativeArtifacts.videoPath);
        setCursorDatasetPath(nativeArtifacts.cursorDatasetPath);
        setNativeSessionId(nativeArtifacts.sessionId);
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
      console.log(`[Transition] Recording saved (${(performance.now() - perfFinalize).toFixed(0)} ms). Starting background tasks.`);
      window.setTimeout(() => {
        void finalizeBackgroundArtifacts(sessionToken, durationSecs, nativeArtifacts);
      }, 0);
    },
    [clearProcessingTimeout, finalizeBackgroundArtifacts, isNative]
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
    recordingStartTimeRef.current = 0;
    screenChunksRef.current = [];
    cameraChunksRef.current = [];
    totalChunkBytesRef.current = 0;
    lastChunkTimeRef.current = 0;
    autoStopFiredRef.current = false;
    nativeStreamSessionIdRef.current = null;
    liveSampleAccumRef.current = 0;
    screenRecorderDoneRef.current = false;
    cameraRecorderDoneRef.current = !externalWebcamStream;
    finalizeDoneRef.current = false;
    nativeArtifactsRef.current = null;
    stopDurationSecsRef.current = 0;
    lastSampleTimeRef.current = 0; // reset throttle clock
    setElapsedSeconds(0);
    setLiveSampleCount(0);
    setFileSizeBytes(0);
    setEstimatedTotalBytes(0);
    setAutoStopWarning(false);
    setAutoStopReason(null);
    setRecorderStalled(false);
    liveCursorRef.current?.reset();
    // Drop the trail too, or the next session's opening frames streak in from
    // wherever the previous recording ended.
    cursorTrailRef.current?.buffer.clear();
    if (cursorTrailRef.current) cursorTrailRef.current.lastAt = -1;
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
        const nativeTrack = screenTrack ?? screenStream?.getVideoTracks()[0] ?? null;
        const existingRegion = recordingRegionRef.current;
        // Screen acquisition returns the selected display's logical bounds.
        // Region selection also stores its exact crop here, so avoid replacing
        // either with downscaled track dimensions or the recorder window's DPR.
        const nativeRegion = existingRegion ?? (nativeTrack ? getRecordingRegionFromTrack(nativeTrack) : null);
const nativeProfile = resolveCaptureProfile(
          captureSettings,
          sourceInfoFromTrack(nativeTrack)
        );
        const session = await nativeBridge.startRecording({
          sourceId: "primary",
          width: nativeProfile.outputWidth ?? 1920,
          height: nativeProfile.outputHeight ?? 1080,
          frameRate: nativeProfile.frameRate,
          captureAudio: true,
          micDeviceId,
          captureTelemetry: true,
          captureRegion: nativeRegion,
        });
        console.log("[HybridRecorder] Native session started:", session.sessionId);
        if (instantShareRef.current) {
          // Opens the Drive upload in the background; the main process
          // follows the chunk file from its first byte, so recording doesn't
          // wait for the network.
          startInstantShare(session.sessionId);
        }
        if (nativeTelemetryHandlerRef.current) {
          nativeBridge.offTelemetryBatch(nativeTelemetryHandlerRef.current);
          nativeTelemetryHandlerRef.current = null;
        }

        datasetBuilderRef.current = new CursorDatasetBuilder(
          session.sessionId,
          nativeRegion,
          getDevicePixelRatio(),
          regionBounds ? "region" : "screen",
          regionBounds ? "Selected Region" : "Native Recording"
        );

        // Subscribe to live telemetry from the main process.
        //
        // The main process owns the authoritative cursor dataset (it writes
        // cursor.json on stop). We do NOT mirror every sample into the
        // renderer builder — that duplicates memory and the per-batch growth
        // was O(n²) for long sessions. Instead we keep a lightweight builder
        // only as a fallback (used when the main-process dataset load fails),
        // and we accumulate the live sample count in a ref, flushing it to
        // React state at most once per second so 120Hz telemetry doesn't
        // trigger 30k+ re-renders over a long recording.
const batchHandler = (batch: NativeCursorSample[]) => {
          const builder = datasetBuilderRef.current;
          if (builder) {
            // Cap the fallback builder via its internal decimation; the
            // authoritative dataset lives in the main process.
            builder.addBatch(batch);
          }
          liveSampleAccumRef.current += batch.length;
        };
        nativeTelemetryHandlerRef.current = batchHandler;
        nativeBridge.onTelemetryBatch(batchHandler);
        if (liveSampleFlushRef.current) clearInterval(liveSampleFlushRef.current);
        liveSampleFlushRef.current = setInterval(() => {
          const acc = liveSampleAccumRef.current;
          if (acc > 0) {
            liveSampleAccumRef.current = 0;
            setLiveSampleCount((n) => n + acc);
          }
        }, 1000);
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
          // Microphone audio — captured separately from video and kept alive
          // across source switches so audio never interrupts. Resolve this
          // first: starting canvas.captureStream() before an awaited audio
          // permission/device open gives the video track a different time
          // origin from MediaRecorder and cursor telemetry. In Electron this
          // could leave the replay cursor several seconds off the source frame.
          let audioTracks: MediaStreamTrack[] = [];
          try {
            if (!shouldRequestMicTrack) {
              throw new Error("Microphone disabled");
            }
            const audioStream = await navigator.mediaDevices.getUserMedia({
              audio: {
                ...(micDeviceId ? { deviceId: micDeviceId } : {}),
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: false,
                sampleRate: captureProfile.audioSampleRate,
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

          // Start the canvas track only after all awaited device acquisition,
          // immediately before constructing and starting the MediaRecorder.
          // The recorder still owns one continuous stream for the whole take;
          // source switches only change the compositor's input video.
          const canvasVideoTrack = setupCanvasPipeline(currentStream);
          if (!canvasVideoTrack) {
            console.warn("[HybridRecorder] Canvas pipeline unavailable; video will not be recorded");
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

          const mr = new MediaRecorder(combinedStream, {
            mimeType: recordingMimeType,
            videoBitsPerSecond: captureProfile.videoBitrate,
            audioBitsPerSecond: captureProfile.audioBitrate,
          });

          // Native mode: stream each chunk straight to disk so the renderer
          // never has to hold the whole recording in memory. screenChunksRef
          // stays empty — on stop we read the finalized file back from disk
          // once to build the editor's blob URL.
          const streamSessionId = session.sessionId;
          nativeStreamSessionIdRef.current = streamSessionId;
          const chunkFileName = "screen.webm";
          // Serialize chunk persistence so IPC/disk latency cannot reorder
          // WebM bytes during long recordings.
          let streamAppendChain: Promise<void> = Promise.resolve();

          mr.ondataavailable = (e) => {
            if (e.data.size <= 0) return;
            lastChunkTimeRef.current = Date.now();
            totalChunkBytesRef.current += e.data.size;
            setFileSizeBytes(totalChunkBytesRef.current);

            streamAppendChain = streamAppendChain.then(async () => {
              const chunkBuf = await e.data.arrayBuffer();
              try {
                await nativeBridge.appendBlobChunk(streamSessionId, chunkFileName, chunkBuf);
              } catch (err) {
                console.warn("[HybridRecorder] appendBlobChunk failed — keeping chunk in memory", err);
                // Fallback: keep the chunk in memory so we can still produce a file
                screenChunksRef.current.push(new Blob([chunkBuf], { type: "video/webm" }));
              }
            }).catch((err) => {
              // Keep later chunks flowing after an unexpected conversion error.
              console.error("[HybridRecorder] Failed to persist recording chunk:", err);
            });
          };
          mr.onerror = (ev) => {
            const err = (ev as unknown as { error?: Error }).error;
            console.error("[HybridRecorder] MediaRecorder error:", err?.message ?? err);
            setRecorderStalled(true);
          };

          mr.onstop = () => {
            stopDurationSecsRef.current = (Date.now() - recordingStartTimeRef.current) / 1000;
            screenRecorderDoneRef.current = true;
            stopAudioMeter();
            if (watchdogRef.current) { clearInterval(watchdogRef.current); watchdogRef.current = null; }
            if (keyframeIntervalRef.current) { clearInterval(keyframeIntervalRef.current); keyframeIntervalRef.current = null; }
            setRecorderStalled(false);
            if (nativeTelemetryHandlerRef.current) {
              nativeBridge.offTelemetryBatch(nativeTelemetryHandlerRef.current);
              nativeTelemetryHandlerRef.current = null;
            }
            if (liveSampleFlushRef.current) { clearInterval(liveSampleFlushRef.current); liveSampleFlushRef.current = null; }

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
                if (!artifacts) {
                  // No artifacts — still finalize so the UI transitions to
                  // preview instead of hanging in "processing".
                  maybeFinalizeRecording();
                  return;
                }

                // Drain every ordered append before closing the file. A fixed
                // five-second wait can silently truncate a long recording
                // when a busy disk needs more time to catch up.
                await withTimeout(
                  streamAppendChain,
                  "native recording chunk flush",
                  120000
                );
                const finalized = await withTimeout(
                  nativeBridge.finalizeChunkFile(streamSessionId, chunkFileName),
                  "native finalizeChunkFile",
                  8000
                );

                // If the streaming path produced the file, we're done — no
                // need to call saveBlob/saveNamedBlob (which would re-write
                // the entire buffer to disk a second time). Only fall back to
                // the legacy write path if streaming never produced a file.
                if (finalized && finalized.fileSizeBytes > 0) {
                  console.log(
                    "[HybridRecorder] Streamed video file finalized on disk:",
                    finalized.filePath,
                    "(",
                    finalized.fileSizeBytes,
                    "bytes)"
                  );
                } else if (screenChunksRef.current.length > 0) {
                  // Fallback (streaming failed mid-recording) — write what we have.
                  const videoBlob = new Blob(screenChunksRef.current, { type: "video/webm" });
                  const arrayBuf = await videoBlob.arrayBuffer();
                  await withTimeout(
                    window.electronBridge!.saveNamedBlob(artifacts.sessionId, "screen.webm", arrayBuf),
                    "native saveNamedBlob(screen) fallback",
                    8000
                  );
                }

                // Now that the chunk file is finalized on disk, kick off
                // finalizeRecording — it reads the file back to build the
                // editor's blob URL. Calling it here (instead of synchronously
                // at the top of onstop) guarantees the file is closed and
                // complete, so readRecordingBlob returns the full recording.
                maybeFinalizeRecording();

                // Instant share: the file is complete — send the tail to Drive.
                if (finalized && finalized.fileSizeBytes > 0) {
                  finishInstantShare(streamSessionId);
                }

                // Camera track still uses the legacy path (separate recorder,
                // smaller, not streamed). Keep it as-is.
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
                // Ensure the UI still transitions out of "processing" even if
                // the native save pipeline threw. The chunk file may be
                // partially written; finalizeRecording will read whatever is
                // on disk or fall back to the in-memory chunks.
                maybeFinalizeRecording();
              }
            })();
          };

          // ── Watchdog + periodic keyframe requests (long-recording reliability)
          lastChunkTimeRef.current = Date.now();
          watchdogRef.current = setInterval(() => {
            if (mediaRecorderRef.current?.state !== "recording") return;
            const sinceLast = Date.now() - lastChunkTimeRef.current;
            if (sinceLast > RECORDER_WATCHDOG_MS) {
              console.warn(
                "[HybridRecorder] No data chunks for",
                sinceLast,
                "ms — forcing keyframe via requestData()"
              );
              setRecorderStalled(true);
              try { mediaRecorderRef.current.requestData(); } catch (e) {
                console.warn("[HybridRecorder] requestData() failed:", e);
              }
              // Give it one interval to recover; if chunks resume the flag clears.
            } else if (recorderStalled) {
              setRecorderStalled(false);
            }
          }, 3000);
          keyframeIntervalRef.current = setInterval(() => {
            if (mediaRecorderRef.current?.state !== "recording") return;
            try { mediaRecorderRef.current.requestData(); } catch {
              // Non-fatal — the watchdog will catch a real stall.
            }
          }, KEYFRAME_INTERVAL_MS);

          mr.start(100);
          const videoStartedAtMs = Date.now();
          recordingStartTimeRef.current = videoStartedAtMs;
          void nativeBridge.beginCapture(videoStartedAtMs).catch((error) => {
            console.error("[HybridRecorder] Cursor tracker failed to start with video:", error);
          });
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
            audio: {
              ...(micDeviceId ? { deviceId: micDeviceId } : {}),
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: false,
              sampleRate: captureProfile.audioSampleRate,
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

      // Match canvas track creation to the actual MediaRecorder start, after
      // system audio or microphone acquisition has finished.
      const canvasVideoTrack = setupCanvasPipeline(currentStream);
      if (!canvasVideoTrack) {
        console.warn("[HybridRecorder] Canvas pipeline unavailable; video will not be recorded");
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

      // Record screen and camera independently (separate tracks).
      const mr = new MediaRecorder(combinedStream, {
        mimeType: recordingMimeType,
        videoBitsPerSecond: captureProfile.videoBitrate,
        audioBitsPerSecond: captureProfile.audioBitrate,
      });

      mr.ondataavailable = (e) => {
        if (e.data.size <= 0) return;
        lastChunkTimeRef.current = Date.now();
        totalChunkBytesRef.current += e.data.size;
        screenChunksRef.current.push(e.data);
        setFileSizeBytes(totalChunkBytesRef.current);

        // Cap in-memory chunks for long browser recordings. The browser path
        // can't stream to disk, so once we're over the cap we drop the oldest
        // chunks. This truncates the head of very long recordings — the lesser
        // evil vs OOM. The native path doesn't have this problem (chunks go
        // straight to disk via appendBlobChunk).
        if (totalChunkBytesRef.current > BROWSER_CHUNK_CAP_BYTES) {
          let droppedBytes = 0;
          while (
            screenChunksRef.current.length > 1 &&
            totalChunkBytesRef.current - droppedBytes > BROWSER_CHUNK_CAP_BYTES
          ) {
            const oldest = screenChunksRef.current.shift();
            if (oldest) droppedBytes += oldest.size;
          }
          if (droppedBytes > 0) {
            totalChunkBytesRef.current -= droppedBytes;
            console.warn(
              "[HybridRecorder] Browser chunk cap exceeded — dropped",
              droppedBytes,
              "bytes of oldest chunks to bound memory"
            );
          }
        }
      };
      mr.onerror = (ev) => {
        const err = (ev as unknown as { error?: Error }).error;
        console.error("[HybridRecorder] MediaRecorder error (browser):", err?.message ?? err);
        setRecorderStalled(true);
      };

      mr.onstop = () => {
        stopDurationSecsRef.current = (Date.now() - recordingStartTimeRef.current) / 1000;
        screenRecorderDoneRef.current = true;
        stopAudioMeter();
        if (watchdogRef.current) { clearInterval(watchdogRef.current); watchdogRef.current = null; }
        if (keyframeIntervalRef.current) { clearInterval(keyframeIntervalRef.current); keyframeIntervalRef.current = null; }
        setRecorderStalled(false);
        console.log("[HybridRecorder] MediaRecorder stopped — finalizing");
        maybeFinalizeRecording();
      };

      // Watchdog + periodic keyframe requests (same as native path).
      lastChunkTimeRef.current = Date.now();
      watchdogRef.current = setInterval(() => {
        if (mediaRecorderRef.current?.state !== "recording") return;
        const sinceLast = Date.now() - lastChunkTimeRef.current;
        if (sinceLast > RECORDER_WATCHDOG_MS) {
          console.warn(
            "[HybridRecorder] No data chunks for", sinceLast, "ms — forcing keyframe"
          );
          setRecorderStalled(true);
          try { mediaRecorderRef.current.requestData(); } catch (e) {
            console.warn("[HybridRecorder] requestData() failed:", e);
          }
        } else if (recorderStalled) {
          setRecorderStalled(false);
        }
      }, 3000);
      keyframeIntervalRef.current = setInterval(() => {
        if (mediaRecorderRef.current?.state !== "recording") return;
        try { mediaRecorderRef.current.requestData(); } catch { /* non-fatal */ }
      }, KEYFRAME_INTERVAL_MS);

      mr.start(100); // timeslice 100ms
      recordingStartTimeRef.current = Date.now();
      startBrowserCursorTracking(screenTrack);
      console.log("[HybridRecorder] Cursor tracker started with video (browser DOM)");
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
  }, [clearProcessingTimeout, finalizeBackgroundArtifacts, isNative, captureSettings, captureProfile, recordingMimeType, micDeviceId, shouldRequestMicTrack, isMicCaptureEnabled, screenStream, screenTrack, regionBounds, startAudioMeter, startBrowserCursorTracking, externalWebcamStream, maybeFinalizeRecording, setupCanvasPipeline]);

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
    console.log("[Transition] Recording finished:", ((perfStop - recordingStartTimeRef.current) / 1000).toFixed(1), "s duration");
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
    browserCursorCleanupRef.current?.();
    browserCursorCleanupRef.current = null;
    // Stop the watchdog + keyframe intervals here too — mr.onstop clears
    // them on the happy path, but the fallback branches below may not fire
    // onstop, so we clear defensively to avoid orphan intervals.
    if (watchdogRef.current) { clearInterval(watchdogRef.current); watchdogRef.current = null; }
    if (keyframeIntervalRef.current) { clearInterval(keyframeIntervalRef.current); keyframeIntervalRef.current = null; }
    if (liveSampleFlushRef.current) { clearInterval(liveSampleFlushRef.current); liveSampleFlushRef.current = null; }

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

  // ── Auto-stop + file-size estimate (long-recording safeguards) ─────────────
  // Watches the elapsed timer + byte counter and:
  //   • extrapolates a projected final size (shown in the UI)
  //   • fires a "near limit" warning when within 60s or 5% of a configured limit
  //   • auto-stops the recording when a limit is reached
  // The check runs on every elapsed tick (1Hz) — cheap, and avoids stale
  // closures around stopRecording.

  useEffect(() => {
    if (recordingState !== "recording") return;

    // Projected final size: extrapolate the current byte rate to either the
    // configured duration limit or a 1-hour horizon (whichever is set). The
    // number is only meaningful once we have a few seconds of data.
    const elapsed = elapsedSeconds;
    const bytesNow = totalChunkBytesRef.current;
    if (elapsed >= 3 && bytesNow > 0) {
      const bytesPerSec = bytesNow / elapsed;
      const horizonSecs = maxDurationSecs > 0 ? maxDurationSecs : 3600;
      setEstimatedTotalBytes(Math.round(bytesPerSec * horizonSecs));
    }

    // Near-limit warning.
    let nearLimit = false;
    if (maxDurationSecs > 0) {
      const remaining = maxDurationSecs - elapsed;
      if (remaining <= 60) nearLimit = true;
    }
    if (maxFileBytes > 0) {
      const remaining = maxFileBytes - bytesNow;
      if (remaining <= maxFileBytes * 0.05) nearLimit = true;
    }
    setAutoStopWarning(nearLimit);

    // Hard limit → auto-stop.
    if (autoStopFiredRef.current) return;
    let reason: string | null = null;
    if (maxDurationSecs > 0 && elapsed >= maxDurationSecs) {
      reason = `Auto-stopped: reached ${Math.round(maxDurationSecs / 60)} min limit`;
    } else if (maxFileBytes > 0 && bytesNow >= maxFileBytes) {
      reason = `Auto-stopped: reached file size limit`;
    }
    if (reason) {
      autoStopFiredRef.current = true;
      setAutoStopReason(reason);
      console.warn("[HybridRecorder] " + reason);
      void stopRecording();
    }
  }, [elapsedSeconds, recordingState, maxDurationSecs, maxFileBytes, stopRecording]);

  // ── Disk-space check (native only) ─────────────────────────────────────────
  // Runs once on mount and refreshes when entering source-selection. Warns the
  // UI via `diskLow` if the recordings volume has < 5 GB free — a long
  // recording at 6 Mbps eats ~2.7 GB/hour, so 5 GB is the floor for a safe
  // 30+ minute session.

  useEffect(() => {
    if (!isNative) return;
    let cancelled = false;
    void (async () => {
      const info = await nativeBridge.getDiskInfo();
      if (cancelled || !info) return;
      setDiskFreeBytes(info.freeBytes);
      setDiskLow(info.freeBytes < 5 * 1024 * 1024 * 1024);
    })();
    return () => { cancelled = true; };
  }, [isNative]);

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
    if (watchdogRef.current) { clearInterval(watchdogRef.current); watchdogRef.current = null; }
    if (keyframeIntervalRef.current) { clearInterval(keyframeIntervalRef.current); keyframeIntervalRef.current = null; }
    if (liveSampleFlushRef.current) { clearInterval(liveSampleFlushRef.current); liveSampleFlushRef.current = null; }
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
    setNativeSessionId(null);
    setLiveSampleCount(0);
    setRegionBounds(null);
    setSourceSegments([]);
    setCurrentSourceName("");
    setEstimatedTotalBytes(0);
    setAutoStopWarning(false);
    setAutoStopReason(null);
    setRecorderStalled(false);
    totalChunkBytesRef.current = 0;
    lastChunkTimeRef.current = 0;
    autoStopFiredRef.current = false;
    nativeStreamSessionIdRef.current = null;
    liveSampleAccumRef.current = 0;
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
      browserCursorCleanupRef.current?.();
      browserCursorCleanupRef.current = null;
      if (audioRafRef.current) cancelAnimationFrame(audioRafRef.current);
      if (watchdogRef.current) clearInterval(watchdogRef.current);
      if (keyframeIntervalRef.current) clearInterval(keyframeIntervalRef.current);
      if (liveSampleFlushRef.current) clearInterval(liveSampleFlushRef.current);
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
    nativeSessionId,
    liveSampleCount,
    isNative,
    captureMode,
    capabilities,
    features,
    supportsCursorSuppression,

    /**
     * The settings actually in force, fully resolved — no `"auto"` left. The UI
     * reads its summary from here so it can never drift from the encoder.
     */
    captureProfile,
    captureSource: captureSourceInfo,

    // Long-recording safeguards
    diskFreeBytes,
    diskLow,
    estimatedTotalBytes,
    autoStopWarning,
    autoStopReason,
    recorderStalled,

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


