import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Bug01Icon, Film01Icon, ArrowRight01Icon } from "hugeicons-react";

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
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-background/70 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            transition={{ type: "spring", stiffness: 300, damping: 25 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-border/10 bg-card p-8 shadow-2xl"
          >
            <h2 className="mb-2 text-center text-2xl font-semibold text-foreground">
              Choose Recording Type
            </h2>
            <p className="mb-8 text-center text-sm text-foreground/50">
              Select the recording experience that fits your needs.
            </p>

            <div className="space-y-3">
              <button
                onClick={onSelectStandard}
                className="group flex w-full items-center gap-4 rounded-2xl border border-border/8 bg-secondary p-5 text-left transition-all hover:border-cyan-400/30 hover:bg-cyan-500/5"
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-cyan-400/20 bg-cyan-500/10 text-cyan-300">
                  <Film01Icon className="h-6 w-6" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-base font-semibold text-foreground">Standard Recording</div>
                  <div className="mt-0.5 text-xs text-foreground/45">For presentations, tutorials, demos, meetings</div>
                </div>
                <ArrowRight01Icon className="h-5 w-5 shrink-0 text-foreground/20 transition-transform group-hover:translate-x-0.5" />
              </button>

              <button
                onClick={onSelectDeveloper}
                className="group flex w-full items-center gap-4 rounded-2xl border border-border/8 bg-secondary p-5 text-left transition-all hover:border-lime-400/30 hover:bg-lime-500/5"
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-lime-400/20 bg-lime-500/10 text-lime-300">
                  <Bug01Icon className="h-6 w-6" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-base font-semibold text-foreground">Developer Recording</div>
                  <div className="mt-0.5 text-xs text-foreground/45">For bug reporting, issue reproduction, QA testing</div>
                </div>
                <ArrowRight01Icon className="h-5 w-5 shrink-0 text-foreground/20 transition-transform group-hover:translate-x-0.5" />
              </button>
            </div>

            <div className="mt-6 text-center">
              <button onClick={onClose} className="text-xs text-foreground/30 hover:text-foreground/50 transition-colors">
                Cancel
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
