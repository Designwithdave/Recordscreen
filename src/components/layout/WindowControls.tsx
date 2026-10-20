import { useCallback, useEffect, useState } from "react";
import { Cancel01Icon, MinusSignIcon, Square01Icon } from "hugeicons-react";
import { isElectron, nativeBridge } from "@/lib/nativeBridge";
import { cn } from "@/lib/utils";

const noDragStyle = { WebkitAppRegion: "no-drag" } as React.CSSProperties;

type WindowControlsShape = "square" | "circle";

export type WindowControlsProps = {
  shape?: WindowControlsShape;
  showMinimize?: boolean;
  showMaximize?: boolean;
  showClose?: boolean;
  className?: string;
};

const SHAPE_CLASSES: Record<WindowControlsShape, string> = {
  square: "h-8 w-10",
  circle: "h-5 w-5 rounded-full",
};

const GLYPH_CLASSES: Record<WindowControlsShape, string> = {
  square: "h-3.5 w-3.5",
  circle: "h-2.5 w-2.5",
};

function WindowControlButton({
  shape,
  onClick,
  className,
  children,
  label,
}: {
  shape: WindowControlsShape;
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      style={noDragStyle}
      className={cn(
        "flex items-center justify-center",
        SHAPE_CLASSES[shape],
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

export default function WindowControls({
  shape = "square",
  showMinimize = true,
  showMaximize = true,
  showClose = true,
  className,
}: WindowControlsProps) {
  const [maximized, setMaximized] = useState(false);

  const syncMaximizeState = useCallback(async () => {
    if (isElectron()) {
      setMaximized(await nativeBridge.isMaximized());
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
    <div
      className={cn(
        "flex items-center",
        shape === "circle" ? "gap-1.5" : "h-full",
        className,
      )}
    >
      {showMinimize && (
        <WindowControlButton shape={shape} onClick={handleMinimize} label="Minimize">
          <MinusSignIcon className={GLYPH_CLASSES[shape]} />
        </WindowControlButton>
      )}
      {showMaximize && (
        <WindowControlButton
          shape={shape}
          onClick={handleMaximize}
          label={maximized ? "Restore" : "Maximize"}
        >
          <Square01Icon
            className={cn(
              GLYPH_CLASSES[shape],
              shape === "square" && cn("h-3 w-3", maximized && "rotate-45 scale-90"),
            )}
          />
        </WindowControlButton>
      )}
      {showClose && (
        <WindowControlButton
          shape={shape}
          onClick={handleClose}
          label="Close"
          className="hover:bg-red-500/80 hover:text-foreground"
        >
          <Cancel01Icon className={GLYPH_CLASSES[shape]} />
        </WindowControlButton>
      )}
    </div>
  );
}