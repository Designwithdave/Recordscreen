import { useCallback, useEffect, useState } from "react";
import { MinusSignIcon, Square01Icon, Cancel01Icon, Copy01Icon } from "hugeicons-react";
import { nativeBridge, isElectron } from "@/lib/nativeBridge";
import { cn } from "@/lib/utils";

const dragRegionStyle = { WebkitAppRegion: "drag" } as React.CSSProperties;
const noDragStyle = { WebkitAppRegion: "no-drag" } as React.CSSProperties;

type WindowHeaderProps = {
  showMaximize?: boolean;
  showMinimize?: boolean;
  showClose?: boolean;
  className?: string;
};

function HeaderButton({
  onClick,
  className,
  children,
  "aria-label": ariaLabel,
}: {
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
  "aria-label": string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      style={noDragStyle}
      className={cn(
        "flex h-8 w-10 items-center justify-center",
        "text-foreground/60 hover:bg-secondary/10 hover:text-foreground",
        "transition-colors duration-100",
        "focus:outline-none focus:ring-1 focus:ring-white/20",
        "cursor-pointer select-none",
        className,
      )}
    >
      {children}
    </button>
  );
}

export default function WindowHeader({
  showMaximize = true,
  showMinimize = true,
  showClose = true,
  className,
}: WindowHeaderProps) {
  const [maximized, setMaximized] = useState(false);

  const syncMaximizeState = useCallback(async () => {
    if (isElectron()) {
      const state = await nativeBridge.isMaximized();
      setMaximized(state);
    }
  }, []);

  useEffect(() => {
    void syncMaximizeState();

    const handleResize = () => {
      void syncMaximizeState();
    };

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [syncMaximizeState]);

  const handleMinimize = useCallback(() => {
    nativeBridge.minimizeWindow();
  }, []);

  const handleMaximize = useCallback(() => {
    nativeBridge.maximizeWindow();
    void syncMaximizeState();
  }, [syncMaximizeState]);

  const handleClose = useCallback(() => {
    nativeBridge.closeMainWindow();
  }, []);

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
        <div className="h-5 w-5 rounded-md bg-gradient-to-br from-lime-500 to-blue-600 flex items-center justify-center">
          <Copy01Icon className="h-3 w-3 text-foreground" />
        </div>
        <span
          style={dragRegionStyle}
          className="text-xs font-semibold text-foreground/70 tracking-tight"
        >
          ScreenRec
        </span>
      </div>

      <div className="flex items-center h-full" style={noDragStyle}>
        {showMinimize && (
          <HeaderButton onClick={handleMinimize} aria-label="Minimize">
            <MinusSignIcon className="h-3.5 w-3.5" />
          </HeaderButton>
        )}
        {showMaximize && (
          <HeaderButton onClick={handleMaximize} aria-label={maximized ? "Restore" : "Maximize"}>
            <Square01Icon className={cn("h-3 w-3", maximized && "rotate-45 scale-90")} />
          </HeaderButton>
        )}
        {showClose && (
          <HeaderButton
            onClick={handleClose}
            aria-label="Close"
            className="hover:bg-red-500/80 hover:text-foreground"
          >
            <Cancel01Icon className="h-3.5 w-3.5" />
          </HeaderButton>
        )}
      </div>
    </header>
  );
}
