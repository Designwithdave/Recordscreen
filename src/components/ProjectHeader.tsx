import { useRef, useEffect } from "react";
import { ArrowLeft01Icon, ArrowDown01Icon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import ProjectDropdown, { type ProjectMetadata } from "@/components/ProjectDropdown";

export type ProjectHeaderProps = {
  projectName: string;
  projectMetadata: ProjectMetadata;
  isDark: boolean;
  hasUnsavedChanges: boolean;
  isRenaming: boolean;
  projectNameDraft: string;
  onBack: () => void;
  onRenameStart: () => void;
  onRenameChange: (value: string) => void;
  onRenameSubmit: () => void;
  onRenameCancel: () => void;
  onDuplicateProject?: () => void;
  onRevealInFolder?: () => void;
  onProjectSettings?: () => void;
};

export default function ProjectHeader({
  projectName,
  projectMetadata,
  isDark,
  hasUnsavedChanges,
  isRenaming,
  projectNameDraft,
  onBack,
  onRenameStart,
  onRenameChange,
  onRenameSubmit,
  onRenameCancel,
  onDuplicateProject,
  onRevealInFolder,
  onProjectSettings,
}: ProjectHeaderProps) {
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isRenaming && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [isRenaming]);

  const projectLabel = `${projectName}${hasUnsavedChanges ? " \u2022" : ""}`;

  return (
    <div className="flex items-center gap-2.5">
      <Button
        variant="ghost"
        size="icon"
        onClick={onBack}
        className={cn(
          "h-8 w-8 rounded-lg shrink-0",
          isDark
            ? "hover:bg-secondary/10 text-foreground/50 hover:text-foreground"
            : "hover:bg-background/10 text-black/40 hover:text-black",
        )}
        title="Back to Home"
      >
        <ArrowLeft01Icon className="h-4 w-4" />
      </Button>

      {isRenaming ? (
        <input
          ref={renameInputRef}
          value={projectNameDraft}
          onChange={(e) => onRenameChange(e.target.value)}
          onBlur={onRenameSubmit}
          onKeyDown={(e) => {
            if (e.key === "Enter") onRenameSubmit();
            if (e.key === "Escape") onRenameCancel();
          }}
          className={cn(
            "h-8 min-w-48 rounded-lg border bg-transparent px-2.5 text-sm font-semibold outline-none",
            isDark
              ? "border-border/20 text-foreground/90 focus:border-lime-500/60"
              : "border-black/15 text-black/82 focus:border-lime-500/60",
          )}
        />
      ) : (
        <ProjectDropdown
          metadata={projectMetadata}
          isDark={isDark}
          onRename={onRenameStart}
          onDuplicate={onDuplicateProject}
          onRevealInFolder={onRevealInFolder}
          onProjectSettings={onProjectSettings}
          trigger={
            <button
              type="button"
              className={cn(
                "flex items-center gap-1.5 rounded-lg px-2.5 py-1.5",
                "hover:bg-foreground/[0.06]",
                "transition-colors duration-100",
                "group",
              )}
            >
              <span
                className={cn(
                  "text-sm font-semibold truncate max-w-[220px]",
                  isDark ? "text-foreground/92" : "text-black/82",
                )}
                title="Click for project info"
              >
                {projectLabel}
              </span>
              <ArrowDown01Icon
                className={cn(
                  "h-3.5 w-3.5 shrink-0 opacity-40 group-hover:opacity-70 transition-opacity",
                  isDark ? "text-foreground/50" : "text-black/40",
                )}
              />
            </button>
          }
        />
      )}

      {hasUnsavedChanges && (
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium shrink-0",
            isDark ? "bg-amber-500/10 text-amber-400" : "bg-amber-500/10 text-amber-600",
          )}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
          Unsaved Changes
        </span>
      )}
    </div>
  );
}
