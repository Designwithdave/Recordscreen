import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Cancel01Icon,
  CheckmarkCircle02Icon,
  AlertCircleIcon,
  Alert02Icon,
  ComputerIcon,
  Mic01Icon,
  HardDriveIcon,
  Camera01Icon,
  Loading01Icon,
  RadioIcon,
} from "hugeicons-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

type CheckStatus = "loading" | "ok" | "warning" | "error" | "neutral";

interface PreFlightItem {
  id: string;
  label: string;
  description: string;
  status: CheckStatus;
  icon: React.ElementType;
  optional?: boolean;
}

interface PreFlightChecklistProps {
  open: boolean;
  sourceStream?: MediaStream | null;
  micEnabled: boolean;
  audioLevel?: number;
  cameraEnabled: boolean;
  cameraStream?: MediaStream | null;
  diskFreeBytes?: number;
  estimatedBytes?: number;
  onCancel: () => void;
  onConfirm: () => void;
}

/** localStorage key for the "skip pre-flight next time" power-user preference. */
export const SKIP_PREFLIGHT_KEY = "recordscreen.skipPreflight";

export function shouldSkipPreFlight(): boolean {
  try {
    return localStorage.getItem(SKIP_PREFLIGHT_KEY) === "1";
  } catch {
    return false;
  }
}

