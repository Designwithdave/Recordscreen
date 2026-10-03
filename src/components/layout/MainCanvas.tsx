import { AnimatePresence, motion } from "framer-motion";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { WORKSPACE_TABS, type WorkspaceTab } from "./types";

export type MainCanvasProps = {
  activeTab: WorkspaceTab;
  /** Rendered per tab. Falls back to `children` when the tab has no panel. */
  tabPanels?: Partial<Record<WorkspaceTab, ReactNode>>;
  /** Constrains panel width and padding. Turn off for full-bleed views. */
  contained?: boolean;
  children?: ReactNode;
  className?: string;
};

export default function MainCanvas({
  activeTab,
  tabPanels,
  contained = true,
  children,
  className,
}: MainCanvasProps) {
  const activeLabel = WORKSPACE_TABS.find((tab) => tab.id === activeTab)?.label ?? activeTab;
  const panel = tabPanels?.[activeTab] ?? children;

  return (
    <main
      aria-label={`${activeLabel} settings`}
      className={cn("flex-1 overflow-y-auto bg-secondary p-6", className)}
    >
      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.15 }}
          className={contained ? "mx-auto w-full max-w-5xl" : "w-full"}
        >
          {panel}
        </motion.div>
      </AnimatePresence>
    </main>
  );
}