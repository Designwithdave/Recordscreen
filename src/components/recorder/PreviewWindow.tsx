import React, { useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { cn } from "@/lib/utils";
import { Monitor } from "lucide-react";

interface PreviewWindowProps {
  isWebcamOn: boolean;
  webcamPosition: "corner" | "side" | "pip";
  isRecording?: boolean;
  isPaused?: boolean;
  timer?: string;
  screenStream?: MediaStream | null;
  webcamStream?: MediaStream | null;
  className?: string;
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
}: PreviewWindowProps) => {
  return (
    <div
      className={cn(
        "relative w-full aspect-video rounded-2xl overflow-hidden border border-border/40 shadow-2xl bg-black",
        isRecording && !isPaused && "ring-2 ring-red-500/40 shadow-red-500/10",
        isPaused && "ring-2 ring-orange-400/40 shadow-orange-400/10",
        className
      )}
      style={{
        boxShadow: isRecording
          ? "0 0 0 1px rgba(239,68,68,0.2), 0 32px 64px rgba(0,0,0,0.4)"
          : "0 32px 64px rgba(0,0,0,0.3)",
      }}
    >
      {/* Screen content */}
      <div
        className={cn(
          "absolute inset-0 transition-all duration-500",
          isWebcamOn && webcamPosition === "side" ? "right-[33%]" : "right-0"
        )}
      >
        {screenStream ? (
          <VideoStream
            stream={screenStream}
            className="w-full h-full object-contain bg-black"
          />
        ) : (
          <div className="w-full h-full bg-zinc-900 flex items-center justify-center">
            <div className="flex flex-col items-center gap-3 text-muted-foreground">
              <Monitor className="h-10 w-10 opacity-20" />
              <p className="text-sm opacity-40">
                {isRecording ? "Connecting…" : "Select a screen below to preview"}
              </p>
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
  );
};

export default PreviewWindow;

