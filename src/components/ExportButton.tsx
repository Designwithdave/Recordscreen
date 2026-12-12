import { Download01Icon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type ExportButtonProps = {
  onClick: () => void;
  className?: string;
};

export default function ExportButton({ onClick, className }: ExportButtonProps) {
  return (
    <Button
      onClick={onClick}
      size="sm"
      className={cn("editor-export-button", className)}
    >
      <Download01Icon className="h-4 w-4" />
      Export
    </Button>
  );
}
