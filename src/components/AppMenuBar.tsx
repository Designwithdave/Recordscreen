import { useCallback, useEffect, useState } from "react";
import type { EditorFileActions } from "@/lib/editorFileActions";
import { ComputerIcon, Moon01Icon, Sun01Icon, Download01Icon, HelpCircleIcon, InformationCircleIcon, SquareArrowDiagonal01Icon, Logout01Icon, FolderOpenIcon, SaveMoneyDollarIcon, Copy01Icon, Folder01Icon, Settings01Icon, Undo02Icon, Redo02Icon, Scissor01Icon, ClipboardIcon, FilePasteIcon, Delete02Icon, Maximize01Icon, ZoomInAreaIcon, ZoomOutAreaIcon, Layout01Icon, KeyboardIcon, Wrench01Icon, DashboardSpeed01Icon, BookOpen01Icon, Mortarboard01Icon, RefreshIcon, Video01Icon, LayoutTwoColumnIcon, Image02Icon, SidebarRight01Icon, Cancel01Icon, PictureInPictureOnIcon, Minimize02Icon, CircleIcon, PauseIcon, PlayIcon, Square01Icon, AiBrain01Icon, Key01Icon } from "hugeicons-react";
import {
  Menubar,
  MenubarMenu,
  MenubarTrigger,
  MenubarContent,
  MenubarItem,
  MenubarSeparator,
  MenubarShortcut,
  MenubarSub,
  MenubarSubTrigger,
  MenubarSubContent,
} from "@/components/ui/menubar";
import { useTheme } from "@/state/theme";
import { nativeBridge, type McpStatus } from "@/lib/nativeBridge";
import { useToast } from "@/components/ui/use-toast";
import { useAgentPanel } from "@/agent/agentPanelStore";
import { cn } from "@/lib/utils";

export interface RecentProject {
  id: string;
  name: string;
  filePath: string;
  updatedAt: string;
}

export type AppMenuBarProps = {
  className?: string;
  /**
   * Renders in normal document flow instead of pinned below the window title bar.
   * Used when the menu bar is embedded inside a unified app bar.
   */
  inFlow?: boolean;
  /** Uses the compact menu set and sizing for the redesigned Studio title bar. */
  studioMode?: boolean;
  projectMode?: boolean;
  editorActionsRef?: React.MutableRefObject<EditorFileActions | null>;
  onSave?: () => void;
  onSaveAs?: () => void;
  onOpenProject?: () => void;
  onExport?: () => void;
  onBack?: () => void;
  onRevealFolder?: () => void;
  recentProjects?: RecentProject[];
  projectFilePath?: string | null;
  recordingsCount?: number;
  onStartRecording?: () => void;
  onPauseRecording?: () => void;
  onResumeRecording?: () => void;
  onStopRecording?: () => void;
  isRecording?: boolean;
  isPaused?: boolean;
};

