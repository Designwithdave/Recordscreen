import { motion, AnimatePresence } from "framer-motion";
import { cn } from "@/lib/utils";
import { useSceneStore } from "@/state/sceneStore";
import type { Scene } from "@/types/scene";

interface SceneHUDProps {
  isRecording: boolean;
  isPaused: boolean;
  onActivateScene: (scene: Scene) => void;
}

export default function SceneHUD({
  isRecording,
  isPaused,
  onActivateScene,
}: SceneHUDProps) {
  const scenes = useSceneStore((s) => s.scenes);
  const activeSceneId = useSceneStore((s) => s.activeSceneId);

  if (!isRecording && !isPaused) return null;
  if (scenes.length === 0) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ duration: 0.15 }}
      className="rounded-xl border border-border/8 bg-card/70 backdrop-blur-md p-2 space-y-1"
    >
      <p className="text-[9px] font-semibold uppercase tracking-[0.2em] text-foreground/40 px-1">
        Scenes
      </p>
      <div className="space-y-0.5">
        {scenes.map((scene, index) => {
          const isActive = activeSceneId === scene.id;
          const shortcutLabel =
            scene.shortcut ?? (index < 9 ? `^${index + 1}` : null);

          return (
            <button
              key={scene.id}
              onClick={() => onActivateScene(scene)}
              disabled={!scene.sourceAvailable}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-all duration-100",
                isActive
                  ? "bg-primary/15 border border-primary/30 text-foreground"
                  : "hover:bg-foreground/5 border border-transparent text-foreground/70",
                !scene.sourceAvailable && "opacity-40 cursor-not-allowed"
              )}
            >
              <span className="text-[9px] font-mono text-foreground/30 w-3 tabular-nums">
                {index + 1}
              </span>
              {isActive && (
                <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse shrink-0" />
              )}
              <span className="text-[11px] font-medium truncate flex-1">
                {scene.name}
              </span>
              {shortcutLabel && (
                <span className="text-[8px] font-mono text-foreground/25">
                  {shortcutLabel}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </motion.div>
  );
}
