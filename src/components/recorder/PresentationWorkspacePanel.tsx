import React from "react";
import { PresentationToolbar } from "@/presentation/components/PresentationToolbar";
import { InspectorPanel } from "@/presentation/inspector/InspectorPanel";
import { usePresentationStore } from "@/presentation/store";
import { cn } from "@/lib/utils";

interface PresentationWorkspacePanelProps {
  className?: string;
}

export const PresentationWorkspacePanel: React.FC<
  PresentationWorkspacePanelProps
> = ({ className }) => {
  const activeTool = usePresentationStore((s) => s.activeTool);

  return (
    <div className={cn("flex flex-col h-full", className)}>
      <div className="flex-shrink-0">
        <PresentationToolbar />
        <div className="px-2 py-1 text-[10px] text-foreground/40 border-b">
          {activeTool
            ? `Tool: ${activeTool} \u2014 Click and drag on the canvas to create`
            : "Select tool \u2014 Click objects to edit or use tools above to create"}
        </div>
      </div>
      <div className="flex-1 overflow-auto">
        <InspectorPanel />
      </div>
    </div>
  );
};
