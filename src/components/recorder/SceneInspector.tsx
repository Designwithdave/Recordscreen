import { useState, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Cancel01Icon,
  ComputerIcon,
  Mic01Icon,
  Camera01Icon,
  VolumeHighIcon,
  CursorPointer01Icon,
  Layout01Icon,
  PencilEdit01Icon,
  ArrowDown01Icon,
  WindowsNewIcon,
  Delete02Icon,
} from "hugeicons-react";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSceneStore } from "@/state/sceneStore";
import type { Scene, SceneTransitionType, SceneAspectRatio } from "@/types/scene";
import type { CaptureSource } from "@/lib/nativeBridge";
import SourcePickerModal from "./SourcePickerModal";
import { cn } from "@/lib/utils";

interface SceneInspectorProps {
  open: boolean;
  onClose: () => void;
  isDisabled?: boolean;
  className?: string;
}

const TRANSITION_OPTIONS: { value: SceneTransitionType; label: string }[] = [
  { value: "none", label: "None" },
  { value: "fade", label: "Fade" },
  { value: "crossfade", label: "Crossfade" },
  { value: "slide-left", label: "Slide Left" },
  { value: "slide-right", label: "Slide Right" },
  { value: "zoom", label: "Zoom" },
  { value: "dip-to-black", label: "Dip to Black" },
];

const DURATION_OPTIONS = [
  { value: "100", label: "100ms" },
  { value: "150", label: "150ms" },
  { value: "250", label: "250ms" },
  { value: "500", label: "500ms" },
];

const ASPECT_OPTIONS: { value: SceneAspectRatio; label: string }[] = [
  { value: "16:9", label: "16:9" },
  { value: "4:3", label: "4:3" },
  { value: "21:9", label: "21:9" },
  { value: "1:1", label: "1:1" },
  { value: "auto", label: "Auto" },
];

