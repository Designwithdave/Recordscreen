import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import {
  LAYOUT_TRANSITION_SECS,
  layoutFrameFor,
  layoutMotionEase,
  type CameraLayoutKind,
} from "@/lib/cameraLayouts";
import { roundnessForBubbleShape, useRecordingLayoutStore } from "@/state/recordingLayoutStore";
import { bubbleCssRadius, normalizeCameraStyle, styledBubble } from "@/lib/cameraStyle";
import { CircleIcon, ComputerIcon, ComputerScreenShareIcon } from "hugeicons-react";
import CutoutCameraCanvas from "./CutoutCameraCanvas";

interface PreviewWindowProps {
  isWebcamOn: boolean;
  screenStream?: MediaStream | null;
  webcamStream?: MediaStream | null;
  className?: string;
  padding?: number;
  isRecording?: boolean;
  isPaused?: boolean;
  timer?: string;
  sessionState?: "idle" | "preparing" | "recording" | "paused" | "stopping";
  liveSampleCount?: number;
  studio?: boolean;
  /**
   * Camera layout picked in the recorder. When set (studio preview with the
   * camera on), the live preview arranges the screen and camera the way the
   * editor and export will, using the same geometry.
   */
  cameraLayout?: CameraLayoutKind;
  /**
   * The screen alone, without a camera bubble drawn in. The layout preview
   * uses it, since `screenStream` may be the composited recording stream.
   */
  rawScreenStream?: MediaStream | null;
}

const VideoStream = ({
  stream,
  className,
  onAspect,
}: {
  stream: MediaStream | null | undefined;
  className?: string;
  /** Reports the stream's width / height once known. */
  onAspect?: (aspect: number) => void;
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (stream) {
      video.srcObject = stream;
      video.play().catch(() => {});
      return;
    }
    video.srcObject = null;
  }, [stream]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted
      className={className}
      onLoadedMetadata={(event) => {
        const v = event.currentTarget;
        if (onAspect && v.videoWidth > 0 && v.videoHeight > 0) onAspect(v.videoWidth / v.videoHeight);
      }}
      onResize={(event) => {
        const v = event.currentTarget;
        if (onAspect && v.videoWidth > 0 && v.videoHeight > 0) onAspect(v.videoWidth / v.videoHeight);
      }}
    />
  );
};

/** Ease used for layout changes in the live preview (matches the editor's 0.5 s). */
/**
 * The editor's spring (`layoutMotionEase`) sampled into a CSS `linear()` curve,
 * so the live preview moves exactly like the editor and the export. Opacity
 * uses the shorter fade the editor uses.
 */
const LAYOUT_SPRING_CSS = `linear(${Array.from({ length: 25 }, (_, i) => {
  const t = i / 24;
  return `${layoutMotionEase(t).toFixed(4)} ${(t * 100).toFixed(1)}%`;
}).join(", ")})`;
const LAYOUT_MS = Math.round(LAYOUT_TRANSITION_SECS * 1000);
const LAYOUT_FADE_MS = Math.round(LAYOUT_MS * 0.55);
const LAYOUT_TRANSITION = ["left", "top", "width", "height", "border-radius"]
  .map((prop) => `${prop} ${LAYOUT_MS}ms ${LAYOUT_SPRING_CSS}`)
  .concat(`opacity ${LAYOUT_FADE_MS}ms cubic-bezier(0.45,0,0.55,1)`)
  .join(", ");

/**
 * Live preview of a camera layout: the screen and the camera placed by the
 * same `layoutFrameFor` geometry the editor and export use, so what you see
 * while recording is what the video will look like. CSS transitions animate
 * a switch.
 */
