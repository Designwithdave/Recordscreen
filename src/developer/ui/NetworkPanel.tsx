import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowDown01Icon, ArrowUp01Icon, Wifi01Icon, AlertCircleIcon } from "hugeicons-react";
import type { NetworkRequestEntry } from "../types";
import { cn } from "@/lib/utils";

type NetworkPanelProps = {
  requests: NetworkRequestEntry[];
  onSeek: (time: number) => void;
};

function formatTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

function getMethodColor(method: string): string {
  switch (method.toUpperCase()) {
    case "GET": return "text-green-400";
    case "POST": return "text-blue-400";
    case "PUT": return "text-yellow-400";
    case "PATCH": return "text-orange-400";
    case "DELETE": return "text-red-400";
    default: return "text-foreground/60";
  }
}

export function NetworkPanel({ requests, onSeek }: NetworkPanelProps) {
  const [isOpen, setIsOpen] = useState(false);

  const errorCount = requests.filter((r) => r.status >= 400 || r.error).length;

  return (
    <div className="rounded-xl border border-border/8 bg-secondary overflow-hidden">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex w-full items-center justify-between p-3 text-left hover:bg-secondary transition-colors"
      >
        <div className="flex items-center gap-2">
          <Wifi01Icon className="h-4 w-4 text-foreground/40" />
          <span className="text-xs font-semibold uppercase tracking-[0.2em] text-foreground/45">
            Network
          </span>
          <span className="text-[10px] text-foreground/25 ml-1">{requests.length}</span>
          {errorCount > 0 && (
            <span className="flex items-center gap-0.5 text-[10px] text-red-400">
              <AlertCircleIcon className="h-3 w-3" />
              {errorCount}
            </span>
          )}
        </div>
        {isOpen ? <ArrowUp01Icon className="h-3.5 w-3.5 text-foreground/30" /> : <ArrowDown01Icon className="h-3.5 w-3.5 text-foreground/30" />}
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
            {requests.length === 0 ? (
              <div className="px-3 pb-3 text-xs text-foreground/25">No network requests captured</div>
            ) : (
              <div className="divide-y divide-white/[0.04] max-h-[200px] overflow-y-auto">
                {requests.map((req) => {
                  const isError = req.status >= 400 || !!req.error;
                  return (
                    <button
                      key={req.id}
                      onClick={() => onSeek(req.timestamp / 1000)}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-secondary transition-colors"
                    >
                      <span className={cn("text-[10px] font-mono font-semibold shrink-0 w-14", getMethodColor(req.method))}>
                        {req.method}
                      </span>
                      <span className="text-xs text-foreground/60 truncate flex-1 min-w-0">{req.url}</span>
                      <span className={cn(
                        "text-[10px] font-mono shrink-0",
                        isError ? "text-red-400" : "text-green-400"
                      )}>
                        {req.status || "ERR"}
                      </span>
                      <span className="text-[10px] text-foreground/30 shrink-0 w-12 text-right">{req.duration}ms</span>
                    </button>
                  );
                })}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
