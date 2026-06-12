import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowDown01Icon, ArrowUp01Icon, ComputerTerminal01Icon, Alert02Icon, AlertCircleIcon } from "hugeicons-react";
import type { ConsoleLogEntry } from "../types";
import { cn } from "@/lib/utils";

type LogsPanelProps = {
  logs: ConsoleLogEntry[];
  onSeek: (time: number) => void;
};

function formatTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

const LEVEL_CONFIG: Record<string, { icon: React.ComponentType<{ className?: string }>; color: string; label: string }> = {
  error: { icon: AlertCircleIcon, color: "text-red-400", label: "ERR" },
  warn: { icon: Alert02Icon, color: "text-yellow-400", label: "WARN" },
  info: { icon: ComputerTerminal01Icon, color: "text-blue-400", label: "INFO" },
  log: { icon: ComputerTerminal01Icon, color: "text-foreground/50", label: "LOG" },
  debug: { icon: ComputerTerminal01Icon, color: "text-gray-400", label: "DBG" },
};

export function LogsPanel({ logs, onSeek }: LogsPanelProps) {
  const [isOpen, setIsOpen] = useState(false);

  const errorCount = logs.filter((l) => l.level === "error").length;
  const warnCount = logs.filter((l) => l.level === "warn").length;

  return (
    <div className="rounded-xl border border-border/8 bg-secondary overflow-hidden">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex w-full items-center justify-between p-3 text-left hover:bg-secondary transition-colors"
      >
        <div className="flex items-center gap-2">
          <ComputerTerminal01Icon className="h-4 w-4 text-foreground/40" />
          <span className="text-xs font-semibold uppercase tracking-[0.2em] text-foreground/45">
            Console Logs
          </span>
          <span className="text-[10px] text-foreground/25 ml-1">{logs.length}</span>
          {errorCount > 0 && <span className="text-[10px] text-red-400">{errorCount} err</span>}
          {warnCount > 0 && <span className="text-[10px] text-yellow-400">{warnCount} warn</span>}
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
            {logs.length === 0 ? (
              <div className="px-3 pb-3 text-xs text-foreground/25">No console logs captured</div>
            ) : (
              <div className="divide-y divide-white/[0.04] max-h-[200px] overflow-y-auto">
                {logs.map((log) => {
                  const cfg = LEVEL_CONFIG[log.level] || LEVEL_CONFIG.log;
                  const Icon = cfg.icon;
                  return (
                    <button
                      key={log.id}
                      onClick={() => onSeek(log.timestamp / 1000)}
                      className="flex w-full items-start gap-2 px-3 py-1.5 text-left hover:bg-secondary transition-colors"
                    >
                      <Icon className={cn("mt-0.5 h-3 w-3 shrink-0", cfg.color)} />
                      <span className="text-[10px] font-mono text-foreground/30 shrink-0 w-10">{formatTimestamp(log.timestamp)}</span>
                      <span className={cn("text-xs break-all", cfg.color)}>{log.message}</span>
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