function LiveLayoutStage({
  layout,
  screenStream,
  webcamStream,
}: {
  layout: CameraLayoutKind;
  screenStream: MediaStream | null | undefined;
  webcamStream: MediaStream | null | undefined;
}) {
  const bubbleShape = useRecordingLayoutStore((state) => state.bubbleShape);
  const [cameraAspect, setCameraAspect] = useState(16 / 9);
  const stageRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [screenAspect, setScreenAspect] = useState(16 / 9);
  const cameraPanelRef = useRef<HTMLDivElement>(null);
  const [cutoutReady, setCutoutReady] = useState(false);

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const measure = () => setSize({ width: element.offsetWidth, height: element.offsetHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const W = size.width;
  const H = size.height;
  let screenBox = { left: 0, top: 0, width: W, height: H, radius: 0, opacity: 1 };
  let cameraBox = { left: 0, top: 0, width: 0, height: 0, radius: 0, opacity: 0 };
  let bubbleCss: string | null = null;

  if (W > 0 && H > 0) {
    // The screen fills the preview (contain); the bubble sits where the
    // overlay bubble always has: bottom-right, 16% of the width.
    const cardW = Math.min(W, H * screenAspect);
    const cardH = cardW / screenAspect;
    const card = { x: (W - cardW) / 2, y: (H - cardH) / 2, width: cardW, height: cardH };
    const bubbleSize = W * 0.16;
    const slot = { x: W * 0.95 - bubbleSize, y: H * 0.95 - bubbleSize, width: bubbleSize, height: bubbleSize };
    // The bubble in the shape picked in the Camera menu (same helper as the
    // editor and export), keeping its bottom-right gaps.
    const styled = styledBubble(
      slot,
      { x: 0, y: 0, width: W, height: H },
      normalizeCameraStyle({ shape: bubbleShape, roundness: roundnessForBubbleShape(bubbleShape) }),
      1,
      cameraAspect
    );
    bubbleCss = bubbleCssRadius(styled);
    const frame = layoutFrameFor(layout, {
      sceneWidth: W,
      sceneHeight: H,
      card,
      cardRadius: Math.min(W, H) * 0.025,
      bubble: styled.rect,
      bubbleRadius: styled.radius,
      hasCamera: true,
    });
    const scaled = frame.screen.scale < 0.999;
    screenBox = {
      left: card.x * frame.screen.scale + frame.screen.tx,
      top: card.y * frame.screen.scale + frame.screen.ty,
      width: card.width * frame.screen.scale,
      height: card.height * frame.screen.scale,
      radius: scaled ? Math.min(W, H) * 0.025 : 0,
      opacity: frame.screen.opacity,
    };
    cameraBox = {
      left: frame.camera.rect.x,
      top: frame.camera.rect.y,
      width: frame.camera.rect.width,
      height: frame.camera.rect.height,
      radius: frame.camera.radius,
      opacity: frame.camera.opacity,
    };
  }

  const isBubble = layout === "overlay" || layout === "screen-only";
  const isCutout = layout === "camera-cutout";
  // Bubble layouts use the shape's own (elliptical) corners; panels use the
  // layout's radius. CSS animates between the two.
  const cameraRadiusCss = isBubble && bubbleCss ? bubbleCss : `${cameraBox.radius}px`;
  return (
    <div ref={stageRef} className="absolute inset-0" data-camera-layout={layout}>
      <div
        className="absolute overflow-hidden"
        style={{
          left: screenBox.left,
          top: screenBox.top,
          width: screenBox.width,
          height: screenBox.height,
          borderRadius: screenBox.radius,
          opacity: screenBox.opacity,
          transition: LAYOUT_TRANSITION,
          boxShadow: screenBox.radius > 0 ? "0 10px 30px rgba(0,0,0,0.35)" : undefined,
        }}
        data-layout-part="screen"
      >
        <VideoStream stream={screenStream} className="h-full w-full object-contain" onAspect={setScreenAspect} />
      </div>
      <div
        className="absolute select-none"
        style={{
          left: cameraBox.left,
          top: cameraBox.top,
          width: cameraBox.width,
          height: cameraBox.height,
          opacity: cameraBox.opacity,
          transition: LAYOUT_TRANSITION,
          pointerEvents: "none",
        }}
        data-layout-part="camera"
      >
        <div
          ref={cameraPanelRef}
          className={cn(
            "absolute inset-0 overflow-hidden shadow-xl shadow-black/50",
            isBubble ? "border-[3px] border-white" : "border border-white/15"
          )}
          style={{
            borderRadius: cameraRadiusCss,
            transition: `${LAYOUT_TRANSITION}, opacity 0.3s ease`,
            // Camera cutout: the panel steps aside once the cut-out person is drawn.
            opacity: isCutout && cutoutReady ? 0 : 1,
          }}
        >
          {webcamStream ? (
            <VideoStream stream={webcamStream} className="h-full w-full object-cover" onAspect={setCameraAspect} />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-zinc-800 text-xs text-muted-foreground/40">
              No cam
            </div>
          )}
        </div>
        {isCutout && webcamStream ? (
          <CutoutCameraCanvas
            sourceRef={cameraPanelRef}
            width={cameraBox.width}
            height={cameraBox.height}
            mirrored={false}
            active
            onReady={setCutoutReady}
            style={{ opacity: cutoutReady ? 1 : 0, transition: "opacity 0.3s ease" }}
          />
        ) : null}
      </div>
    </div>
  );
}

const PreviewWindow = ({
  isWebcamOn,
  screenStream,
  webcamStream,
  className,
  padding = 0,
  isRecording = false,
  isPaused = false,
  timer,
  sessionState = "idle",
  liveSampleCount,
  studio = false,
  cameraLayout,
  rawScreenStream,
}: PreviewWindowProps) => {
  const fallbackBubbleShape = useRecordingLayoutStore((state) => state.bubbleShape);
  const showLayout = studio && isWebcamOn && !!cameraLayout && !!screenStream;
  // The studio passes "preparing" while idle with a source picked, so only
  // a real take shows the REC badge there.
  const showLiveChrome = studio
    ? isRecording || isPaused
    : isRecording || isPaused || sessionState === "preparing" || sessionState === "stopping";
  return (
    <div className="relative flex items-center justify-center" style={{ padding, background: "transparent" }}>
      <div className="preview-workspace relative w-full" style={{ background: "transparent" }}>
        <div
          className={cn(
            "preview-content relative overflow-hidden rounded",
            className
          )}
          style={{
            width: "100%",
            maxWidth: "100%",
            aspectRatio: "16 / 9",
            background: studio ? "#1F1F1D" : "linear-gradient(145deg, #0f0d22 0%, #09071a 50%, #060412 100%)",
            border: studio ? "0" : "1px solid rgba(139,92,246,0.18)",
            boxShadow: studio ? "0 18px 48px rgba(0,0,0,0.32)" : "none",
          }}
        >
          {studio && showLiveChrome ? (
            <div className="studio-rec-badge" role="status">
              <span className="studio-record-dot" />
              {isPaused ? "PAUSED" : "REC"}
            </div>
          ) : showLiveChrome ? (
            <div className="absolute left-4 right-4 top-4 z-20 flex items-center justify-between rounded-2xl border border-border/10 bg-background/45 px-3 py-2 backdrop-blur-md">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.28em] text-foreground/80">
                <span className={cn(
                  "h-2.5 w-2.5 rounded-full",
                  isPaused ? "bg-amber-400" : sessionState === "preparing" ? "bg-sky-400" : "bg-red-500 animate-pulse"
                )} />
                {isPaused ? "Paused" : sessionState === "preparing" ? "Preparing" : "Recording"}
              </div>
              <div className="flex items-center gap-3 text-sm text-foreground">
                <span className="font-mono tabular-nums">{timer ?? "00:00:00"}</span>
                {typeof liveSampleCount === "number" ? (
                  <span className="hidden sm:inline text-xs text-foreground/45">{liveSampleCount.toLocaleString()} samples</span>
                ) : null}
                <span className="inline-flex items-center gap-1 rounded-full border border-red-500/20 bg-red-500/10 px-2 py-1 text-[11px] font-semibold text-red-200">
                  <CircleIcon className="h-2.5 w-2.5 fill-current" />
                  REC
                </span>
              </div>
            </div>
          ) : null}

          <div
            className={cn("absolute inset-0 transition-opacity duration-500", studio && "studio-preview-glow")}
            style={{
              background:
                "radial-gradient(ellipse at 50% 50%, rgba(139,92,246,0.08) 0%, rgba(99,60,220,0.04) 35%, transparent 70%)",
              opacity: showLiveChrome ? 0.28 : screenStream ? 0.2 : 1,
            }}
          />

          {showLayout && cameraLayout ? (
            <LiveLayoutStage layout={cameraLayout} screenStream={rawScreenStream ?? screenStream} webcamStream={webcamStream} />
          ) : null}

          {!showLayout && <div
            className="absolute inset-0 right-0 transition-all duration-500"
          >
            {screenStream ? (
              <VideoStream stream={screenStream} className="h-full w-full object-contain" />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <div
                  className="absolute inset-0 opacity-[0.025]"
                  style={{
                    backgroundImage:
                      "linear-gradient(rgba(255,255,255,0.8) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.8) 1px, transparent 1px)",
                    backgroundSize: "48px 48px",
                  }}
                />
                <div className="absolute inset-0" style={{ background: "radial-gradient(ellipse at 50% 50%, rgba(139,92,246,0.12) 0%, rgba(99,60,220,0.06) 35%, transparent 65%)" }} />
                <div className="relative flex flex-col items-center gap-5 px-8 text-center">
                  <div className="relative">
                    <div
                      className="absolute inset-0 scale-150 rounded-2xl blur-xl"
                      style={{ background: "radial-gradient(circle, rgba(139,92,246,0.3) 0%, transparent 70%)" }}
                    />
                    <div
                      className="relative flex h-20 w-20 items-center justify-center rounded-2xl"
                      style={{
                        background:
                          "linear-gradient(135deg, rgba(139,92,246,0.2) 0%, rgba(99,60,220,0.12) 50%, rgba(59,130,246,0.1) 100%)",
                        border: "1px solid rgba(139,92,246,0.3)",
                        boxShadow: "0 8px 32px rgba(139,92,246,0.18), inset 0 1px 0 rgba(255,255,255,0.08)",
                      }}
                    >
                      <ComputerIcon className="h-9 w-9 text-lime-400/70" />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="text-sm font-semibold text-foreground/50">No preview yet</p>
                    <p className="max-w-[180px] text-xs leading-relaxed text-muted-foreground/35">
                      Select a screen source to see a live preview here.
                    </p>
                  </div>

                  <div
                    className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs text-lime-400/40"
                    style={{
                      borderColor: "rgba(139,92,246,0.12)",
                      background: "rgba(139,92,246,0.05)",
                    }}
                  >
                    <ComputerScreenShareIcon className="h-3 w-3" />
                    <span>Choose a source below</span>
                  </div>
                </div>
              </div>
            )}
          </div>}

          {!showLayout && isWebcamOn && (
            <div
              className={cn(
                "absolute overflow-hidden select-none",
                studio
                  ? cn(
                      "studio-camera-bubble bottom-[5%] right-[5%] w-[16%] aspect-square border-[3px] border-white shadow-xl shadow-black/50",
                      fallbackBubbleShape === "circle" ? "rounded-full" : "rounded-[12%]"
                    )
                  : "bottom-4 right-4 h-28 w-28 rounded-full border-2 border-border/20 shadow-xl shadow-black/50"
              )}
            >
              {webcamStream ? (
                <VideoStream stream={webcamStream} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-zinc-800 text-xs text-muted-foreground/40">
                  No cam
                </div>
              )}
            </div>
          )}

          <div className={cn(
            "absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/30 to-transparent pointer-events-none transition-opacity duration-300",
            showLiveChrome && "from-red-950/45"
          )} />
        </div>
      </div>
    </div>
  );
};

export default PreviewWindow;