function InspectorRow({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <div className="flex items-center gap-2 min-w-0">
        <div className="h-6 w-6 rounded-md bg-accent border border-border/8 flex items-center justify-center shrink-0">
          {icon}
        </div>
        <span className="text-[11px] text-foreground/60">{label}</span>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export default function SceneInspector({ open, onClose, isDisabled, className }: SceneInspectorProps) {
  const selectedSceneId = useSceneStore((s) => s.selectedSceneId);
  const scenes = useSceneStore((s) => s.scenes);
  const updateScene = useSceneStore((s) => s.updateScene);
  const updateSceneSource = useSceneStore((s) => s.updateSceneSource);
  const deleteScene = useSceneStore((s) => s.deleteScene);

  const [showSourcePicker, setShowSourcePicker] = useState(false);

  const scene = scenes.find((s) => s.id === selectedSceneId) ?? null;

  const handleUpdate = useCallback(
    (updates: Partial<Scene>) => {
      if (!scene) return;
      updateScene(scene.id, updates);
    },
    [scene, updateScene]
  );

  const handleSourceConfirm = useCallback(
    (source: CaptureSource) => {
      if (!scene) return;
      updateSceneSource(scene.id, source.id, source.name);
      setShowSourcePicker(false);
    },
    [scene, updateSceneSource]
  );

  const handleDelete = useCallback(() => {
    if (!scene) return;
    deleteScene(scene.id);
    onClose();
  }, [scene, deleteScene, onClose]);

  if (!open || !scene) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 20 }}
        transition={{ duration: 0.15 }}
        className={cn("rounded-2xl border border-border/8 bg-secondary p-3 backdrop-blur-sm space-y-2", className)}
      >
        <div className="flex items-center justify-between">
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-foreground/50">
            Scene Inspector
          </p>
          <div className="flex items-center gap-1">
            <button
              onClick={handleDelete}
              disabled={isDisabled}
              className="h-5 w-5 rounded flex items-center justify-center text-foreground/40 hover:text-red-400 hover:bg-red-500/10 transition-colors disabled:opacity-30"
              title="Delete scene"
            >
              <Delete02Icon className="h-3 w-3" />
            </button>
            <button
              onClick={onClose}
              className="h-5 w-5 rounded flex items-center justify-center text-foreground/40 hover:text-foreground hover:bg-foreground/5 transition-colors"
            >
              <Cancel01Icon className="h-3 w-3" />
            </button>
          </div>
        </div>

        <div className="space-y-0.5">
          <InspectorRow
            icon={<ComputerIcon className="h-3 w-3 text-lime-400" />}
            label="Name"
          >
            <Input
              value={scene.name}
              onChange={(e) => handleUpdate({ name: e.target.value })}
              className="h-7 w-28 text-[11px] bg-secondary border-border/8"
              disabled={isDisabled}
            />
          </InspectorRow>

          <InspectorRow
            icon={<ComputerIcon className="h-3 w-3 text-foreground/40" />}
            label="Source"
          >
            <button
              onClick={() => setShowSourcePicker(true)}
              disabled={isDisabled}
              className="flex items-center gap-1.5 h-7 rounded-md border border-border/8 bg-secondary px-2 text-[11px] text-foreground/70 hover:bg-accent hover:text-foreground transition-colors disabled:opacity-50 max-w-[120px]"
            >
              {scene.sourceName ? (
                <>
                  {scene.sourceType === "screen" ? (
                    <ComputerIcon className="h-3 w-3 text-lime-400 shrink-0" />
                  ) : (
                    <WindowsNewIcon className="h-3 w-3 text-blue-400 shrink-0" />
                  )}
                  <span className="truncate">{scene.sourceName}</span>
                </>
              ) : (
                <span className="text-foreground/40">No source</span>
              )}
            </button>
          </InspectorRow>

          <InspectorRow
            icon={<Camera01Icon className="h-3 w-3 text-emerald-400" />}
            label="Camera"
          >
            <Switch
              checked={scene.cameraEnabled}
              onCheckedChange={(v) => handleUpdate({ cameraEnabled: v })}
              disabled={isDisabled}
              className="scale-75"
            />
          </InspectorRow>

          <InspectorRow
            icon={<Mic01Icon className="h-3 w-3 text-blue-400" />}
            label="Microphone"
          >
            <Switch
              checked={scene.microphoneEnabled}
              onCheckedChange={(v) => handleUpdate({ microphoneEnabled: v })}
              disabled={isDisabled}
              className="scale-75"
            />
          </InspectorRow>

          <InspectorRow
            icon={<VolumeHighIcon className="h-3 w-3 text-purple-400" />}
            label="Desktop Audio"
          >
            <Switch
              checked={scene.desktopAudioEnabled}
              onCheckedChange={(v) => handleUpdate({ desktopAudioEnabled: v })}
              disabled={isDisabled}
              className="scale-75"
            />
          </InspectorRow>

          <InspectorRow
            icon={<CursorPointer01Icon className="h-3 w-3 text-amber-400" />}
            label="Cursor"
          >
            <Switch
              checked={scene.cursorVisible}
              onCheckedChange={(v) => handleUpdate({ cursorVisible: v })}
              disabled={isDisabled}
              className="scale-75"
            />
          </InspectorRow>

          <InspectorRow
            icon={<CursorPointer01Icon className="h-3 w-3 text-orange-400" />}
            label="Cursor Highlight"
          >
            <Switch
              checked={scene.cursorHighlightEnabled}
              onCheckedChange={(v) => handleUpdate({ cursorHighlightEnabled: v })}
              disabled={isDisabled}
              className="scale-75"
            />
          </InspectorRow>

          <InspectorRow
            icon={<Mic01Icon className="h-3 w-3 text-cyan-400" />}
            label="Noise Suppression"
          >
            <Switch
              checked={scene.noiseSuppressionEnabled}
              onCheckedChange={(v) => handleUpdate({ noiseSuppressionEnabled: v })}
              disabled={isDisabled}
              className="scale-75"
            />
          </InspectorRow>

          <InspectorRow
            icon={<Layout01Icon className="h-3 w-3 text-foreground/40" />}
            label="Aspect Ratio"
          >
            <Select
              value={scene.aspectRatio}
              onValueChange={(v) => handleUpdate({ aspectRatio: v as SceneAspectRatio })}
              disabled={isDisabled}
            >
              <SelectTrigger className="h-7 w-20 text-[10px] bg-secondary border-border/8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ASPECT_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </InspectorRow>

          <InspectorRow
            icon={<PencilEdit01Icon className="h-3 w-3 text-pink-400" />}
            label="Annotations"
          >
            <Switch
              checked={scene.annotationsEnabled}
              onCheckedChange={(v) => handleUpdate({ annotationsEnabled: v })}
              disabled={isDisabled}
              className="scale-75"
            />
          </InspectorRow>

          <InspectorRow
            icon={<ArrowDown01Icon className="h-3 w-3 text-indigo-400" />}
            label="Transition"
          >
            <Select
              value={scene.transitionType}
              onValueChange={(v) => handleUpdate({ transitionType: v as SceneTransitionType })}
              disabled={isDisabled}
            >
              <SelectTrigger className="h-7 w-24 text-[10px] bg-secondary border-border/8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TRANSITION_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </InspectorRow>

          <InspectorRow
            icon={<ArrowDown01Icon className="h-3 w-3 text-indigo-300" />}
            label="Duration"
          >
            <Select
              value={String(scene.transitionDuration)}
              onValueChange={(v) => handleUpdate({ transitionDuration: Number(v) })}
              disabled={isDisabled}
            >
              <SelectTrigger className="h-7 w-20 text-[10px] bg-secondary border-border/8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DURATION_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </InspectorRow>

          <InspectorRow
            icon={<ComputerIcon className="h-3 w-3 text-foreground/40" />}
            label="Shortcut"
          >
            <Input
              value={scene.shortcut ?? ""}
              onChange={(e) => handleUpdate({ shortcut: e.target.value || null })}
              placeholder="Ctrl+1"
              className="h-7 w-24 text-[10px] bg-secondary border-border/8 font-mono"
              disabled={isDisabled}
            />
          </InspectorRow>
        </div>
      </motion.div>

      <SourcePickerModal
        open={showSourcePicker}
        onConfirm={handleSourceConfirm}
        onClose={() => setShowSourcePicker(false)}
      />
    </AnimatePresence>
  );
}
