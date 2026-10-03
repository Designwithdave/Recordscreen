import { isElectron } from "@/lib/nativeBridge";
import { cn } from "@/lib/utils";
import WindowControls from "./layout/WindowControls";

const dragRegionStyle = { WebkitAppRegion: "drag" } as React.CSSProperties;

type WindowHeaderProps = {
  showMaximize?: boolean;
  showMinimize?: boolean;
  showClose?: boolean;
  className?: string;
};

export default function WindowHeader({
  showMaximize = true,
  showMinimize = true,
  showClose = true,
  className,
}: WindowHeaderProps) {
  if (!isElectron()) return null;

  return (
    <header
      style={dragRegionStyle}
      className={cn(
        "fixed top-0 left-0 right-0 z-[100] flex h-9 items-center justify-between",
        "bg-background/90 backdrop-blur-xl border-b border-border/8",
        "select-none",
        className,
      )}
    >
      <div
        style={dragRegionStyle}
        className="flex items-center gap-2 pl-3 h-full flex-1 min-w-0"
      >
        <img src="./images/icon.ico" alt="ScreenRec" className="h-5 w-5" />
        <span
          style={dragRegionStyle}
          className="text-xs font-semibold text-foreground/70 tracking-tight"
        >
          ScreenRec
        </span>
      </div>

      <div>
        <WindowControls
          shape="square"
          showMinimize={showMinimize}
          showMaximize={showMaximize}
          showClose={showClose}
        />
      </div>
    </header>
  );
}