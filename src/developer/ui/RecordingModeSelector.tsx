import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Bug, Film, ChevronRight } from "lucide-react";

type RecordingModeSelectorProps = {
  open: boolean;
  onSelectStandard: () => void;
  onSelectDeveloper: () => void;
  onClose: () => void;
};

export function RecordingModeSelector({ open, onSelectStandard, onSelectDeveloper, onClose }: RecordingModeSelectorProps) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            transition={{ type: "spring", stiffness: 300, damping: 25 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-[28px] border border-white/10 bg-[#0a0a0f] p-8 shadow-2xl"
          >
            <h2 className="mb-2 text-center text-2xl font-semibold text-white">
              Choose Recording Type
            </h2>
            <p className="mb-8 text-center text-sm text-white/50">
              Select the recording experience that fits your needs.
            </p>

            <div className="space-y-3">
              <button
                onClick={onSelectStandard}
                className="group flex w-full items-center gap-4 rounded-2xl border border-white/8 bg-white/[0.03] p-5 text-left transition-all hover:border-cyan-400/30 hover:bg-cyan-500/5"
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-cyan-400/20 bg-cyan-500/10 text-cyan-300">
                  <Film className="h-6 w-6" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-base font-semibold text-white">Standard Recording</div>
                  <div className="mt-0.5 text-xs text-white/45">For presentations, tutorials, demos, meetings</div>
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-white/20 transition-transform group-hover:translate-x-0.5" />
              </button>

              <button
                onClick={onSelectDeveloper}
                className="group flex w-full items-center gap-4 rounded-2xl border border-white/8 bg-white/[0.03] p-5 text-left transition-all hover:border-purple-400/30 hover:bg-purple-500/5"
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-purple-400/20 bg-purple-500/10 text-purple-300">
                  <Bug className="h-6 w-6" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-base font-semibold text-white">Developer Recording</div>
                  <div className="mt-0.5 text-xs text-white/45">For bug reporting, issue reproduction, QA testing</div>
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-white/20 transition-transform group-hover:translate-x-0.5" />
              </button>
            </div>

            <div className="mt-6 text-center">
              <button onClick={onClose} className="text-xs text-white/30 hover:text-white/50 transition-colors">
                Cancel
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