export const PreFlightChecklist: React.FC<PreFlightChecklistProps> = ({
  open,
  sourceStream,
  micEnabled,
  audioLevel = 0,
  cameraEnabled,
  cameraStream,
  diskFreeBytes,
  estimatedBytes,
  onCancel,
  onConfirm,
}) => {
  const [audioChecked, setAudioChecked] = useState(false);
  const [skipNextTime, setSkipNextTime] = useState(false);

  useEffect(() => {
    if (!open) {
      setAudioChecked(false);
      return;
    }
    const t = setTimeout(() => setAudioChecked(true), 600);
    return () => clearTimeout(t);
  }, [open]);

  // Persist the "skip next time" preference so future recordings can bypass this modal.
  const persistSkipPreference = (skip: boolean) => {
    try {
      if (skip) localStorage.setItem(SKIP_PREFLIGHT_KEY, "1");
      else localStorage.removeItem(SKIP_PREFLIGHT_KEY);
    } catch {
      /* storage unavailable — non-fatal */
    }
  };

  const handleConfirm = () => {
    persistSkipPreference(skipNextTime);
    onConfirm();
  };

  const sourceActive = useMemo(() => {
    return !!sourceStream && sourceStream.getVideoTracks().some((t) => t.readyState === "live");
  }, [sourceStream]);

  const micStatus: CheckStatus = useMemo(() => {
    if (!micEnabled) return "neutral";
    if (!audioChecked) return "loading";
    if (audioLevel < 2) return "warning";
    return "ok";
  }, [micEnabled, audioChecked, audioLevel]);

  const cameraStatus: CheckStatus = useMemo(() => {
    if (!cameraEnabled) return "neutral";
    const hasTrack = !!cameraStream?.getVideoTracks().some((t) => t.readyState === "live");
    return hasTrack ? "ok" : "warning";
  }, [cameraEnabled, cameraStream]);

  const diskStatus: CheckStatus = useMemo(() => {
    // If the OS hasn't reported free space yet, don't block the user.
    if (diskFreeBytes === undefined || diskFreeBytes === null) return "ok";
    // Use the recorder's own estimate if available; otherwise assume 30 min.
    const bytesPerSecond = (8 * 1024 * 1024) / 8 + (128 * 1024) / 8;
    const needed = estimatedBytes && estimatedBytes > 0 ? estimatedBytes : bytesPerSecond * 30 * 60;
    if (diskFreeBytes > needed * 2) return "ok";
    if (diskFreeBytes > needed) return "warning";
    return "error";
  }, [diskFreeBytes, estimatedBytes]);

  const items: PreFlightItem[] = useMemo(
    () => [
      {
        id: "source",
        label: "Screen source",
        description: sourceActive ? "Source is active" : "No screen source selected",
        status: sourceActive ? "ok" : "error",
        icon: ComputerIcon,
      },
      {
        id: "mic",
        label: "Microphone",
        description:
          micStatus === "neutral"
            ? "Microphone is disabled"
            : micStatus === "loading"
            ? "Checking input levels..."
            : micStatus === "warning"
            ? "Input looks very quiet — check your mic"
            : "Microphone is capturing audio",
        status: micStatus,
        icon: Mic01Icon,
      },
      {
        id: "disk",
        label: "Disk space",
        description:
          diskStatus === "ok"
            ? "Sufficient disk space available"
            : diskStatus === "error"
            ? "Not enough disk space for this recording"
            : "Disk space may be low",
        status: diskStatus,
        icon: HardDriveIcon,
      },
      {
        id: "camera",
        label: "Camera",
        description:
          cameraStatus === "neutral"
            ? "Camera overlay is off"
            : cameraStatus === "ok"
            ? "Camera feed is active"
            : "Camera enabled but no feed detected",
        status: cameraStatus,
        icon: Camera01Icon,
        optional: true,
      },
    ],
    [sourceActive, micStatus, diskStatus, cameraStatus]
  );

  const hasError = items.some((i) => i.status === "error");
  const hasWarning = items.some((i) => i.status === "warning");
  const allGreenOrNeutral = items.every((i) => i.status === "ok" || i.status === "neutral");

  // Auto-confirm after a short delay when everything is green/neutral.
  useEffect(() => {
    if (!open || !allGreenOrNeutral) return;
    const t = setTimeout(() => {
      persistSkipPreference(skipNextTime);
      onConfirm();
    }, 1500);
    return () => clearTimeout(t);
  }, [open, allGreenOrNeutral, onConfirm, skipNextTime]);

  if (!open) return null;

  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-[100] flex items-center justify-center"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onCancel}
      >
        <div className="absolute inset-0 bg-background/70 backdrop-blur-sm" />
        <motion.div
          initial={{ opacity: 0, scale: 0.92, y: 16 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.94, y: 8 }}
          className="relative w-full max-w-md mx-4 bg-card border border-border rounded-2xl shadow-2xl p-6"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-3 mb-5">
            <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-lime-500 to-blue-600 flex items-center justify-center shadow-lg shadow-lime-500/30">
              <RadioIcon className="h-5 w-5 text-foreground" />
            </div>
            <div>
              <h2 className="font-bold text-base">Pre-flight Check</h2>
              <p className="text-xs text-muted-foreground mt-0.5">Verify everything before the countdown</p>
            </div>
          </div>

          <div className="space-y-2 mb-5">
            {items.map((item) => (
              <div
                key={item.id}
                className={cn(
                  "flex items-start gap-3 p-3 rounded-xl border transition-colors",
                  item.status === "ok" && "bg-lime-500/8 border-lime-500/20",
                  item.status === "warning" && "bg-amber-500/8 border-amber-500/20",
                  item.status === "error" && "bg-red-500/8 border-red-500/20",
                  item.status === "neutral" && "bg-secondary/20 border-border/30",
                  item.status === "loading" && "bg-secondary/20 border-border/30"
                )}
              >
                <div className="mt-0.5 shrink-0">
                  {item.status === "ok" && <CheckmarkCircle02Icon className="h-4 w-4 text-lime-400" />}
                  {item.status === "warning" && <Alert02Icon className="h-4 w-4 text-amber-400" />}
                  {item.status === "error" && <AlertCircleIcon className="h-4 w-4 text-red-400" />}
                  {item.status === "neutral" && <item.icon className="h-4 w-4 text-muted-foreground" />}
                  {item.status === "loading" && <Loading01Icon className="h-4 w-4 text-muted-foreground animate-spin" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold">{item.label}</span>
                    {item.optional && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-secondary text-muted-foreground">Optional</span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">{item.description}</p>
                </div>
              </div>
            ))}
          </div>

          <label className="flex items-center gap-2 mb-4 cursor-pointer select-none group">
            <input
              type="checkbox"
              checked={skipNextTime}
              onChange={(e) => setSkipNextTime(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-border/60 accent-lime-500 cursor-pointer"
            />
            <span className="text-[11px] text-muted-foreground group-hover:text-foreground/80 transition-colors">
              Skip this check next time
            </span>
            <span className="text-[9px] text-muted-foreground/60">(re-enable in Settings)</span>
          </label>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={onCancel}
              className="flex-1 h-10 rounded-xl border-border/60 text-muted-foreground"
            >
              <Cancel01Icon className="h-4 w-4 mr-1.5" />
              Cancel
            </Button>
            <Button
              onClick={handleConfirm}
              disabled={hasError}
              className={cn(
                "flex-1 h-10 rounded-xl gap-2 font-semibold",
                hasWarning
                  ? "bg-amber-600 hover:bg-amber-600/90 text-foreground"
                  : "bg-gradient-to-r from-lime-600 to-blue-600 hover:from-lime-600/90 hover:to-blue-600/90 text-foreground border-0"
              )}
            >
              {hasWarning ? (
                <>
                  <Alert02Icon className="h-4 w-4" />
                  Record Anyway
                </>
              ) : (
                <>
                  <RadioIcon className="h-4 w-4" />
                  Start Recording
                </>
              )}
            </Button>
          </div>

          {(allGreenOrNeutral) && (
            <p className="text-center text-[10px] text-muted-foreground mt-3">
              All checks passed — starting countdown automatically...
            </p>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};

export default PreFlightChecklist;
