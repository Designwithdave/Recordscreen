import React, { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { MagicWand01Icon, Download01Icon, Delete02Icon, ArrowLeft01Icon, Clock01Icon, HardDriveIcon, CheckmarkCircle02Icon, PlayIcon, PauseIcon } from "hugeicons-react";
import { motion } from "framer-motion";

interface PostRecordingActionsProps {
  duration?: string;
  fileSize?: string;
  onEdit: () => void;
  onExport: () => void;
  onDiscard: () => void;
  onBack: () => void;
  recordedVideoUrl?: string | null;
}

const PostRecordingActions = ({
  duration = "00:00:00",
  fileSize = "0 MB",
  onEdit,
  onExport,
  onDiscard,
  onBack,
  recordedVideoUrl,
}: PostRecordingActionsProps) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (isPlaying) {
      v.pause();
      setIsPlaying(false);
    } else {
      v.play();
      setIsPlaying(true);
    }
  };

  return (
    <div
      className="flex flex-col items-center justify-center gap-6 w-full"
      style={{
        minHeight: "100dvh",
        background:
          "radial-gradient(circle at 50% 50%, rgba(120, 50, 255, 0.12) 0%, transparent 65%)",
      }}
    >
      {/* Header: icon + title + stats */}
      <motion.div
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 280, damping: 22 }}
        className="flex flex-col items-center gap-3"
      >
        <div className="h-14 w-14 rounded-full bg-green-500/10 border border-green-500/25 flex items-center justify-center shadow-lg shadow-green-500/10">
          <CheckmarkCircle02Icon className="h-7 w-7 text-green-400" />
        </div>
        <div className="text-center">
          <h2 className="text-2xl font-bold tracking-tight">Recording Complete</h2>
          <p className="text-muted-foreground text-sm mt-1">Your screen capture is ready</p>
        </div>

        {/* Stats pill */}
        <div className="flex items-center gap-4 px-5 py-2 rounded-xl bg-card/50 border border-border/40 backdrop-blur-sm">
          <div className="flex items-center gap-1.5 text-sm">
            <Clock01Icon className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="font-mono font-medium">{duration}</span>
          </div>
          <div className="h-3.5 w-px bg-border/60" />
          <div className="flex items-center gap-1.5 text-sm">
            <HardDriveIcon className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="font-medium">{fileSize}</span>
          </div>
        </div>
      </motion.div>

      {/* ── Video preview — primary focal element ── */}
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ delay: 0.08, type: "spring", stiffness: 220, damping: 26 }}
        className="relative cursor-pointer rounded-2xl overflow-hidden bg-background border border-border/8"
        style={{
          width: "clamp(500px, 65%, 900px)",
          aspectRatio: "16 / 9",
          boxShadow:
            "0 40px 100px rgba(0,0,0,0.6), 0 10px 30px rgba(0,0,0,0.35), 0 0 0 1px rgba(255,255,255,0.04)",
        }}
        onClick={togglePlay}
      >
        {recordedVideoUrl ? (
          <video
            ref={videoRef}
            src={recordedVideoUrl}
            className="w-full h-full object-contain"
            onEnded={() => setIsPlaying(false)}
          />
        ) : (
          <div className="w-full h-full bg-card flex items-center justify-center text-muted-foreground text-sm opacity-40">
            No preview available
          </div>
        )}

        {/* Bottom gradient */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent pointer-events-none" />

        {/* Play overlay */}
        {recordedVideoUrl && !isPlaying && (
          <div className="absolute inset-0 flex items-center justify-center">
            <motion.div
              whileHover={{ scale: 1.1 }}
              className="h-16 w-16 rounded-full flex items-center justify-center"
              style={{
                background: "rgba(255,255,255,0.12)",
                border: "1.5px solid rgba(255,255,255,0.22)",
                backdropFilter: "blur(10px)",
              }}
            >
              <PlayIcon className="h-7 w-7 fill-white text-foreground ml-1" />
            </motion.div>
          </div>
        )}
        {recordedVideoUrl && isPlaying && (
          <div className="absolute inset-0 flex items-center justify-center opacity-0 hover:opacity-100 transition-opacity duration-150">
            <motion.div
              className="h-16 w-16 rounded-full flex items-center justify-center"
              style={{
                background: "rgba(255,255,255,0.12)",
                border: "1.5px solid rgba(255,255,255,0.22)",
                backdropFilter: "blur(10px)",
              }}
            >
              <PauseIcon className="h-7 w-7 fill-white text-foreground" />
            </motion.div>
          </div>
        )}

        {/* File label */}
        <div className="absolute bottom-3.5 left-4 pointer-events-none">
          <span className="px-2.5 py-1 rounded-full bg-background/65 border border-border/10 text-foreground text-xs font-medium backdrop-blur-sm">
            Untitled Recording
          </span>
        </div>
      </motion.div>

      {/* ── Action buttons ── */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.18 }}
        className="flex items-center gap-3"
      >
        {/* Edit */}
        <button
          onClick={onEdit}
          className="group flex items-center gap-2.5 px-5 py-2.5 rounded-xl border border-border/50 bg-card/50 hover:border-lime-500/40 hover:bg-lime-500/8 transition-all duration-200 backdrop-blur-sm"
        >
          <div className="h-8 w-8 rounded-lg bg-lime-500/10 border border-lime-500/20 flex items-center justify-center group-hover:scale-110 transition-transform duration-200 flex-shrink-0">
            <MagicWand01Icon className="h-4 w-4 text-lime-400" />
          </div>
          <div className="text-left">
            <p className="text-sm font-semibold leading-tight">Edit in Studio</p>
            <p className="text-xs text-muted-foreground leading-tight mt-0.5">Zoom, background, effects</p>
          </div>
        </button>

        {/* Export — primary CTA */}
        <button
          onClick={onExport}
          className="group flex items-center gap-2.5 px-5 py-2.5 rounded-xl border border-lime-500/50 relative overflow-hidden transition-all duration-200 hover:scale-[1.03] hover:shadow-lg hover:shadow-lime-500/20"
          style={{
            background: "linear-gradient(135deg, hsl(262 83% 58% / 0.18), hsl(220 90% 56% / 0.18))",
          }}
        >
          <div className="absolute inset-0 bg-gradient-to-br from-lime-600/10 to-blue-600/10 pointer-events-none" />
          <div className="relative h-8 w-8 rounded-lg bg-gradient-to-br from-lime-500 to-blue-600 flex items-center justify-center group-hover:scale-110 transition-transform duration-200 shadow-md shadow-lime-500/30 flex-shrink-0">
            <Download01Icon className="h-4 w-4 text-foreground" />
          </div>
          <div className="relative text-left">
            <p className="text-sm font-bold leading-tight">Export</p>
            <p className="text-xs text-muted-foreground leading-tight mt-0.5">Save to your computer</p>
          </div>
        </button>

        {/* Discard */}
        <button
          onClick={onDiscard}
          className="group flex items-center gap-2.5 px-5 py-2.5 rounded-xl border border-border/50 bg-card/50 hover:border-red-500/40 hover:bg-red-500/8 transition-all duration-200 backdrop-blur-sm"
        >
          <div className="h-8 w-8 rounded-lg bg-red-500/10 border border-red-500/20 flex items-center justify-center group-hover:scale-110 transition-transform duration-200 flex-shrink-0">
            <Delete02Icon className="h-4 w-4 text-red-400" />
          </div>
          <div className="text-left">
            <p className="text-sm font-semibold leading-tight">Discard</p>
            <p className="text-xs text-muted-foreground leading-tight mt-0.5">Delete this recording</p>
          </div>
        </button>
      </motion.div>

      {/* Back link */}
      <Button
        variant="ghost"
        size="sm"
        onClick={onBack}
        className="text-muted-foreground/60 hover:text-foreground gap-1.5 -mt-1"
      >
        <ArrowLeft01Icon className="h-3.5 w-3.5" />
        Back to Recorder
      </Button>
    </div>
  );
};

export default PostRecordingActions;

