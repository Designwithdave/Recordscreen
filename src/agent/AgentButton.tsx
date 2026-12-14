import { AiBrain01Icon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import { useAgentPanel } from "./agentPanelStore";

/** Opens the AI agent panel. Shown in the editor top bar and the recorder title bar. */
export default function AgentButton({ className }: { className?: string }) {
  const { open, toggle } = useAgentPanel();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={open}
      title="AI Agent (Ctrl/Cmd+J)"
      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
      className={cn(
        "flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        open
          ? "border-border bg-card text-foreground shadow-[var(--shadow-sm)]"
          : "border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        className
      )}
    >
      <AiBrain01Icon className="h-3.5 w-3.5" />
      Agent
    </button>
  );
}