export default function AppMenuBar({
  className,
  inFlow = false,
  studioMode = false,
  projectMode = false,
  editorActionsRef,
  onSave,
  onSaveAs,
  onOpenProject,
  onExport,
  onBack,
  onRevealFolder,
  recentProjects = [],
  projectFilePath,
  onStartRecording,
  onPauseRecording,
  onResumeRecording,
  onStopRecording,
  isRecording = false,
  isPaused = false,
}: AppMenuBarProps) {
  const { themePreference, setThemePreference } = useTheme();
  const noDragStyle = { WebkitAppRegion: "no-drag" as const } as React.CSSProperties;

  const getActions = useCallback((): EditorFileActions | null => {
    if (editorActionsRef?.current) return editorActionsRef.current;
    return null;
  }, [editorActionsRef]);

  const handleMinimizeToFloating = useCallback(() => {
    nativeBridge.minimizeToFloatingWindow();
  }, []);

  const handleClose = useCallback(() => {
    nativeBridge.closeMainWindow();
  }, []);

  // ── AI control (MCP server) ──
  const { toast } = useToast();
  const [mcpStatus, setMcpStatus] = useState<McpStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    void nativeBridge.mcpGetStatus().then((status) => {
      if (!cancelled) setMcpStatus(status);
    });
    const handleStatus = (status: McpStatus) => setMcpStatus(status);
    nativeBridge.onMcpStatus(handleStatus);
    return () => {
      cancelled = true;
      nativeBridge.offMcpStatus(handleStatus);
    };
  }, []);

  const handleToggleMcp = useCallback(async () => {
    const next = await nativeBridge.mcpSetEnabled(!mcpStatus?.enabled);
    if (!next) return;
    setMcpStatus(next);
    if (next.enabled && next.error) {
      toast({ title: "AI control could not start", description: next.error });
    } else if (next.enabled) {
      toast({
        title: "AI control is on",
        description: "Use Window > Copy MCP Setup to connect Claude or another AI app.",
      });
    }
  }, [mcpStatus?.enabled, toast]);

  const handleCopyMcpSetup = useCallback(async () => {
    if (await nativeBridge.mcpCopySetup()) {
      toast({
        title: "MCP setup copied",
        description: "Paste it into your AI app's MCP settings. It contains a private token.",
      });
    }
  }, [toast]);

  const handleResetMcpToken = useCallback(async () => {
    if (await nativeBridge.mcpResetToken()) {
      toast({
        title: "MCP token reset",
        description: "Connected AI apps must be set up again with the new token.",
      });
    }
  }, [toast]);

  const handleCheckUpdates = useCallback(() => {
    nativeBridge.restartToInstallUpdate();
  }, []);

  const menuBarClasses = inFlow
    ? "h-full rounded-none border-0 bg-transparent px-0 text-xs text-black/60 shadow-none dark:text-foreground/70"
    : "fixed left-0 right-0 top-9 z-[99] h-7 rounded-none border-0 border-b border-black/8 bg-white/95 px-2 text-xs text-black/60 shadow-[0_1px_0_rgba(0,0,0,0.04)] dark:border-border/8 dark:bg-background/90 dark:text-foreground/70";

  const menuTriggerClasses = cn(
    studioMode ? "h-9 text-[13px]" : "h-6 text-[11px]",
    "text-black/60 hover:bg-background/8 hover:text-black data-[state=open]:bg-background/8 data-[state=open]:text-black px-2.5 dark:text-foreground/70 dark:hover:bg-secondary/10 dark:hover:text-foreground dark:data-[state=open]:bg-white/10 dark:data-[state=open]:text-foreground",
  );

  const activeBadgeClasses = "ml-auto text-[10px] text-lime-600 dark:text-lime-400";

  return (
    <Menubar
      style={noDragStyle}
      className={cn(menuBarClasses, className)}
    >
      {/* ── File Menu ── */}
      <MenubarMenu>
        <MenubarTrigger className={menuTriggerClasses}>File</MenubarTrigger>
        <MenubarContent className="min-w-[200px]">
          {projectMode ? (
            <>
              <MenubarItem className="text-xs" disabled>
                <Video01Icon className="mr-2 h-3.5 w-3.5" />
                New Recording
                <MenubarShortcut>Ctrl+N</MenubarShortcut>
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem onClick={() => getActions()?.save()} className="text-xs">
                <SaveMoneyDollarIcon className="mr-2 h-3.5 w-3.5" />
                Save
                <MenubarShortcut>Ctrl+S</MenubarShortcut>
              </MenubarItem>
              <MenubarItem onClick={() => getActions()?.saveAs()} className="text-xs">
                <Copy01Icon className="mr-2 h-3.5 w-3.5" />
                Save As
                <MenubarShortcut>Ctrl+Shift+S</MenubarShortcut>
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem onClick={() => getActions()?.open()} className="text-xs">
                <FolderOpenIcon className="mr-2 h-3.5 w-3.5" />
                Open Project
                <MenubarShortcut>Ctrl+O</MenubarShortcut>
              </MenubarItem>
              {(recentProjects.length > 0 || getActions()?.recentProjects) && (
                <MenubarSub>
                  <MenubarSubTrigger className="text-xs">
                    <SquareArrowDiagonal01Icon className="mr-2 h-3.5 w-3.5" />
                    Recent Projects
                  </MenubarSubTrigger>
                  <MenubarSubContent className="min-w-[220px]">
                    {(getActions()?.recentProjects ?? recentProjects).slice(0, 5).map((rp) => (
                      <MenubarItem key={rp.filePath} onClick={() => getActions()?.open()} className="text-xs">
                        <span className="truncate max-w-48">{rp.name}</span>
                      </MenubarItem>
                    ))}
                  </MenubarSubContent>
                </MenubarSub>
              )}
              <MenubarSeparator />
              <MenubarItem className="text-xs" disabled>
                <Video01Icon className="mr-2 h-3.5 w-3.5" />
                Import Media
                <MenubarShortcut>Ctrl+I</MenubarShortcut>
              </MenubarItem>
              <MenubarItem onClick={() => getActions()?.export()} className="text-xs">
                <Download01Icon className="mr-2 h-3.5 w-3.5" />
                Export
                <MenubarShortcut>Ctrl+E</MenubarShortcut>
              </MenubarItem>
              <MenubarSeparator />
              {(projectFilePath || getActions()?.projectFilePath) && (
                <MenubarItem onClick={onRevealFolder} className="text-xs">
                  <Folder01Icon className="mr-2 h-3.5 w-3.5" />
                  Reveal Project Folder
                </MenubarItem>
              )}
              <MenubarItem className="text-xs" disabled>
                <Settings01Icon className="mr-2 h-3.5 w-3.5" />
                Project Settings
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem onClick={() => getActions()?.back()} className="text-xs">
                <Cancel01Icon className="mr-2 h-3.5 w-3.5" />
                Back to Home
              </MenubarItem>
            </>
          ) : (
            <>
              <MenubarItem onClick={handleCheckUpdates} className="text-xs">
                <Download01Icon className="mr-2 h-3.5 w-3.5" />
                Check for Updates...
              </MenubarItem>
            </>
          )}
          <MenubarSeparator />
          <MenubarItem onClick={handleClose} className="text-xs">
            <Logout01Icon className="mr-2 h-3.5 w-3.5" />
            Quit ScreenRec
            <MenubarShortcut>Alt+F4</MenubarShortcut>
          </MenubarItem>
        </MenubarContent>
      </MenubarMenu>

      {/* ── Recording Menu (studio only) ── */}
      {!projectMode && (
        <MenubarMenu>
          <MenubarTrigger className={menuTriggerClasses}>Recording</MenubarTrigger>
          <MenubarContent className="min-w-[180px]">
            <MenubarItem
              onClick={onStartRecording}
              disabled={isRecording}
              className="text-xs"
            >
              <CircleIcon className="mr-2 h-3.5 w-3.5" />
              Start Recording
              <MenubarShortcut>Ctrl+R</MenubarShortcut>
            </MenubarItem>
            <MenubarItem
              onClick={onPauseRecording}
              disabled={!isRecording || isPaused}
              className="text-xs"
            >
              <PauseIcon className="mr-2 h-3.5 w-3.5" />
              Pause Recording
              <MenubarShortcut>Ctrl+Shift+P</MenubarShortcut>
            </MenubarItem>
            <MenubarItem
              onClick={onResumeRecording}
              disabled={!isPaused}
              className="text-xs"
            >
              <PlayIcon className="mr-2 h-3.5 w-3.5" />
              Resume Recording
            </MenubarItem>
            <MenubarSeparator />
            <MenubarItem
              onClick={onStopRecording}
              disabled={!isRecording && !isPaused}
              className="text-xs"
            >
              <Square01Icon className="mr-2 h-3.5 w-3.5" />
              Stop Recording
              <MenubarShortcut>Ctrl+Shift+S</MenubarShortcut>
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>
      )}

      {/* ── Edit Menu (project only) ── */}
      {projectMode && (
        <MenubarMenu>
          <MenubarTrigger className={menuTriggerClasses}>Edit</MenubarTrigger>
          <MenubarContent className="min-w-[180px]">
            <MenubarItem className="text-xs" disabled>
              <Undo02Icon className="mr-2 h-3.5 w-3.5" />
              Undo
              <MenubarShortcut>Ctrl+Z</MenubarShortcut>
            </MenubarItem>
            <MenubarItem className="text-xs" disabled>
              <Redo02Icon className="mr-2 h-3.5 w-3.5" />
              Redo
              <MenubarShortcut>Ctrl+Y</MenubarShortcut>
            </MenubarItem>
            <MenubarSeparator />
            <MenubarItem className="text-xs" disabled>
              <Scissor01Icon className="mr-2 h-3.5 w-3.5" />
              Cut
              <MenubarShortcut>Ctrl+X</MenubarShortcut>
            </MenubarItem>
            <MenubarItem className="text-xs" disabled>
              <ClipboardIcon className="mr-2 h-3.5 w-3.5" />
              Copy
              <MenubarShortcut>Ctrl+C</MenubarShortcut>
            </MenubarItem>
            <MenubarItem className="text-xs" disabled>
              <FilePasteIcon className="mr-2 h-3.5 w-3.5" />
              Paste
              <MenubarShortcut>Ctrl+V</MenubarShortcut>
            </MenubarItem>
            <MenubarSeparator />
            <MenubarItem className="text-xs" disabled>
              <Delete02Icon className="mr-2 h-3.5 w-3.5" />
              Delete
              <MenubarShortcut>Del</MenubarShortcut>
            </MenubarItem>
            <MenubarItem className="text-xs" disabled>
              Select All
              <MenubarShortcut>Ctrl+A</MenubarShortcut>
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>
      )}

      {/* ── View Menu ── */}
      <MenubarMenu>
        <MenubarTrigger className={menuTriggerClasses}>View</MenubarTrigger>
        <MenubarContent className="min-w-[200px]">
          {projectMode ? (
            <>
              <MenubarItem className="text-xs" disabled>
                <SidebarRight01Icon className="mr-2 h-3.5 w-3.5" />
                Show Inspector
                <MenubarShortcut>Ctrl+Shift+I</MenubarShortcut>
              </MenubarItem>
              <MenubarItem className="text-xs" disabled>
                <LayoutTwoColumnIcon className="mr-2 h-3.5 w-3.5" />
                Show Timeline
                <MenubarShortcut>Ctrl+T</MenubarShortcut>
              </MenubarItem>
              <MenubarItem className="text-xs" disabled>
                <Image02Icon className="mr-2 h-3.5 w-3.5" />
                Connections
                <MenubarShortcut>Ctrl+Shift+A</MenubarShortcut>
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem className="text-xs" disabled>
                <Maximize01Icon className="mr-2 h-3.5 w-3.5" />
                Toggle Fullscreen
                <MenubarShortcut>F11</MenubarShortcut>
              </MenubarItem>
              <MenubarItem className="text-xs" disabled>
                <ZoomInAreaIcon className="mr-2 h-3.5 w-3.5" />
                Zoom In
                <MenubarShortcut>Ctrl+=</MenubarShortcut>
              </MenubarItem>
              <MenubarItem className="text-xs" disabled>
                <ZoomOutAreaIcon className="mr-2 h-3.5 w-3.5" />
                Zoom Out
                <MenubarShortcut>Ctrl+-</MenubarShortcut>
              </MenubarItem>
              <MenubarItem className="text-xs" disabled>
                <Layout01Icon className="mr-2 h-3.5 w-3.5" />
                Reset Layout
              </MenubarItem>
              <MenubarSeparator />
            </>
          ) : null}
          <MenubarItem
            onClick={() => setThemePreference("system")}
            className="text-xs"
          >
            <ComputerIcon className="mr-2 h-3.5 w-3.5" />
            System Theme
            {themePreference === "system" && (
              <span className={activeBadgeClasses}>Active</span>
            )}
          </MenubarItem>
          <MenubarItem
            onClick={() => setThemePreference("light")}
            className="text-xs"
          >
            <Sun01Icon className="mr-2 h-3.5 w-3.5" />
            Light Theme
            {themePreference === "light" && (
              <span className={activeBadgeClasses}>Active</span>
            )}
          </MenubarItem>
          <MenubarItem
            onClick={() => setThemePreference("dark")}
            className="text-xs"
          >
            <Moon01Icon className="mr-2 h-3.5 w-3.5" />
            Dark Theme
            {themePreference === "dark" && (
              <span className={activeBadgeClasses}>Active</span>
            )}
          </MenubarItem>
        </MenubarContent>
      </MenubarMenu>

      {/* ── Tools Menu (project only) ── */}
      {projectMode && (
        <MenubarMenu>
          <MenubarTrigger className={menuTriggerClasses}>Tools</MenubarTrigger>
          <MenubarContent className="min-w-[200px]">
            <MenubarItem className="text-xs" disabled>
              <Settings01Icon className="mr-2 h-3.5 w-3.5" />
              Preferences
              <MenubarShortcut>Ctrl+,</MenubarShortcut>
            </MenubarItem>
            <MenubarItem className="text-xs" disabled>
              <KeyboardIcon className="mr-2 h-3.5 w-3.5" />
              Keyboard Shortcuts
              <MenubarShortcut>Ctrl+K</MenubarShortcut>
            </MenubarItem>
            <MenubarSeparator />
            <MenubarItem className="text-xs" disabled>
              <Wrench01Icon className="mr-2 h-3.5 w-3.5" />
              Developer Tools
            </MenubarItem>
            <MenubarItem className="text-xs" disabled>
              <DashboardSpeed01Icon className="mr-2 h-3.5 w-3.5" />
              Performance Monitor
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>
      )}

      {/* ── Window Menu ── */}
      <MenubarMenu>
        <MenubarTrigger className={menuTriggerClasses}>Window</MenubarTrigger>
        <MenubarContent className="min-w-[180px]">
          <MenubarItem onClick={handleMinimizeToFloating} className="text-xs">
            <Minimize02Icon className="mr-2 h-3.5 w-3.5" />
            Minimize to Floating
            <MenubarShortcut>Ctrl+M</MenubarShortcut>
          </MenubarItem>
          <MenubarSeparator />
          <MenubarItem className="text-xs" disabled>
            <PictureInPictureOnIcon className="mr-2 h-3.5 w-3.5" />
            Always on Top
          </MenubarItem>
          <MenubarSeparator />
          <MenubarItem onClick={() => useAgentPanel.getState().toggle()} className="text-xs">
            <AiBrain01Icon className="mr-2 h-3.5 w-3.5" />
            AI Agent
            <MenubarShortcut>Ctrl+J</MenubarShortcut>
          </MenubarItem>
          {mcpStatus && (
            <>
              <MenubarSeparator />
              <MenubarItem onClick={handleToggleMcp} className="text-xs">
                <AiBrain01Icon className="mr-2 h-3.5 w-3.5" />
                AI Control (MCP)
                {mcpStatus.enabled && (
                  <span className={mcpStatus.running ? activeBadgeClasses : "ml-auto text-[10px] text-red-500"}>
                    {mcpStatus.running ? "On" : "Error"}
                  </span>
                )}
              </MenubarItem>
              <MenubarItem onClick={handleCopyMcpSetup} className="text-xs" disabled={!mcpStatus.enabled}>
                <Copy01Icon className="mr-2 h-3.5 w-3.5" />
                Copy MCP Setup
              </MenubarItem>
              <MenubarItem onClick={handleResetMcpToken} className="text-xs" disabled={!mcpStatus.enabled}>
                <Key01Icon className="mr-2 h-3.5 w-3.5" />
                Reset MCP Token
              </MenubarItem>
            </>
          )}
        </MenubarContent>
      </MenubarMenu>

      {/* ── Help Menu ── */}
      <MenubarMenu>
        <MenubarTrigger className={menuTriggerClasses}>Help</MenubarTrigger>
        <MenubarContent className="min-w-[180px]">
          <MenubarItem className="text-xs" disabled>
            <BookOpen01Icon className="mr-2 h-3.5 w-3.5" />
            Documentation
          </MenubarItem>
          <MenubarItem className="text-xs" disabled>
            <Mortarboard01Icon className="mr-2 h-3.5 w-3.5" />
            Tutorials
          </MenubarItem>
          <MenubarSeparator />
          <MenubarItem className="text-xs">
            <HelpCircleIcon className="mr-2 h-3.5 w-3.5" />
            Report Issue
          </MenubarItem>
          <MenubarItem onClick={handleCheckUpdates} className="text-xs">
            <RefreshIcon className="mr-2 h-3.5 w-3.5" />
            Check for Updates...
          </MenubarItem>
          <MenubarItem className="text-xs">
            <InformationCircleIcon className="mr-2 h-3.5 w-3.5" />
            About ScreenRec
          </MenubarItem>
        </MenubarContent>
      </MenubarMenu>
    </Menubar>
  );
}
