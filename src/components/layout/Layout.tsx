import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import MainCanvas from "./MainCanvas";
import Sidebar, { type SidebarProps } from "./Sidebar";
import TopAppBar from "./TopAppBar";
import { DEFAULT_WORKSPACE_TAB, type WorkspaceTab } from "./types";

export type LayoutProps = {
  /** Initial active workspace tab. Defaults to "cursor". */
  defaultTab?: WorkspaceTab;
  /** Fires whenever the active tab changes — use to lift state when needed. */
  onTabChange?: (tab: WorkspaceTab) => void;
  sidebarProps?: Omit<SidebarProps, "children">;
  /** Extra sidebar content appended after the built-in settings cards. */
  sidebarExtra?: ReactNode;
  /** Canvas content keyed by the active workspace tab. */
  tabPanels?: Partial<Record<WorkspaceTab, ReactNode>>;
  /** Fallback canvas content for tabs without a panel. */
  children?: ReactNode;
  /** Overlays and modals — kept out of the scrolling regions on purpose. */
  overlays?: ReactNode;
  /** Pins to the bottom of the shell, outside the scroll region. */
  statusBar?: ReactNode;
  /** Hides the sidebar so the canvas spans the full content area. */
  fullBleed?: boolean;
  menuBarProps?: React.ComponentProps<typeof TopAppBar>["menuBarProps"];
  className?: string;
};

export default function Layout({
  defaultTab = DEFAULT_WORKSPACE_TAB,
  onTabChange,
  sidebarProps,
  sidebarExtra,
tabPanels,
children,
overlays,
  statusBar,
  fullBleed = false,
  menuBarProps,
  className,
}: LayoutProps) {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(defaultTab);

  const handleTabChange = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    onTabChange?.(tab);
  };

  return (
    <div
      className={cn(
        "flex h-screen w-full flex-col overflow-hidden bg-background text-foreground",
        className,
      )}
    >
      <TopAppBar activeTab={activeTab} onTabChange={handleTabChange} menuBarProps={menuBarProps} />

      <div className="flex flex-1 overflow-hidden">
        {!fullBleed && (
          <Sidebar {...sidebarProps}>{sidebarExtra}</Sidebar>
        )}

        <MainCanvas activeTab={activeTab} tabPanels={tabPanels} contained={!fullBleed}>
          {children}
        </MainCanvas>
      </div>

      {overlays}
      {statusBar}
    </div>
  );
}