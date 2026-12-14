import { useRef, useEffect } from "react";
import { ArrowLeft01Icon, ArrowDown01Icon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import ProjectDropdown, { type ProjectMetadata } from "@/components/ProjectDropdown";

export type ProjectHeaderProps = {
  projectName: string;
  projectMetadata: ProjectMetadata;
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
  showBack?: boolean;
};

export default function ProjectHeader({
  projectName,
  projectMetadata,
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
  showBack = true,
}: ProjectHeaderProps) {
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isRenaming && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [isRenaming]);

  const projectLabel = projectName;

  return (
    <div className="editor-project-header flex items-center gap-2.5">
      {showBack && (
        <Button
          variant="ghost"
          size="icon"
          onClick={onBack}
          className="editor-back-button"
          title="Back to Home"
        >
          <ArrowLeft01Icon className="h-4 w-4" />
        </Button>
      )}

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
          className="editor-project-name-input"
        />
      ) : (
        <ProjectDropdown
          metadata={projectMetadata}
          onRename={onRenameStart}
          onDuplicate={onDuplicateProject}
          onRevealInFolder={onRevealInFolder}
          onProjectSettings={onProjectSettings}
          trigger={
            <button
              type="button"
              className="editor-project-trigger"
            >
              <span
                className="editor-project-name"
                title="Click for project info"
              >
                {projectLabel}
              </span>
              <ArrowDown01Icon
                className="editor-project-chevron"
              />
            </button>
          }
        />
      )}

      {hasUnsavedChanges && (
        <span
          className="editor-unsaved-pill"
        >
          <span className="editor-unsaved-dot" aria-hidden="true" />
          Unsaved
        </span>
      )}
    </div>
  );
}
