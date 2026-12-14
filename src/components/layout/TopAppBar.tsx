import type { ReactNode } from "react";
import AppMenuBar from "@/components/AppMenuBar";
import { cn } from "@/lib/utils";
import WindowControls from "./WindowControls";
import AgentButton from "@/agent/AgentButton";
import { WORKSPACE_TABS, type WorkspaceTab } from "./types";

const dragRegionStyle = { WebkitAppRegion: "drag" } as React.CSSProperties;
const noDragStyle = { WebkitAppRegion: "no-drag" } as React.CSSProperties;

export type TopAppBarProps = {
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  /** Overrides the default <AppMenuBar> in the left section. */
  appMenu?: ReactNode;
  /** Overrides the default circular <WindowControls> in the right section. */
  windowControls?: ReactNode;
  menuBarProps?: React.ComponentProps<typeof AppMenuBar>;
  className?: string;
};

function WorkspaceTabs({
  activeTab,
  onTabChange,
}: Pick<TopAppBarProps, "activeTab" | "onTabChange">) {
  return (
    <nav
      aria-label="Workspace"
      style={noDragStyle}
      className={cn(
        "flex shrink-0 items-center gap-0.5 rounded-xl border border-border/8 bg-secondary/60 p-0.5",
      )}
    >
      {WORKSPACE_TABS.map(({ id, label, Icon }) => {
        const isActive = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onTabChange(id)}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold",
              "transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out",
              "active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
              isActive
                ? "border border-border bg-card text-foreground shadow-[var(--shadow-sm)]"
                : "border border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            <Icon className={cn("h-3.5 w-3.5", isActive ? "text-foreground" : "text-muted-foreground/70")} />
            {label}
          </button>
        );
      })}
    </nav>
  );
}

export default function TopAppBar({
  activeTab,
  onTabChange,
  appMenu,
  windowControls,
  menuBarProps,
  className,
}: TopAppBarProps) {
  return (
    <header
      style={dragRegionStyle}
      className={cn(
        "flex h-12 w-full shrink-0 items-center justify-between gap-3",
        "border-b border-border bg-background px-3 select-none",
        className,
      )}
    >
      {/* Left — application menus */}
      <div style={noDragStyle} className="flex min-w-0 flex-1 items-center overflow-hidden">
        {appMenu ?? <AppMenuBar inFlow {...menuBarProps} />}
      </div>

      {/* Center — workspace navigation tabs */}
      <WorkspaceTabs activeTab={activeTab} onTabChange={onTabChange} />

      {/* Right — native window controls */}
      <div className="flex flex-1 items-center justify-end gap-2">
        <AgentButton />
        {windowControls ?? <WindowControls shape="circle" />}
      </div>
    </header>
  );
}