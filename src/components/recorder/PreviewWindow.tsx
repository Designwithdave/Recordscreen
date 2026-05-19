import React, { useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { cn } from "@/lib/utils";
import { Monitor, ScreenShare } from "lucide-react";

interface PreviewWindowProps {
  isWebcamOn: boolean;
  webcamPosition: "corner" | "side" | "pip";
  isRecording?: boolean;
  isPaused?: boolean;
  timer?: string;
  screenStream?: MediaStream | null;
  webcamStream?: MediaStream | null;
  className?: string;
  padding?: number;
}

const VideoStream = ({
  stream,
  className,
}: {
  stream: MediaStream | null | undefined;
  className?: string;
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (stream) {
      video.srcObject = stream;
      video.play().catch(() => {});
    } else {
      video.srcObject = null;
    }
  }, [stream]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted
      className={className}
    />
  );
};

const PreviewWindow = ({
  isWebcamOn,
  webcamPosition,
  isRecording = false,
  isPaused = false,
  timer = "00:00:00",
  screenStream,
  webcamStream,
  className,
  padding = 0,
}: PreviewWindowProps) => {
  return (
    /* Preview canvas — padding lives here as outer spacing, background is transparent */
    <div
      className="relative flex justify-center items-center"
      style={{ padding, background: "transparent" }}
    >
      {/* Background layer — isolated so padding area stays invisible */}
      <div className="preview-workspace relative w-full rounded-[20px]" style={{ background: "transparent" }}>
        {/* Ambient glow around preview */}
        <div
          className="absolute -inset-6 rounded-3xl pointer-events-none"
          style={{
            background: isRecording && !isPaused
              ? "radial-gradient(ellipse at 50% 50%, rgba(239,68,68,0.14) 0%, rgba(239,68,68,0.04) 50%, transparent 75%)"
              : "radial-gradient(ellipse at 50% 50%, rgba(139,92,246,0.12) 0%, rgba(99,60,220,0.05) 50%, transparent 75%)",
            transition: "background 0.6s ease",
            filter: "blur(12px)",
          }}
        />
        {/* Outer ring glow */}
        <div
          className="absolute -inset-2 rounded-3xl pointer-events-none"
          style={{
            background: isRecording && !isPaused
              ? "radial-gradient(ellipse at 50% 100%, rgba(239,68,68,0.1) 0%, transparent 60%)"
              : "radial-gradient(ellipse at 50% 100%, rgba(139,92,246,0.08) 0%, transparent 60%)",
            transition: "background 0.6s ease",
          }}
        />
        {/* Preview card — zoom-layer uses max-width/max-height so padding is respected */}
        <div
          className={cn(
            "preview-content relative rounded-2xl overflow-hidden shadow-2xl",
            isRecording && !isPaused && "ring-1 ring-red-500/30",
            isPaused && "ring-1 ring-orange-400/30",
            className
          )}
          style={{
            /* Let the container control size; do NOT force w-full h-full */
            width: "100%",
            maxWidth: "100%",
            aspectRatio: "16 / 9",
            height: "auto",
            background: "linear-gradient(145deg, #0f0d22 0%, #0a0812 100%)",
            border: isRecording && !isPaused
              ? "1px solid rgba(239,68,68,0.25)"
              : "1px solid rgba(139,92,246,0.18)",
            boxShadow: isRecording
              ? "0 0 0 1px rgba(239,68,68,0.08), 0 40px 80px rgba(0,0,0,0.65), inset 0 1px 0 rgba(255,255,255,0.04)"
              : "0 40px 80px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.04)",
            transition: "border-color 0.4s ease, box-shadow 0.4s ease",
          }}
        >
        {/* Screen content — fills the card, not the outer canvas */}
        <div
          className={cn(
            "absolute inset-0 transition-all duration-500",
            isWebcamOn && webcamPosition === "side" ? "right-[33%]" : "right-0"
          )}
        >
        {screenStream ? (
          <VideoStream
            stream={screenStream}
            className="w-full h-full object-contain"
          />
        ) : (
          <div
            className="w-full h-full flex items-center justify-center"
            style={{
              background: "linear-gradient(145deg, #0f0d22 0%, #09071a 50%, #060412 100%)",
            }}
          >
            {/* Subtle grid */}
            <div
              className="absolute inset-0 opacity-[0.025]"
              style={{
                backgroundImage:
                  "linear-gradient(rgba(255,255,255,0.8) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.8) 1px, transparent 1px)",
                backgroundSize: "48px 48px",
              }}
            />
            {/* Center radial gradient glow */}
            <div
              className="absolute inset-0"
              style={{
                background: "radial-gradient(ellipse at 50% 50%, rgba(139,92,246,0.12) 0%, rgba(99,60,220,0.06) 35%, transparent 65%)",
              }}
            />
            {/* Bottom soft gradient */}
            <div
              className="absolute inset-x-0 bottom-0 h-40"
              style={{
                background: "linear-gradient(to top, rgba(139,92,246,0.05), transparent)",
              }}
            />
            <div className="relative flex flex-col items-center gap-5 text-center px-8">
              {/* Icon with layered glow */}
              <div className="relative">
                <div
                  className="absolute inset-0 rounded-2xl blur-xl scale-150"
                  style={{ background: "radial-gradient(circle, rgba(139,92,246,0.3) 0%, transparent 70%)" }}
                />
                <div
                  className="relative h-20 w-20 rounded-2xl flex items-center justify-center"
                  style={{
                    background: "linear-gradient(135deg, rgba(139,92,246,0.2) 0%, rgba(99,60,220,0.12) 50%, rgba(59,130,246,0.1) 100%)",
                    border: "1px solid rgba(139,92,246,0.3)",
                    boxShadow: "0 8px 32px rgba(139,92,246,0.18), inset 0 1px 0 rgba(255,255,255,0.08)",
                  }}
                >
                  <Monitor className="h-9 w-9 text-violet-400/70" />
                </div>
              </div>
              <div className="space-y-2">
                <p className="text-sm font-semibold text-foreground/50">
                  {isRecording ? "Connecting…" : "No preview yet"}
                </p>
                <p className="text-xs text-muted-foreground/35 max-w-[180px] leading-relaxed">
                  {isRecording ? "" : "Select a screen source to see a live preview here"}
                </p>
              </div>
              {!isRecording && (
                <div
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs text-violet-400/40"
                  style={{
                    border: "1px solid rgba(139,92,246,0.12)",
                    background: "rgba(139,92,246,0.05)",
                  }}
                >
                  <ScreenShare className="h-3 w-3" />
                  <span>Choose a source below</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Side webcam panel */}
      {isWebcamOn && webcamPosition === "side" && (
        <div className="absolute right-0 top-0 w-[33%] h-full bg-zinc-900 border-l border-white/5 overflow-hidden">
          {webcamStream ? (
            <VideoStream stream={webcamStream} className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-muted-foreground text-xs opacity-40">
              No camera
            </div>
          )}
          <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/40 to-transparent" />
        </div>
      )}

      {/* Corner / PIP webcam */}
      {isWebcamOn && webcamPosition !== "side" && (
        <motion.div
          drag
          dragConstraints={{ left: 0, right: 280, top: 0, bottom: 180 }}
          dragElastic={0.1}
          whileDrag={{ scale: 1.05, cursor: "grabbing" }}
          className={cn(
            "absolute overflow-hidden cursor-grab select-none",
            webcamPosition === "corner"
              ? "bottom-4 right-4 w-28 h-28 rounded-full border-2 border-white/20 shadow-xl shadow-black/50"
              : "top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-44 h-44 rounded-full border-2 border-primary/40 shadow-2xl shadow-primary/20"
          )}
        >
          {webcamStream ? (
            <VideoStream stream={webcamStream} className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full bg-zinc-800 flex items-center justify-center text-xs text-muted-foreground opacity-40">
              No cam
            </div>
          )}
        </motion.div>
      )}

      {/* Recording overlay indicator */}
      <AnimatePresence>
        {isRecording && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute top-3 left-3 flex items-center gap-2 px-2.5 py-1 rounded-full bg-black/60 border border-white/10 backdrop-blur-sm"
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                isPaused ? "bg-orange-400" : "bg-red-500 animate-pulse"
              )}
            />
            <span className="text-white text-[11px] font-mono font-medium tracking-wider">
              {timer}
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Paused overlay */}
      <AnimatePresence>
        {isPaused && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center"
          >
            <div className="px-5 py-2.5 rounded-2xl bg-orange-400/10 border border-orange-400/20 text-orange-400 text-sm font-semibold tracking-wide">
              ⏸ Paused
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom gradient */}
      <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/30 to-transparent pointer-events-none" />
    </div>
    </div>
    </div>
  );
};

export default PreviewWindow;

