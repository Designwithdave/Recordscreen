import React, { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Wand2, Download, Trash2, ArrowLeft, Clock, HardDrive, CheckCircle2, Play, Pause } from "lucide-react";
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
    <div className="flex flex-col items-center gap-8 w-full max-w-3xl mx-auto py-8">
      {/* Success badge */}
      <motion.div
        initial={{ scale: 0.5, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 280, damping: 18 }}
        className="flex flex-col items-center gap-4"
      >
        <div className="h-16 w-16 rounded-full bg-green-500/10 border border-green-500/20 flex items-center justify-center">
          <CheckCircle2 className="h-8 w-8 text-green-400" />
        </div>
        <div className="text-center">
          <h2 className="text-2xl font-bold tracking-tight">Recording Complete</h2>
          <p className="text-muted-foreground mt-1">Your screen capture is ready</p>
        </div>

        {/* Stats */}
        <div className="flex items-center gap-4 px-5 py-2.5 rounded-xl bg-card/60 border border-border/50 backdrop-blur-sm">
          <div className="flex items-center gap-1.5 text-sm">
            <Clock className="h-4 w-4 text-muted-foreground" />
            <span className="font-mono font-medium">{duration}</span>
          </div>
          <div className="h-4 w-px bg-border/60" />
          <div className="flex items-center gap-1.5 text-sm">
            <HardDrive className="h-4 w-4 text-muted-foreground" />
            <span className="font-medium">{fileSize}</span>
          </div>
        </div>
      </motion.div>

      {/* Preview video */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1 }}
        className="w-full aspect-video rounded-2xl overflow-hidden border border-border/40 relative shadow-2xl bg-black cursor-pointer"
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
          <div className="w-full h-full bg-zinc-900 flex items-center justify-center text-muted-foreground text-sm opacity-50">
            No preview available
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent pointer-events-none" />
        {/* Play/Pause overlay */}
        {recordedVideoUrl && !isPlaying && (
          <div className="absolute inset-0 flex items-center justify-center">
            <motion.div
              whileHover={{ scale: 1.08 }}
              className="h-14 w-14 rounded-full flex items-center justify-center"
              style={{
                background: "rgba(255,255,255,0.12)",
                border: "1px solid rgba(255,255,255,0.2)",
                backdropFilter: "blur(8px)",
              }}
            >
              <Play className="h-6 w-6 fill-white text-white ml-1" />
            </motion.div>
          </div>
        )}
        {recordedVideoUrl && isPlaying && (
          <div className="absolute inset-0 flex items-center justify-center opacity-0 hover:opacity-100 transition-opacity">
            <motion.div
              className="h-14 w-14 rounded-full flex items-center justify-center"
              style={{
                background: "rgba(255,255,255,0.12)",
                border: "1px solid rgba(255,255,255,0.2)",
                backdropFilter: "blur(8px)",
              }}
            >
              <Pause className="h-6 w-6 fill-white text-white" />
            </motion.div>
          </div>
        )}
        <div className="absolute bottom-4 left-4 flex items-center gap-2 pointer-events-none">
          <span className="px-2.5 py-1 rounded-full bg-black/60 border border-white/10 text-white text-xs font-medium backdrop-blur-sm">
            Untitled Recording
          </span>
        </div>
      </motion.div>

      {/* Action buttons */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2 }}
        className="grid grid-cols-3 gap-3 w-full"
      >
        {/* Edit */}
        <button
          onClick={onEdit}
          className="group flex flex-col items-center gap-3 p-5 rounded-2xl border border-border/50 bg-card/50 hover:border-primary/40 hover:bg-primary/5 transition-all duration-200 backdrop-blur-sm"
        >
          <div className="h-11 w-11 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center group-hover:scale-110 transition-transform duration-200">
            <Wand2 className="h-5 w-5 text-purple-400" />
          </div>
          <div className="text-center">
            <p className="text-sm font-semibold">Edit in Studio</p>
            <p className="text-xs text-muted-foreground mt-0.5">Zoom, background, effects</p>
          </div>
        </button>

        {/* Export */}
        <button
          onClick={onExport}
          className="group flex flex-col items-center gap-3 p-5 rounded-2xl border border-primary/40 relative overflow-hidden transition-all duration-200 hover:scale-[1.02]"
          style={{
            background: "linear-gradient(135deg, hsl(262 83% 58% / 0.15), hsl(220 90% 56% / 0.15))",
            boxShadow: "0 4px 24px rgba(168,85,247,0.15)",
          }}
        >
          <div className="absolute inset-0 bg-gradient-to-br from-purple-600/10 to-blue-600/10" />
          <div className="relative h-11 w-11 rounded-xl bg-gradient-to-br from-purple-500 to-blue-600 flex items-center justify-center group-hover:scale-110 transition-transform duration-200 shadow-lg shadow-purple-500/30">
            <Download className="h-5 w-5 text-white" />
          </div>
          <div className="relative text-center">
            <p className="text-sm font-bold">Export</p>
            <p className="text-xs text-muted-foreground mt-0.5">Save to your computer</p>
          </div>
        </button>

        {/* Discard */}
        <button
          onClick={onDiscard}
          className="group flex flex-col items-center gap-3 p-5 rounded-2xl border border-border/50 bg-card/50 hover:border-destructive/40 hover:bg-destructive/5 transition-all duration-200 backdrop-blur-sm"
        >
          <div className="h-11 w-11 rounded-xl bg-red-500/10 border border-red-500/20 flex items-center justify-center group-hover:scale-110 transition-transform duration-200">
            <Trash2 className="h-5 w-5 text-red-400" />
          </div>
          <div className="text-center">
            <p className="text-sm font-semibold">Discard</p>
            <p className="text-xs text-muted-foreground mt-0.5">Delete this recording</p>
          </div>
        </button>
      </motion.div>

      <Button
        variant="ghost"
        size="sm"
        onClick={onBack}
        className="text-muted-foreground hover:text-foreground gap-1.5"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Recorder
      </Button>
    </div>
  );
};

export default PostRecordingActions;

