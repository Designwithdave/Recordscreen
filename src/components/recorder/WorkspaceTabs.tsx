/**
 * WorkspaceTabs — Tab navigation for the configuration workspace.
 * Tabs: Recording | Cursor | Effects | Export
 *
 * The active tab's content replaces the current vertical stack
 * on the left side, freeing up space and reducing scrolling.
 */

import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export type WorkspaceTab = "recording" | "cursor" | "effects" | "export";

interface WorkspaceTabsProps {
  active: WorkspaceTab;
  onChange: (tab: WorkspaceTab) => void;
}

const TABS: { id: WorkspaceTab; label: string }[] = [
  { id: "recording", label: "Recording" },
  { id: "cursor", label: "Cursor" },
  { id: "effects", label: "Effects" },
  { id: "export", label: "Export" },
];

export function WorkspaceTabs({ active, onChange }: WorkspaceTabsProps) {
  return (
    <div className="flex items-center gap-0.5 mb-3">
      {TABS.map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={() => onChange(tab.id)}
          className={cn(
            "relative px-3 py-1.5 text-xs font-medium rounded-lg transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
            active === tab.id
              ? "text-foreground"
              : "text-foreground/35 hover:text-foreground/60"
          )}
        >
          {active === tab.id && (
            <span className="absolute inset-0 rounded-lg bg-white/[0.07] border border-border/[0.08]" />
          )}
          <span className="relative z-10">{tab.label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Placeholder panel for Effects and Export tabs.
 */
export function PlaceholderPanel({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="rounded-2xl border border-border/[0.04] bg-white/[0.01] p-4">
      <p className="text-[10px] uppercase tracking-[0.2em] text-foreground/30 mb-3">{title}</p>
      <div className="space-y-1.5">
        {items.map((item) => (
          <div key={item} className="flex items-center gap-2 text-xs text-foreground/20">
            <span className="h-1 w-1 rounded-full bg-white/10" />
            {item}
          </div>
        ))}
      </div>
    </div>
  );
}
