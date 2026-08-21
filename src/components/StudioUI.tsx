import { motion } from "framer-motion";
import type { ReactNode } from "react";
import WindowHeader from "@/components/WindowHeader";
import AppMenuBar from "@/components/AppMenuBar";
import { isElectron } from "@/lib/nativeBridge";

type StudioUIProps = {
  onMinimizeToFloating: () => void;
  showMinimizeToFloating?: boolean;
  children: ReactNode;
  onStartRecording?: () => void;
  onPauseRecording?: () => void;
  onResumeRecording?: () => void;
  onStopRecording?: () => void;
  isRecording?: boolean;
  isPaused?: boolean;
};

// The title bar (36px) and menu bar (28px) are both fixed overlays.
const HEADER_HEIGHT = isElectron() ? 64 : 0;

export default function StudioUI({
  onMinimizeToFloating,
  showMinimizeToFloating = true,
  children,
  onStartRecording,
  onPauseRecording,
  onResumeRecording,
  onStopRecording,
  isRecording = false,
  isPaused = false,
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
          <AppMenuBar
            onStartRecording={onStartRecording}
            onPauseRecording={onPauseRecording}
            onResumeRecording={onResumeRecording}
            onStopRecording={onStopRecording}
            isRecording={isRecording}
            isPaused={isPaused}
          />
        </>
      )}
      <div style={isElectron() ? { paddingTop: HEADER_HEIGHT } : undefined}>
        {children}
      </div>
    </motion.div>
  );
}
