import { motion } from "framer-motion";
import { Minimize2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import ThemeSwitcher from "@/components/ThemeSwitcher";

type StudioUIProps = {
  onMinimizeToFloating: () => void;
  showMinimizeToFloating?: boolean;
  children: ReactNode;
};

export default function StudioUI({
  onMinimizeToFloating,
  showMinimizeToFloating = true,
  children,
}: StudioUIProps) {
  return (
    <motion.div initial={{ opacity: 0.96 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
      {showMinimizeToFloating ? (
        <div className="fixed right-6 top-5 z-[90] flex items-center gap-2">
          <ThemeSwitcher />
          <Button
            type="button"
            variant="outline"
            className="border-white/15 bg-zinc-900/70 text-zinc-100 shadow-lg backdrop-blur-xl hover:bg-zinc-800/85"
            onClick={onMinimizeToFloating}
          >
            <Minimize2 className="mr-2 h-4 w-4" />
            Minimize to Floating
          </Button>
        </div>
      ) : null}
      {children}
    </motion.div>
  );
}
