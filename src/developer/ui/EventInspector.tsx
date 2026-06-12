import { motion, AnimatePresence } from "framer-motion";
import { Cancel01Icon, CursorPointer01Icon, Clock01Icon, Target01Icon, InformationCircleIcon, Bug01Icon } from "hugeicons-react";
import type { RecordingEvent } from "../types";
import { EVENT_TYPE_LABELS, EVENT_TYPE_COLORS } from "../types";
import { cn } from "@/lib/utils";

type EventInspectorProps = {
  event: RecordingEvent | null;
  onClose: () => void;
};

function formatTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  const cent = Math.floor((ms % 1000) / 10);
  return `${min}:${sec.toString().padStart(2, "0")}.${cent.toString().padStart(2, "0")}`;
}

export function EventInspector({ event, onClose }: EventInspectorProps) {
  return (
    <AnimatePresence>
      {event && (
        <motion.div
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 20 }}
          transition={{ duration: 0.2 }}
          className="rounded-xl border border-border/8 bg-secondary p-4"
        >
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-semibold uppercase tracking-[0.2em] text-foreground/45">
              Event Details
            </h3>
            <button onClick={onClose} className="text-foreground/30 hover:text-foreground/60 transition-colors">
              <Cancel01Icon className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="space-y-3">
            <DetailRow
              icon={event.type === "issue-marker" ? <Bug01Icon className="h-3.5 w-3.5" /> : <CursorPointer01Icon className="h-3.5 w-3.5" />}
              label="Event Type"
              value={
                <span style={{ color: EVENT_TYPE_COLORS[event.type] || "#a1a1aa" }}>
                  {EVENT_TYPE_LABELS[event.type]}
                </span>
              }
            />
            <DetailRow
              icon={<Clock01Icon className="h-3.5 w-3.5" />}
              label="Timestamp"
              value={<span className="font-mono text-foreground/80">{formatTimestamp(event.timestamp)}</span>}
            />
            <DetailRow
              icon={<Target01Icon className="h-3.5 w-3.5" />}
              label="Title"
              value={<span className="text-foreground/80">{event.title}</span>}
            />
            {event.metadata && Object.keys(event.metadata).length > 0 && (
              <DetailRow
                icon={<InformationCircleIcon className="h-3.5 w-3.5" />}
                label="Metadata"
                value={
                  <div className="space-y-1">
                    {Object.entries(event.metadata).map(([key, val]) => {
                      if (val === undefined || val === null) return null;
                      const displayVal = typeof val === "object" ? JSON.stringify(val) : String(val);
                      return (
                        <div key={key} className="flex items-start gap-2 text-xs">
                          <span className="text-foreground/35 shrink-0">{key}:</span>
                          <span className="text-foreground/60 break-all">{displayVal}</span>
                        </div>
                      );
                    })}
                  </div>
                }
              />
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function DetailRow({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-border/6 bg-secondary p-2.5">
      <div className="mt-0.5 text-foreground/35 shrink-0">{icon}</div>
      <div className="flex-1 min-w-0">
        <div className="text-[10px] uppercase tracking-[0.15em] text-foreground/35">{label}</div>
        <div className="mt-0.5 text-sm">{value}</div>
      </div>
    </div>
  );
}
