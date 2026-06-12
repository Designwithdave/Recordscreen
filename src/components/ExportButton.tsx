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
      className={cn(
        "h-9 gap-2 rounded-xl border-0 text-sm font-semibold",
        "bg-lime-600 text-foreground",
        "hover:bg-lime-500 active:bg-lime-700",
        "shadow-md shadow-lime-500/25 hover:shadow-lg hover:shadow-lime-500/30",
        "min-w-[100px]",
        "transition-all duration-150",
        className,
      )}
    >
      <Download01Icon className="h-4 w-4" />
      Export
    </Button>
  );
}
