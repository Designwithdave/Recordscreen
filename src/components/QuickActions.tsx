import { ComputerIcon, Sun01Icon, Moon01Icon, Share01Icon, Settings01Icon } from "hugeicons-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ThemePreference } from "@/state/theme";
import ExportButton from "@/components/ExportButton";
import TimelineStatus from "@/components/TimelineStatus";

export type QuickActionsProps = {
  themePreference: ThemePreference;
  onThemeChange: (value: ThemePreference) => void;
  timelineCurrentTime: string;
  timelineDuration: string;
  onShare?: () => void;
  onSettings?: () => void;
  onExport: () => void;
  className?: string;
};

export default function QuickActions({
  themePreference,
  onThemeChange,
  timelineCurrentTime,
  timelineDuration,
  onShare,
  onSettings,
  onExport,
  className,
}: QuickActionsProps) {
  const iconBtnClass = cn(
    "h-9 w-9 rounded-xl transition-colors duration-100 text-black/35 hover:text-black/65 hover:bg-background/6 dark:text-foreground/40 dark:hover:text-foreground/80 dark:hover:bg-secondary/8",
  );

  const sepClass = cn("h-7 w-px bg-background/8 dark:bg-white/8");

  return (
    <div className={cn("flex items-center gap-3", className)}>
      {/* Group 1: Timeline */}
      <TimelineStatus
        currentTime={timelineCurrentTime}
        duration={timelineDuration}
      />

      {/* Separator */}
      <div className={sepClass} />

      {/* Group 2: Theme */}
      <Select value={themePreference} onValueChange={(v) => onThemeChange(v as ThemePreference)}>
        <SelectTrigger
          aria-label="Theme preference"
          className={cn(
            "h-9 w-[120px] rounded-xl border px-3 text-xs font-medium transition-colors",
            "border-black/8 bg-background/[0.02] text-black/50 hover:border-black/15 dark:border-border/8 dark:bg-secondary dark:text-foreground/60 dark:hover:border-border/15",
          )}
        >
          <SelectValue placeholder="Theme" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="system">
            <span className="flex items-center gap-2 text-xs">
              <ComputerIcon className="h-3.5 w-3.5" />
              System
            </span>
          </SelectItem>
          <SelectItem value="light">
            <span className="flex items-center gap-2 text-xs">
              <Sun01Icon className="h-3.5 w-3.5" />
              Light
            </span>
          </SelectItem>
          <SelectItem value="dark">
            <span className="flex items-center gap-2 text-xs">
              <Moon01Icon className="h-3.5 w-3.5" />
              Dark
            </span>
          </SelectItem>
        </SelectContent>
      </Select>

      {/* Group 3: Quick action icons */}
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className={iconBtnClass}
          title="Share"
          onClick={onShare}
          aria-label="Share"
        >
          <Share01Icon className="h-4 w-4" />
        </Button>

        <Button
          variant="ghost"
          size="icon"
          className={iconBtnClass}
          title="Settings"
          onClick={onSettings}
          aria-label="Settings"
        >
          <Settings01Icon className="h-4 w-4" />
        </Button>
      </div>

      {/* Separator */}
      <div className={sepClass} />

      {/* Group 4: Primary CTA */}
      <ExportButton onClick={onExport} />
    </div>
  );
}
