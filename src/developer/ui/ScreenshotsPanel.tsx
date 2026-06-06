import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronDown, ChevronUp, Camera, Image } from "lucide-react";
import type { ScreenshotData } from "../types";
import { cn } from "@/lib/utils";

type ScreenshotsPanelProps = {
  screenshots: ScreenshotData[];
  onSeek: (time: number) => void;
};

function formatTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

export function ScreenshotsPanel({ screenshots, onSeek }: ScreenshotsPanelProps) {
  const [isOpen, setIsOpen] = useState(true);

  return (
    <div className="rounded-xl border border-white/8 bg-white/[0.03] overflow-hidden">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex w-full items-center justify-between p-3 text-left hover:bg-white/[0.02] transition-colors"
      >
        <div className="flex items-center gap-2">
          <Camera className="h-4 w-4 text-white/40" />
          <span className="text-xs font-semibold uppercase tracking-[0.2em] text-white/45">
            Screenshots
          </span>
          <span className="text-[10px] text-white/25 ml-1">{screenshots.length}</span>
        </div>
        {isOpen ? <ChevronUp className="h-3.5 w-3.5 text-white/30" /> : <ChevronDown className="h-3.5 w-3.5 text-white/30" />}
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            {screenshots.length === 0 ? (
              <div className="px-3 pb-3 text-xs text-white/25">No screenshots captured</div>
            ) : (
              <div className="grid grid-cols-3 gap-2 p-3 pt-0">
                {screenshots.map((screenshot) => (
                  <button
                    key={screenshot.id}
                    onClick={() => onSeek(screenshot.timestamp / 1000)}
                    className="group relative aspect-video rounded-lg border border-white/8 overflow-hidden bg-black/40 hover:border-white/20 transition-all"
                  >
                    {screenshot.thumbnailDataUrl || screenshot.dataUrl ? (
                      <img
                        src={screenshot.thumbnailDataUrl || screenshot.dataUrl}
                        alt={`Screenshot at ${formatTimestamp(screenshot.timestamp)}`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center">
                        <Image className="h-5 w-5 text-white/20" />
                      </div>
                    )}
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-1">
                      <span className="text-[9px] font-mono text-white/70">{formatTimestamp(screenshot.timestamp)}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
