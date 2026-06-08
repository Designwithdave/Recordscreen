import { Download } from "lucide-react";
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
        "bg-purple-600 text-white",
        "hover:bg-purple-500",
        "shadow-md shadow-purple-500/25",
        "min-w-[100px]",
        "transition-all duration-150",
        className,
      )}
    >
      <Download className="h-4 w-4" />
      Export
    </Button>
  );
}
