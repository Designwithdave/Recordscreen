import React from "react";
import { Button } from "@/components/ui/button";
import { Play, Pause, Square, Dot } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

interface RecorderControlsProps {
  isRecording: boolean;
  isPaused: boolean;
  timer: string;
  fileSize?: string;
  onRecord: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}

const RecorderControls = ({
  isRecording,
  isPaused,
  timer,
  fileSize = "0 MB",
  onRecord,
  onPause,
  onResume,
  onStop,
}: RecorderControlsProps) => {
  return (
    <div className="relative flex flex-col items-center justify-center gap-5 p-6 rounded-2xl border border-border/60 bg-card/60 backdrop-blur-sm overflow-hidden">
      {/* Glow when recording */}
      <AnimatePresence>
        {isRecording && !isPaused && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 rounded-2xl pointer-events-none"
            style={{ boxShadow: "inset 0 0 40px rgba(239,68,68,0.06)" }}
          />
        )}
      </AnimatePresence>

      {/* Timer */}
      <div className="text-center space-y-1 w-full">
        <motion.div
          key={timer}
          className="text-5xl font-mono font-bold tabular-nums tracking-widest text-foreground"
        >
          {timer}
        </motion.div>

        <AnimatePresence>
          {isRecording && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isPaused ? "bg-orange-400" : "bg-red-500 animate-pulse"
                }`}
              />
              <span>
                {isPaused ? "Paused" : "Recording"} · {fileSize}
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Controls */}
      <div className="flex items-center justify-center gap-4">
        <AnimatePresence mode="wait">
          {!isRecording ? (
            <motion.div
              key="record-btn"
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.8, opacity: 0 }}
              transition={{ type: "spring", stiffness: 300, damping: 20 }}
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.94 }}
            >
              <button
                onClick={onRecord}
                className="relative h-20 w-20 rounded-full flex items-center justify-center focus:outline-none group"
                style={{
                  background: "radial-gradient(circle at 40% 35%, #f87171, #ef4444)",
                  boxShadow: "0 0 0 4px rgba(239,68,68,0.12), 0 8px 24px rgba(239,68,68,0.35)",
                }}
              >
                {/* Pulse ring */}
                <span className="absolute inset-0 rounded-full animate-ping opacity-20 bg-red-500" style={{ animationDuration: "2s" }} />
                <Dot className="h-10 w-10 text-white fill-white" />
              </button>
            </motion.div>
          ) : (
            <motion.div
              key="active-controls"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex items-center gap-4"
            >
              {/* Pause / Resume */}
              <motion.div whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.92 }}>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-12 w-12 rounded-full border-border/60 bg-secondary/50 hover:bg-secondary"
                  onClick={isPaused ? onResume : onPause}
                >
                  {isPaused ? (
                    <Play className="h-5 w-5 fill-current" />
                  ) : (
                    <Pause className="h-5 w-5 fill-current" />
                  )}
                </Button>
              </motion.div>

              {/* Stop */}
              <motion.div
                whileHover={{ scale: 1.06 }}
                whileTap={{ scale: 0.94 }}
              >
                <button
                  onClick={onStop}
                  className="h-16 w-16 rounded-full flex items-center justify-center focus:outline-none"
                  style={{
                    background: "linear-gradient(135deg, #1e1e2e, #2a2a3a)",
                    border: "3px solid rgba(255,255,255,0.08)",
                    boxShadow: "0 4px 16px rgba(0,0,0,0.4)",
                  }}
                >
                  <Square className="h-6 w-6 fill-white/90 text-white/90" />
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {!isRecording && (
        <p className="text-xs text-muted-foreground/60">Select a screen below, then click to record</p>
      )}
    </div>
  );
};

export default RecorderControls;

