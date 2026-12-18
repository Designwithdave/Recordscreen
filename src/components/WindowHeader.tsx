import { isElectron } from "@/lib/nativeBridge";
import { cn } from "@/lib/utils";
import WindowControls from "./layout/WindowControls";

const dragRegionStyle = { WebkitAppRegion: "drag" } as React.CSSProperties;

type WindowHeaderProps = {
  showMaximize?: boolean;
  showMinimize?: boolean;
  showClose?: boolean;
  className?: string;
  minimal?: boolean;
};

export default function WindowHeader({
  showMaximize = true,
  showMinimize = true,
  showClose = true,
  className,
  minimal = false,
}: WindowHeaderProps) {
  if (!isElectron()) return null;

  return (
    <header
      style={dragRegionStyle}
      className={cn(
        "fixed top-0 left-0 right-0 z-[100] flex h-7 items-center justify-between",
        "bg-panel border-b border-line",
        "select-none",
        className,
      )}
      aria-label="Window title bar"
    >
      {minimal ? (
        <div style={dragRegionStyle} className="h-full min-w-0 flex-1" aria-hidden="true" />
      ) : (
        <div
          style={dragRegionStyle}
          className="flex h-full min-w-0 flex-1 items-center gap-2 pl-3"
        >
          <img src="./images/brand-mark.png" alt="ScreenRec" className="h-5 w-5 dark:invert" />
          <span style={dragRegionStyle} className="text-xs font-semibold tracking-tight text-text-2">
            ScreenRec
          </span>
        </div>
      )}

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
