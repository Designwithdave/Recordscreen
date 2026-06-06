import { motion } from "framer-motion";
import type { ReactNode } from "react";
import WindowHeader from "@/components/WindowHeader";
import ScreenRecMenuBar from "@/components/ScreenRecMenuBar";
import { isElectron } from "@/lib/nativeBridge";

type StudioUIProps = {
  onMinimizeToFloating: () => void;
  showMinimizeToFloating?: boolean;
  children: ReactNode;
};

const HEADER_HEIGHT = isElectron() ? 64 : 0;

export default function StudioUI({
  onMinimizeToFloating,
  showMinimizeToFloating = true,
  children,
}: StudioUIProps) {
  return (
    <motion.div
      initial={{ opacity: 0.96 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      className="relative"
    >
      {isElectron() && (
        <>
          <WindowHeader />
          <ScreenRecMenuBar />
        </>
      )}
      <div style={isElectron() ? { paddingTop: HEADER_HEIGHT } : undefined}>
        {children}
      </div>
    </motion.div>
  );
}
