import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Bug, Play, ArrowLeft, MousePointer2, Camera, ZoomIn, Crosshair } from "lucide-react";
import type { DeveloperRecordingConfig } from "../types";
import { DEFAULT_DEVELOPER_CONFIG } from "../types";

type DeveloperSetupScreenProps = {
  open: boolean;
  onStart: (config: DeveloperRecordingConfig) => void;
  onBack: () => void;
};

const TOGGLE_ITEMS = [
  { key: "trackUserInteractions" as const, icon: MousePointer2, label: "Track Interactions", description: "Capture clicks, keyboard input, and navigation as timeline markers" },
  { key: "captureScreenshots" as const, icon: Camera, label: "Capture Screenshots", description: "Automatically capture screenshots during clicks and issue markers" },
  { key: "smartZoom" as const, icon: ZoomIn, label: "Smart Zoom", description: "Create zoom suggestions for clicks and issue markers" },
  { key: "followCursor" as const, icon: Crosshair, label: "Follow Cursor", description: "Gently follow cursor movement during playback" },
];

export function DeveloperSetupScreen({ open, onStart, onBack }: DeveloperSetupScreenProps) {
  const [config, setConfig] = useState<DeveloperRecordingConfig>({ ...DEFAULT_DEVELOPER_CONFIG });

  const toggle = (key: keyof DeveloperRecordingConfig) => {
    setConfig((prev) => ({
      ...prev,
      [key]: typeof prev[key] === "boolean" ? !prev[key] : prev[key],
    }));
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            transition={{ type: "spring", stiffness: 300, damping: 25 }}
            className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-[28px] border border-white/10 bg-[#0a0a0f] p-8 shadow-2xl"
          >
            <div className="flex items-center gap-3 mb-6">
              <button onClick={onBack} className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/8 text-white/50 hover:bg-white/5 hover:text-white/80 transition-colors">
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-purple-400/20 bg-purple-500/10 text-purple-300">
                <Bug className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-white">Developer Recording</h2>
                <p className="text-xs text-white/45">Capture issues, bugs and user workflows.</p>
              </div>
            </div>

            <div className="space-y-1 mb-6">
              {TOGGLE_ITEMS.map(({ key, icon: Icon, label, description }) => (
                <div
                  key={key}
                  className="flex items-start gap-3 rounded-xl p-3 transition-colors hover:bg-white/[0.03]"
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-white/40" />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-white">{label}</div>
                    <div className="text-xs text-white/40 mt-0.5">{description}</div>
                  </div>
                  <Switch
                    checked={!!config[key]}
                    onCheckedChange={() => toggle(key)}
                  />
                </div>
              ))}
            </div>

            <Button
              onClick={() => onStart(config)}
              className="w-full gap-2 bg-purple-500 hover:bg-purple-600"
            >
              <Play className="h-4 w-4" />
              Start Recording
            </Button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
