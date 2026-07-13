import { type CSSProperties } from "react";
import { ComputerIcon, Moon01Icon, Sun01Icon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTheme, type ThemePreference } from "@/state/theme";

type ThemeSwitcherProps = {
  className?: string;
  nonDraggable?: boolean;
};

type NonDragStyle = CSSProperties & {
  WebkitAppRegion: "no-drag";
};

const nonDragStyle: NonDragStyle = { WebkitAppRegion: "no-drag" };

export default function ThemeSwitcher({ className, nonDraggable = false }: ThemeSwitcherProps) {
  const { themePreference, setThemePreference, resolvedTheme } = useTheme();

  return (
    <Select value={themePreference} onValueChange={(value) => setThemePreference(value as ThemePreference)}>
      <SelectTrigger
        aria-label="Theme preference"
        style={nonDraggable ? nonDragStyle : undefined}
        className={cn(
          "h-9 w-[132px] rounded-xl border px-3 text-xs font-medium",
          resolvedTheme === "dark"
            ? "border-border/10 bg-secondary text-foreground/80"
            : "border-black/10 bg-white/70 text-black/72",
          className,
        )}
      >
        <SelectValue placeholder="Theme" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="system">
          <span className="flex items-center gap-2">
            <ComputerIcon className="h-3.5 w-3.5" />
            System
          </span>
        </SelectItem>
        <SelectItem value="light">
          <span className="flex items-center gap-2">
            <Sun01Icon className="h-3.5 w-3.5" />
            Light
          </span>
        </SelectItem>
        <SelectItem value="dark">
          <span className="flex items-center gap-2">
            <Moon01Icon className="h-3.5 w-3.5" />
            Dark
          </span>
        </SelectItem>
      </SelectContent>
    </Select>
  );
}
