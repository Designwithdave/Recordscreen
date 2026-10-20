import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Download01Icon, Chip02Icon } from "../editorIcons";
import SidebarSection from "../SidebarSection";
import { NativePipelineStatus } from "../NativePipelineStatus";
import type { ExportTabProps } from "./types";

export default function ExportTab({
  sections,
  onExport,
  isNative,
  captureMode,
  cursorDataset,
  liveSampleCount,
  zoomKeyframes,
}: ExportTabProps) {
  const { shouldShowSection, isSectionExpanded, toggleSection } = sections;

  return (
    <>
      {shouldShowSection("output", ["export", "output", "export current edit", "delivery settings", "presets"]) && (
      <SidebarSection
        sectionId="export-output"
        expanded={isSectionExpanded("export-output")}
        onToggle={toggleSection}
        icon={<Download01Icon className="h-4 w-4 text-lime-400" />}
        title="Output"
        description="Start export and review delivery options"
      >
        <div className={cn("rounded-xl bg-secondary p-3 text-[11px]", "text-black/58 dark:text-foreground/65")}>
          Export presets and delivery settings can live here next. The primary export action remains in the top bar for a faster workflow.
        </div>
        <Button
          variant="ghost"
          onClick={onExport}
          className="button-primary h-9 rounded-xl"
        >
          Export Current Edit
        </Button>
      </SidebarSection>
      )}

      {shouldShowSection("performance", ["capture info", "performance", "native pipeline", "cursor dataset", "zoom keyframes", "live samples"]) && (
      <SidebarSection
        sectionId="export-performance"
        expanded={isSectionExpanded("export-performance")}
        onToggle={toggleSection}
        icon={<Chip02Icon className="h-4 w-4 text-blue-400" />}
        title="Performance"
        description="Inspect capture pipeline and render readiness"
      >
        <NativePipelineStatus
          isNative={isNative}
          captureMode={captureMode}
          cursorDataset={cursorDataset ?? null}
          zoomKeyframes={zoomKeyframes}
          liveSampleCount={liveSampleCount}
        />
      </SidebarSection>
      )}
    </>
  );
}
