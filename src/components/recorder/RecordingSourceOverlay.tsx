import { motion, AnimatePresence } from "framer-motion";
import { ChangeScreenModeIcon } from "hugeicons-react";

interface RecordingSourceOverlayProps {
  visible: boolean;
  sourceName: string;
  duration?: number;
}

export default function RecordingSourceOverlay({
  visible,
  sourceName,
  duration = 2000,
}: RecordingSourceOverlayProps) {
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -20 }}
          transition={{ type: "spring", stiffness: 400, damping: 32 }}
          className="fixed top-8 left-1/2 -translate-x-1/2 z-[9999] pointer-events-none"
        >
          <div className="rounded-xl bg-card/90 backdrop-blur-xl border border-primary/20 shadow-[0_8px_32px_rgba(0,0,0,0.2)] px-5 py-3 flex items-center gap-3">
            <div className="h-8 w-8 rounded-full bg-primary/15 flex items-center justify-center shrink-0">
              <ChangeScreenModeIcon className="h-4 w-4 text-primary" />
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-[0.2em] text-primary/70 font-semibold">
                Now Recording
              </p>
              <p className="text-sm font-semibold text-foreground">{sourceName}</p>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
