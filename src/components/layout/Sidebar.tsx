import type { ReactNode } from "react";
import {
  ComputerIcon,
  Mic01Icon,
  Video01Icon,
  PictureInPictureOnIcon,
  Settings02Icon,
} from "hugeicons-react";
import { cn } from "@/lib/utils";

export type SidebarCardTone = "screen" | "audio" | "camera";

export type SidebarProps = {
  title?: string;
  subtitle?: string;
  onStartRecording?: () => void;
  onOpenFloating?: () => void;
  onOpenSettings?: () => void;
  isRecording?: boolean;
  /** Renders the built-in Screen Source / Audio / Camera placeholders. */
  showCards?: boolean;
  /** Appended after the built-in settings cards. */
  children?: ReactNode;
  className?: string;
};

const cardBase =
  "rounded-2xl border border-border/8 bg-secondary p-3 transition-[background-color,border-color] duration-200 ease-out";

const cardIcon = "h-7 w-7 rounded-lg bg-accent border border-border/8 flex items-center justify-center shrink-0";

const CARD_TONES: Record<SidebarCardTone, { Icon: typeof ComputerIcon; className: string }> = {
  screen: { Icon: ComputerIcon, className: "text-lime-500" },
  audio: { Icon: Mic01Icon, className: "text-blue-500" },
  camera: { Icon: Video01Icon, className: "text-emerald-500" },
};

function SettingsCard({
  tone,
  label,
  value,
  children,
}: {
  tone: SidebarCardTone;
  label: string;
  value: string;
  children?: ReactNode;
}) {
  const { Icon, className: iconClassName } = CARD_TONES[tone];

  return (
    <section className={cn(cardBase, "space-y-2")}>
      <div className="flex items-center gap-2.5">
        <div className={cardIcon}>
          <Icon className={cn("h-3.5 w-3.5", iconClassName)} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] uppercase tracking-[0.16em] text-foreground/55">{label}</p>
          <p className="truncate text-xs font-medium text-foreground/80">{value}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

export default function Sidebar({
  title = "ScreenRec",
  subtitle = "Studio",
  onStartRecording,
  onOpenFloating,
  onOpenSettings,
  isRecording = false,
  showCards = true,
  children,
  className,
}: SidebarProps) {
  return (
    <aside
      className={cn(
        "flex w-80 shrink-0 flex-col overflow-y-auto border-r border-border bg-background",
        className,
      )}
    >
      {/* Logo */}
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3 mb-1">
        <div className="flex min-w-0 shrink items-center gap-2.5">
          <img src="./images/brand-mark.png" alt="" className="h-7 w-7 shrink-0 dark:invert" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight text-foreground">{title}</p>
            <p className="truncate text-[11px] text-foreground/45">{subtitle}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          disabled={!onOpenSettings}
          title="Settings"
          aria-label="Settings"
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
            "text-foreground/60 transition-[background-color,color,transform] duration-150 ease-out",
            "hover:bg-secondary hover:text-foreground active:scale-[0.98]",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
            !onOpenSettings && "cursor-not-allowed opacity-50",
          )}
        >
          <Settings02Icon className="h-4 w-4" />
        </button>
      </div>

      {/* Primary actions — record and floating only; settings lives in the header */}
      <div className="flex w-full shrink-0 items-center gap-2 px-4 pb-3">
        <button
          type="button"
          onClick={onStartRecording}
          disabled={!onStartRecording}
          className={cn(
            "flex h-10 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full px-4",
            "bg-foreground text-background text-sm font-semibold",
            "transition-[background-color,transform,opacity] duration-150 ease-out",
            "hover:bg-foreground/90 active:scale-[0.98]",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
            !onStartRecording && "cursor-not-allowed opacity-50",
          )}
        >
          <span className={cn("h-2 w-2 shrink-0 rounded-full bg-red-500", isRecording && "animate-pulse")} />
          <span className="whitespace-nowrap">{isRecording ? "Recording" : "Start Recording"}</span>
        </button>
        <button
          type="button"
          onClick={onOpenFloating}
          disabled={!onOpenFloating}
          title="Minimize to floating window"
          className={cn(
            "flex h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border px-3 py-2",
            "text-xs font-medium text-foreground/70",
            "transition-[background-color,color,border-color,transform] duration-150 ease-out",
            "hover:border-border/20 hover:bg-secondary hover:text-foreground active:scale-[0.98]",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
            !onOpenFloating && "cursor-not-allowed opacity-50",
          )}
        >
          <PictureInPictureOnIcon className="h-3.5 w-3.5 shrink-0" />
          Floating
        </button>
      </div>

      {/* Settings cards */}
      <div className="space-y-2.5 px-4 pb-4">
        {showCards && (
          <>
            <SettingsCard tone="screen" label="Screen Source" value="Select a source" />
            <SettingsCard tone="audio" label="Audio" value="Default Microphone" />
            <SettingsCard tone="camera" label="Camera" value="Disabled" />
          </>
        )}
        {children}
      </div>
    </aside>
  );
}
