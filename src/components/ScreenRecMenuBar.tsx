import { useCallback } from "react";
import {
  Monitor,
  Moon,
  Sun,
  Download,
  CircleHelp,
  Info,
  ExternalLink,
  LogOut,
} from "lucide-react";
import {
  Menubar,
  MenubarMenu,
  MenubarTrigger,
  MenubarContent,
  MenubarItem,
  MenubarSeparator,
  MenubarShortcut,
} from "@/components/ui/menubar";
import { useTheme } from "@/state/theme";
import { nativeBridge } from "@/lib/nativeBridge";
import { cn } from "@/lib/utils";

type ScreenRecMenuBarProps = {
  className?: string;
};

export default function ScreenRecMenuBar({ className }: ScreenRecMenuBarProps) {
  const { themePreference, setThemePreference } = useTheme();
  const noDragStyle = { WebkitAppRegion: "no-drag" as const } as React.CSSProperties;

  const handleMinimizeToFloating = useCallback(() => {
    nativeBridge.minimizeToFloatingWindow();
  }, []);

  const handleClose = useCallback(() => {
    nativeBridge.closeMainWindow();
  }, []);

  const handleCheckUpdates = useCallback(() => {
    // Trigger update check — the app already listens for updater events
    nativeBridge.restartToInstallUpdate();
  }, []);

  return (
    <Menubar
      style={noDragStyle}
      className={cn(
        "h-7 rounded-none border-0 border-b border-white/8 bg-zinc-950/90 px-2 text-xs text-white/70",
        className,
      )}
    >
      <MenubarMenu>
        <MenubarTrigger className="h-6 text-[11px] text-white/70 hover:bg-white/10 hover:text-white data-[state=open]:bg-white/10 data-[state=open]:text-white px-2.5">
          File
        </MenubarTrigger>
        <MenubarContent className="min-w-[160px]">
          <MenubarItem onClick={handleMinimizeToFloating} className="text-xs">
            <Monitor className="mr-2 h-3.5 w-3.5" />
            Minimize to Floating
            <MenubarShortcut>Ctrl+M</MenubarShortcut>
          </MenubarItem>
          <MenubarSeparator />
          <MenubarItem onClick={handleCheckUpdates} className="text-xs">
            <Download className="mr-2 h-3.5 w-3.5" />
            Check for Updates...
          </MenubarItem>
          <MenubarSeparator />
          <MenubarItem onClick={handleClose} className="text-xs">
            <LogOut className="mr-2 h-3.5 w-3.5" />
            Quit ScreenRec
            <MenubarShortcut>Alt+F4</MenubarShortcut>
          </MenubarItem>
        </MenubarContent>
      </MenubarMenu>

      <MenubarMenu>
        <MenubarTrigger className="h-6 text-[11px] text-white/70 hover:bg-white/10 hover:text-white data-[state=open]:bg-white/10 data-[state=open]:text-white px-2.5">
          View
        </MenubarTrigger>
        <MenubarContent className="min-w-[160px]">
          <MenubarItem
            onClick={() => setThemePreference("system")}
            className="text-xs"
          >
            <Monitor className="mr-2 h-3.5 w-3.5" />
            System Theme
            {themePreference === "system" && <span className="ml-auto text-[10px] text-purple-400">Active</span>}
          </MenubarItem>
          <MenubarItem
            onClick={() => setThemePreference("light")}
            className="text-xs"
          >
            <Sun className="mr-2 h-3.5 w-3.5" />
            Light Theme
            {themePreference === "light" && <span className="ml-auto text-[10px] text-purple-400">Active</span>}
          </MenubarItem>
          <MenubarItem
            onClick={() => setThemePreference("dark")}
            className="text-xs"
          >
            <Moon className="mr-2 h-3.5 w-3.5" />
            Dark Theme
            {themePreference === "dark" && <span className="ml-auto text-[10px] text-purple-400">Active</span>}
          </MenubarItem>
        </MenubarContent>
      </MenubarMenu>

      <MenubarMenu>
        <MenubarTrigger className="h-6 text-[11px] text-white/70 hover:bg-white/10 hover:text-white data-[state=open]:bg-white/10 data-[state=open]:text-white px-2.5">
          Help
        </MenubarTrigger>
        <MenubarContent className="min-w-[160px]">
          <MenubarItem className="text-xs">
            <Info className="mr-2 h-3.5 w-3.5" />
            About ScreenRec
          </MenubarItem>
          <MenubarItem className="text-xs">
            <ExternalLink className="mr-2 h-3.5 w-3.5" />
            Documentation
          </MenubarItem>
          <MenubarItem className="text-xs">
            <CircleHelp className="mr-2 h-3.5 w-3.5" />
            Report Issue
          </MenubarItem>
        </MenubarContent>
      </MenubarMenu>
    </Menubar>
  );
}
