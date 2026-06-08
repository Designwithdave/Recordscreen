import {
  Clock,
  Folder,
  Video,
  Image as ImageIcon,
  Pencil,
  Copy,
  ExternalLink,
  Settings,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type ProjectMetadata = {
  name: string;
  filePath?: string | null;
  lastSavedLabel: string;
  recordingsCount: number;
  screenshotsCount: number;
};

export type ProjectDropdownProps = {
  metadata: ProjectMetadata;
  isDark: boolean;
  trigger: React.ReactNode;
  onRename?: () => void;
  onDuplicate?: () => void;
  onRevealInFolder?: () => void;
  onProjectSettings?: () => void;
};

function getDirectoryLabel(filePath?: string | null): string {
  if (!filePath) return "Not saved to disk";
  const normalized = filePath.replace(/\\/g, "/");
  const slashIndex = normalized.lastIndexOf("/");
  if (slashIndex <= 0) return normalized;
  const dir = normalized.slice(0, slashIndex);
  const parts = dir.split("/");
  if (parts.length <= 2) return dir;
  return `.../${parts.slice(-2).join("/")}`;
}

function getFileName(filePath?: string | null): string {
  if (!filePath) return "";
  const normalized = filePath.replace(/\\/g, "/");
  const slashIndex = normalized.lastIndexOf("/");
  return slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized;
}

export default function ProjectDropdown({
  metadata,
  isDark,
  trigger,
  onRename,
  onDuplicate,
  onRevealInFolder,
  onProjectSettings,
}: ProjectDropdownProps) {
  const hasFilePath = !!metadata.filePath;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={6}
        className={cn(
          "w-64 rounded-xl p-0",
          isDark ? "bg-zinc-900 border-white/10" : "bg-white border-black/10",
        )}
      >
        <div className="px-4 pt-3.5 pb-2">
          <div className={cn("text-sm font-semibold", isDark ? "text-white/90" : "text-black/82")}>
            {metadata.name}
          </div>
        </div>
        <MenuSeparator isDark={isDark} />
        {hasFilePath && (
          <>
            <div className="px-4 py-2.5 space-y-2">
              <div className="flex items-start gap-2.5">
                <Folder className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", isDark ? "text-white/35" : "text-black/35")} />
                <div className="min-w-0">
                  <div className={cn("text-[10px] font-semibold uppercase tracking-wider", isDark ? "text-white/35" : "text-black/35")}>
                    Location
                  </div>
                  <div className={cn("mt-0.5 text-[11px] truncate", isDark ? "text-white/58" : "text-black/58")} title={getDirectoryLabel(metadata.filePath)}>
                    {getDirectoryLabel(metadata.filePath)}
                  </div>
                  <div className={cn("text-[10px] font-medium mt-0.5", isDark ? "text-white/28" : "text-black/28")}>
                    {getFileName(metadata.filePath)}
                  </div>
                </div>
              </div>
            </div>
            <MenuSeparator isDark={isDark} />
          </>
        )}
        <div className="px-4 py-2.5 space-y-2">
          <div className="flex items-start gap-2.5">
            <Clock className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", isDark ? "text-white/35" : "text-black/35")} />
            <div>
              <div className={cn("text-[10px] font-semibold uppercase tracking-wider", isDark ? "text-white/35" : "text-black/35")}>
                Last Saved
              </div>
              <div className={cn("mt-0.5 text-[11px]", isDark ? "text-white/58" : "text-black/58")}>
                {metadata.lastSavedLabel}
              </div>
            </div>
          </div>
        </div>
        <MenuSeparator isDark={isDark} />
        <div className="px-4 py-2.5 space-y-2">
          <div className="flex items-start gap-2.5">
            <Video className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", isDark ? "text-white/35" : "text-black/35")} />
            <div>
              <div className={cn("text-[10px] font-semibold uppercase tracking-wider", isDark ? "text-white/35" : "text-black/35")}>
                Assets
              </div>
              <div className={cn("mt-0.5 text-[11px]", isDark ? "text-white/58" : "text-black/58")}>
                {metadata.recordingsCount} Recording{metadata.recordingsCount !== 1 ? "s" : ""}
              </div>
            </div>
          </div>
          <div className="flex items-start gap-2.5">
            <ImageIcon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", isDark ? "text-white/35" : "text-black/35")} />
            <div>
              <div className={cn("text-[10px] font-semibold uppercase tracking-wider", isDark ? "text-white/35" : "text-black/35")}>
              </div>
              <div className={cn("text-[11px]", isDark ? "text-white/58" : "text-black/58")}>
                {metadata.screenshotsCount} Screenshot{metadata.screenshotsCount !== 1 ? "s" : ""}
              </div>
            </div>
          </div>
        </div>
        <MenuSeparator isDark={isDark} />
        <div className="px-1.5 py-1.5">
          {onRename && (
            <DropdownMenuItem onClick={onRename} className="text-xs gap-2 rounded-lg cursor-pointer">
              <Pencil className="h-3.5 w-3.5" />
              Rename Project
            </DropdownMenuItem>
          )}
          {onDuplicate && (
            <DropdownMenuItem onClick={onDuplicate} className="text-xs gap-2 rounded-lg cursor-pointer">
              <Copy className="h-3.5 w-3.5" />
              Duplicate Project
            </DropdownMenuItem>
          )}
          {onRevealInFolder && hasFilePath && (
            <DropdownMenuItem onClick={onRevealInFolder} className="text-xs gap-2 rounded-lg cursor-pointer">
              <ExternalLink className="h-3.5 w-3.5" />
              Reveal In Folder
            </DropdownMenuItem>
          )}
          {onProjectSettings && (
            <DropdownMenuItem onClick={onProjectSettings} className="text-xs gap-2 rounded-lg cursor-pointer" disabled>
              <Settings className="h-3.5 w-3.5" />
              Project Settings
            </DropdownMenuItem>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MenuSeparator({ isDark }: { isDark: boolean }) {
  return (
    <div className={cn("mx-4 h-px", isDark ? "bg-white/8" : "bg-black/6")} />
  );
}
