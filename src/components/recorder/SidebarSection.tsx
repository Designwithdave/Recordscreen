import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowDown01Icon } from "hugeicons-react";
import { cn } from "@/lib/utils";

export default function SidebarSection({
  icon,
  title,
  description,
  sectionId,
  expanded,
  onToggle,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  sectionId: string;
  expanded: boolean;
  onToggle: (sectionId: string) => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="inspector-section editor-panel overflow-hidden backdrop-blur-xl"
    >
      <button
        type="button"
        className="flex w-full items-start gap-2 px-3 py-2.5 text-left transition hover:bg-foreground/[0.03]"
        onClick={() => onToggle(sectionId)}
        aria-expanded={expanded}
      >
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-foreground/[0.07]">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-foreground">{title}</span>
          <span className="mt-0.5 block text-[10px] leading-snug text-foreground/55">{description}</span>
        </span>
        <ArrowDown01Icon className={cn("mt-1 h-3.5 w-3.5 shrink-0 text-foreground/48 transition-transform", !expanded && "-rotate-90")} />
      </button>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className="space-y-2.5 border-t px-3 py-2.5" style={{ borderColor: "var(--border-color)" }}>
              {children}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}