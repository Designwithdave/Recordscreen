import { motion } from "framer-motion";
import type { ReactNode } from "react";
import Layout, { type LayoutProps } from "@/components/layout/Layout";

type StudioUIProps = {
  onMinimizeToFloating: () => void;
  showMinimizeToFloating?: boolean;
  /** Canvas content. Falls back to `layoutProps.children` when omitted. */
  children?: ReactNode;
  onStartRecording?: () => void;
  onPauseRecording?: () => void;
  onResumeRecording?: () => void;
  onStopRecording?: () => void;
  isRecording?: boolean;
  isPaused?: boolean;
  /** Forwarded to the unified layout shell. */
  layoutProps?: Omit<LayoutProps, "menuBarProps">;
};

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
  layoutProps,
}: StudioUIProps) {
  const { sidebarProps, children: layoutChildren, ...restLayoutProps } = layoutProps ?? {};

  return (
    <motion.div
      initial={{ opacity: 0.96 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      className="h-screen w-full"
    >
      <Layout
        sidebarProps={{
          title: "ScreenRec",
          subtitle: "Studio",
          onStartRecording,
          onOpenFloating: showMinimizeToFloating ? onMinimizeToFloating : undefined,
          isRecording,
          ...sidebarProps,
        }}
        menuBarProps={{
          onStartRecording,
          onPauseRecording,
          onResumeRecording,
          onStopRecording,
          isRecording,
          isPaused,
        }}
        {...restLayoutProps}
      >
        {children ?? layoutChildren}
      </Layout>
    </motion.div>
  );
}