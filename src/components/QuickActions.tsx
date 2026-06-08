import {
  Monitor,
  Sun,
  Moon,
  Share2,
  Settings,
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import type { ThemePreference } from "@/state/theme";
import ExportButton from "@/components/ExportButton";
import TimelineStatus from "@/components/TimelineStatus";

export type QuickActionsProps = {
  isDark: boolean;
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
  isDark,
  themePreference,
  onThemeChange,
  timelineCurrentTime,
  timelineDuration,
  onShare,
  onSettings,
  onExport,
  className,
}: QuickActionsProps) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      {/* Group: Timeline */}
      <TimelineStatus
        currentTime={timelineCurrentTime}
        duration={timelineDuration}
        isDark={isDark}
      />

      {/* Separator */}
      <div className={cn("h-7 w-px", isDark ? "bg-white/10" : "bg-black/10")} />

      {/* Group: Theme */}
      <Select value={themePreference} onValueChange={(v) => onThemeChange(v as ThemePreference)}>
        <SelectTrigger
          aria-label="Theme preference"
          className={cn(
            "h-9 w-[120px] rounded-xl border px-3 text-xs font-medium",
            isDark
              ? "border-white/10 bg-white/[0.04] text-white/70"
              : "border-black/10 bg-black/[0.02] text-black/60",
          )}
        >
          <SelectValue placeholder="Theme" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="system">
            <span className="flex items-center gap-2 text-xs">
              <Monitor className="h-3.5 w-3.5" />
              System
            </span>
          </SelectItem>
          <SelectItem value="light">
            <span className="flex items-center gap-2 text-xs">
              <Sun className="h-3.5 w-3.5" />
              Light
            </span>
          </SelectItem>
          <SelectItem value="dark">
            <span className="flex items-center gap-2 text-xs">
              <Moon className="h-3.5 w-3.5" />
              Dark
            </span>
          </SelectItem>
        </SelectContent>
      </Select>

      {/* Group: Quick actions */}
      <Button
        variant="ghost"
        size="icon"
        className="h-9 w-9 rounded-xl"
        title="Share"
        onClick={onShare}
      >
        <Share2 className={cn("h-4 w-4", isDark ? "text-white/50" : "text-black/40")} />
      </Button>

      <Button
        variant="ghost"
        size="icon"
        className="h-9 w-9 rounded-xl"
        title="Settings"
        onClick={onSettings}
      >
        <Settings className={cn("h-4 w-4", isDark ? "text-white/50" : "text-black/40")} />
      </Button>

      {/* Separator */}
      <div className={cn("h-7 w-px", isDark ? "bg-white/10" : "bg-black/10")} />

      {/* Primary action */}
      <ExportButton onClick={onExport} />
    </div>
  );
}
