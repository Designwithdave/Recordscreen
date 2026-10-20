import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { CircleIcon, ComputerIcon, ComputerScreenShareIcon } from "hugeicons-react";
import RecordingCursorOverlay, {
  type RecordingCursorOverlayConfig,
} from "@/components/recorder/preview/RecordingCursorOverlay";

interface PreviewWindowProps {
  isWebcamOn: boolean;
  webcamPosition: "corner" | "side" | "pip";
  screenStream?: MediaStream | null;
  webcamStream?: MediaStream | null;
  className?: string;
  padding?: number;
  isRecording?: boolean;
  isPaused?: boolean;
  timer?: string;
  sessionState?: "idle" | "preparing" | "recording" | "paused" | "stopping";
  liveSampleCount?: number;
  /**
   * Cursor appearance for the preview-only overlay.
   *
   * The recorded stream carries no cursor — that is what makes its appearance
   * editable after the fact — so the pointer the user watches while recording is
   * drawn here, on top, and never reaches the file.
   */
  cursorOverlay?: RecordingCursorOverlayConfig | null;
  /** Cursor pack artwork for that overlay. */
  cursorSvg?: string | null;
}

const VideoStream = ({
  stream,
  videoRef,
  className,
}: {
  stream: MediaStream | null | undefined;
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  className?: string;
}) => {
  const localRef = useRef<HTMLVideoElement>(null);

  // Expose whichever element actually rendered, so the cursor overlay can read
  // `videoWidth`/`videoHeight` to resolve `object-contain` letterboxing.
  const ref = videoRef ?? localRef;

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (stream) {
      video.srcObject = stream;
      video.play().catch(() => {});
      return;
    }
    video.srcObject = null;
  }, [stream, ref]);

  return <video ref={ref} autoPlay playsInline muted className={className} />;
};

const PreviewWindow = ({
  isWebcamOn,
  webcamPosition,
  screenStream,
  webcamStream,
  className,
  padding = 0,
  isRecording = false,
  isPaused = false,
  timer,
  sessionState = "idle",
  liveSampleCount,
  cursorOverlay = null,
  cursorSvg = null,
}: PreviewWindowProps) => {
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const showLiveChrome = isRecording || isPaused || sessionState === "preparing" || sessionState === "stopping";
  return (
    <div className="relative flex items-center justify-center" style={{ padding, background: "transparent" }}>
      <div className="preview-workspace relative w-full" style={{ background: "transparent" }}>
        <div
          className={cn(
            "preview-content relative overflow-hidden rounded-xl shadow-2xl",
            className
          )}
          style={{
            width: "100%",
            maxWidth: "100%",
            aspectRatio: "16 / 9",
            background: "linear-gradient(145deg, #0f0d22 0%, #09071a 50%, #060412 100%)",
            border: "1px solid rgba(139,92,246,0.18)",
            boxShadow: "0 40px 80px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.04)",
          }}
        >
          {showLiveChrome && (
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
          )}

          <div
            className="absolute inset-0 transition-opacity duration-500"
            style={{
              background:
                "radial-gradient(ellipse at 50% 50%, rgba(139,92,246,0.08) 0%, rgba(99,60,220,0.04) 35%, transparent 70%)",
              opacity: showLiveChrome ? 0.28 : screenStream ? 0.2 : 1,
            }}
          />

          <div
            className={cn(
              "absolute inset-0 transition-all duration-500",
              isWebcamOn && webcamPosition === "side" ? "right-[33%]" : "right-0"
            )}
          >
            {screenStream ? (
              <VideoStream
                stream={screenStream}
                videoRef={screenVideoRef}
                className="h-full w-full object-contain"
              />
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
            {/* Preview-only cursor. Sits inside the screen video's own box so it
                inherits that box's geometry (including the "side" webcam
                layout's `right-[33%]`), which is what makes its letterbox
                correction line up with what the export will draw. */}
            {screenStream && cursorOverlay && (
              <RecordingCursorOverlay
                config={cursorOverlay}
                svg={cursorSvg}
                active={isRecording || isPaused}
                videoRef={screenVideoRef}
              />
            )}
          </div>

          {isWebcamOn && webcamPosition === "side" && (
            <div className="absolute right-0 top-0 h-full w-[33%] overflow-hidden border-l border-border/5 bg-card">
              {webcamStream ? (
                <VideoStream stream={webcamStream} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground/40">
                  No camera
                </div>
              )}
            </div>
          )}

          {isWebcamOn && webcamPosition !== "side" && (
            <div
              className={cn(
                "absolute overflow-hidden select-none",
                webcamPosition === "corner"
                  ? "bottom-4 right-4 h-28 w-28 rounded-full border-2 border-border/20 shadow-xl shadow-black/50"
                  : "left-1/2 top-1/2 h-44 w-44 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary/40 shadow-2xl shadow-primary/20"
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
