import React from "react";
import { Button } from "@/components/ui/button";
import { Play, Pause, Square, Circle } from "lucide-react";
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
    <div
      className="relative flex flex-col items-center justify-center gap-6 p-7 rounded-2xl overflow-hidden"
      style={{
        background:
          isRecording && !isPaused
            ? "linear-gradient(145deg, rgba(40,12,12,0.98) 0%, rgba(28,10,10,0.99) 45%, rgba(18,8,8,1) 100%)"
            : "linear-gradient(145deg, rgba(32,26,64,0.98) 0%, rgba(22,18,48,0.99) 45%, rgba(14,12,32,1) 100%)",
        border:
          isRecording && !isPaused
            ? "1px solid rgba(239,68,68,0.25)"
            : "1px solid rgba(139,92,246,0.22)",
        boxShadow:
          isRecording && !isPaused
            ? "0 0 0 1px rgba(239,68,68,0.12), 0 32px 64px rgba(0,0,0,0.6), 0 0 80px rgba(239,68,68,0.06), inset 0 1px 0 rgba(255,255,255,0.06)"
            : "0 32px 64px rgba(0,0,0,0.5), 0 0 60px rgba(139,92,246,0.07), inset 0 1px 0 rgba(255,255,255,0.07)",
        transition:
          "background 0.6s ease, border-color 0.4s ease, box-shadow 0.4s ease",
      }}
    >
      {/* Gradient background orbs */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden rounded-2xl">
        <div
          className="absolute -top-16 -right-16 w-56 h-56 rounded-full transition-opacity duration-500"
          style={{
            background:
              isRecording && !isPaused
                ? "radial-gradient(circle, rgba(239,68,68,0.18) 0%, transparent 70%)"
                : "radial-gradient(circle, rgba(139,92,246,0.22) 0%, transparent 70%)",
            opacity: 0.7,
          }}
        />
        <div
          className="absolute -bottom-12 -left-12 w-44 h-44 rounded-full transition-opacity duration-500"
          style={{
            background:
              isRecording && !isPaused
                ? "radial-gradient(circle, rgba(220,38,38,0.14) 0%, transparent 70%)"
                : "radial-gradient(circle, rgba(59,130,246,0.18) 0%, transparent 70%)",
            opacity: 0.6,
          }}
        />
        {/* Top edge highlight */}
        <div
          className="absolute inset-x-0 top-0 h-px"
          style={{
            background:
              isRecording && !isPaused
                ? "linear-gradient(90deg, transparent, rgba(239,68,68,0.4), transparent)"
                : "linear-gradient(90deg, transparent, rgba(139,92,246,0.35), transparent)",
          }}
        />
      </div>
      {/* Recording glow border pulse */}
      <AnimatePresence>
        {isRecording && !isPaused && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: [0.6, 1, 0.6] }}
            transition={{ repeat: Infinity, duration: 2.4, ease: "easeInOut" }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 rounded-2xl pointer-events-none"
            style={{
              boxShadow:
                "inset 0 0 80px rgba(239,68,68,0.1), inset 0 0 0 1px rgba(239,68,68,0.18)",
            }}
          />
        )}
      </AnimatePresence>
      {/* Timer */}
      <div className="relative text-center space-y-1.5 w-full">
        <motion.div
          key={timer}
          className="text-6xl font-mono font-bold tabular-nums tracking-widest w-[271px] h-[60px]"
          style={{
            background:
              isRecording && !isPaused
                ? "linear-gradient(135deg, #fca5a5, #f87171, #ef4444)"
                : "linear-gradient(135deg, #e2e8f0, #cbd5e1, #94a3b8)",
            WebkitBackgroundClip: "text",
            WebkitTextFillColor: "transparent",
            backgroundClip: "text",
            textShadow: "none",
          }}
        >
          {timer}
        </motion.div>

        <AnimatePresence>
          {isRecording ? (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              className="flex items-center justify-center gap-2 text-xs text-muted-foreground"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isPaused ? "bg-orange-400" : "bg-red-500 animate-pulse"
                }`}
              />
              <span
                className={isPaused ? "text-orange-400/80" : "text-red-400/80"}
              >
                {isPaused ? "Paused" : "Recording"} · {fileSize}
              </span>
            </motion.div>
          ) : (
            <motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="text-xs text-muted-foreground/50"
            >
              Select a screen below, then click to record
            </motion.p>
          )}
        </AnimatePresence>
      </div>
      {/* Controls */}
      <div className="relative flex items-center justify-center gap-5">
        <AnimatePresence mode="wait">
          {!isRecording ? (
            <motion.div
              key="record-btn"
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.8, opacity: 0 }}
              transition={{ type: "spring", stiffness: 300, damping: 20 }}
              whileHover={{ scale: 1.07 }}
              whileTap={{ scale: 0.93 }}
            >
              <button
                onClick={onRecord}
                className="relative rounded-full flex items-center justify-center focus:outline-none"
                style={{
                  width: "112px",
                  height: "112px",
                  background:
                    "radial-gradient(circle at 36% 30%, #ff7b7b, #ef4444 45%, #c41c1c 80%, #991b1b)",
                  boxShadow:
                    "0 0 0 4px rgba(239,68,68,0.18), 0 0 0 10px rgba(239,68,68,0.08), 0 0 0 20px rgba(239,68,68,0.04), 0 16px 56px rgba(239,68,68,0.55), 0 6px 20px rgba(0,0,0,0.5)",
                }}
              >
                {/* Outer pulse ring slow */}
                <span
                  className="absolute inset-0 rounded-full animate-ping bg-red-500 opacity-[0.12]"
                  style={{ animationDuration: "2.6s" }}
                />
                {/* Outer pulse ring fast */}
                <span
                  className="absolute -inset-3 rounded-full animate-ping bg-red-500 opacity-[0.06]"
                  style={{ animationDuration: "3.4s", animationDelay: "0.8s" }}
                />
                {/* Inner highlight */}
                <span
                  className="absolute inset-2 rounded-full"
                  style={{
                    background:
                      "radial-gradient(circle at 35% 28%, rgba(255,255,255,0.45) 0%, transparent 55%)",
                  }}
                />
                {/* Bottom shadow inner */}
                <span
                  className="absolute inset-0 rounded-full"
                  style={{
                    background:
                      "radial-gradient(circle at 60% 80%, rgba(0,0,0,0.3) 0%, transparent 60%)",
                  }}
                />
                <Circle className="h-9 w-9 text-white fill-white drop-shadow-sm relative z-10" />
              </button>
            </motion.div>
          ) : (
            <motion.div
              key="active-controls"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="flex items-center gap-5"
            >
              {/* Pause / Resume */}
              <motion.div
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.92 }}
              >
                <button
                  onClick={isPaused ? onResume : onPause}
                  className="h-13 w-13 rounded-full flex items-center justify-center focus:outline-none"
                  style={{
                    width: "52px",
                    height: "52px",
                    background:
                      "linear-gradient(135deg, rgba(255,255,255,0.1), rgba(255,255,255,0.04))",
                    border: "1px solid rgba(255,255,255,0.12)",
                    boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
                  }}
                >
                  {isPaused ? (
                    <Play className="h-5 w-5 fill-white text-white ml-0.5" />
                  ) : (
                    <Pause className="h-5 w-5 fill-white text-white" />
                  )}
                </button>
              </motion.div>

              {/* Stop */}
              <motion.div
                whileHover={{ scale: 1.07 }}
                whileTap={{ scale: 0.93 }}
              >
                <button
                  onClick={onStop}
                  className="rounded-full flex items-center justify-center focus:outline-none"
                  style={{
                    width: "68px",
                    height: "68px",
                    background:
                      "linear-gradient(135deg, rgba(255,255,255,0.08), rgba(255,255,255,0.03))",
                    border: "2px solid rgba(255,255,255,0.1)",
                    boxShadow:
                      "0 8px 24px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.08)",
                  }}
                >
                  <Square className="h-6 w-6 fill-white/90 text-white/90" />
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

export default RecorderControls;
