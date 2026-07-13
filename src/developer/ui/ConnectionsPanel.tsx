import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowDown01Icon, ArrowUp01Icon, ComputerIcon, InformationCircleIcon, Settings01Icon } from "hugeicons-react";
import type { BrowserMetadata } from "../types";
import { cn } from "@/lib/utils";

type ConnectionsPanelProps = {
  metadata: BrowserMetadata | null;
};

function MetadataRow({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-start gap-2 py-1.5">
      <div className="mt-0.5 text-foreground/35 shrink-0">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="text-[9px] uppercase tracking-[0.12em] text-foreground/35">{label}</div>
        <div className="text-[11px] text-foreground/72 truncate">{value}</div>
      </div>
    </div>
  );
}

export function ConnectionsPanel({ metadata }: ConnectionsPanelProps) {
  const [isOpen, setIsOpen] = useState(true);

  return (
    <div className="rounded-xl border border-border/8 bg-secondary overflow-hidden">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex w-full items-center justify-between p-3 text-left hover:bg-secondary transition-colors"
      >
        <div className="flex items-center gap-2">
          <Settings01Icon className="h-4 w-4 text-foreground/40" />
          <span className="text-xs font-semibold uppercase tracking-[0.2em] text-foreground/45">
            Connections
          </span>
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
            {metadata ? (
              <div className="px-3 pb-3 space-y-0.5">
                <MetadataRow icon={<ComputerIcon className="h-3 w-3" />} label="Operating System" value={metadata.operatingSystem} />
                <MetadataRow icon={<InformationCircleIcon className="h-3 w-3" />} label="Browser" value={`${metadata.browserName} ${metadata.browserVersion}`} />
                <MetadataRow icon={<ComputerIcon className="h-3 w-3" />} label="Display Resolution" value={metadata.screenResolution} />
                <MetadataRow icon={<Settings01Icon className="h-3 w-3" />} label="Language" value={metadata.language} />
                <MetadataRow icon={<InformationCircleIcon className="h-3 w-3" />} label="Timezone" value={metadata.timezone} />
              </div>
            ) : (
              <div className="px-3 pb-3 text-xs text-foreground/25">No connection data available</div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
