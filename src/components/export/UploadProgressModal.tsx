import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Loading01Icon, CheckmarkCircle02Icon, Cancel01Icon, HardDriveIcon, Copy01Icon, SquareArrowDiagonal01Icon, AlertCircleIcon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { UploadProgress, UploadResult } from "@/services/cloud/CloudProvider";

interface UploadProgressModalProps {
  open: boolean;
  fileName: string;
  providerName: string;
  progress: UploadProgress | null;
  result: UploadResult | null;
  error: string | null;
  isUploading: boolean;
  onCancel: () => void;
  onClose: () => void;
  onOpenInDrive: () => void;
  onCopyLink: (link: string) => void;
}

export function UploadProgressModal({
  open,
  fileName,
  providerName,
  progress,
  result,
  error,
  isUploading,
  onCancel,
  onClose,
  onOpenInDrive,
  onCopyLink,
}: UploadProgressModalProps) {
  const [showSuccess, setShowSuccess] = useState(false);

  useEffect(() => {
    if (result) {
      setShowSuccess(true);
      const timer = setTimeout(() => setShowSuccess(false), 6000);
      return () => clearTimeout(timer);
    }
  }, [result]);

  if (!open) return null;

  const percentage = progress?.percentage ?? 0;
  const bytesUploaded = progress?.bytesUploaded ?? 0;
  const totalBytes = progress?.totalBytes ?? 0;
  const remainingMs = progress?.estimatedRemainingMs ?? 0;

  function formatSize(bytes: number): string {
    if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
    if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
    if (bytes >= 1e3) return `${(bytes / 1e3).toFixed(0)} KB`;
    return `${bytes} B`;
  }

  function formatTime(ms: number): string {
    if (ms < 1000) return "less than a second";
    const seconds = Math.ceil(ms / 1000);
    if (seconds < 60) return `${seconds} seconds`;
    const minutes = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${minutes}m ${secs}s`;
  }

  return (
    <AnimatePresence>
      <motion.div
        key="upload-overlay"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.25 }}
        className="fixed inset-0 z-[75] flex items-center justify-center"
        style={{ background: "rgba(0,0,0,0.72)", backdropFilter: "blur(10px)" }}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.88, y: 24 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.92, y: 16 }}
          transition={{ type: "spring", stiffness: 340, damping: 28 }}
          className="w-96 rounded-2xl border border-border/10 shadow-2xl p-7 flex flex-col items-center gap-4 text-center"
          style={{ background: "#0f0f14" }}
        >
          {/* Icon */}
          <div className="relative h-14 w-14 flex items-center justify-center">
            <div
              className={cn(
                "absolute inset-0 rounded-full opacity-20",
                showSuccess
                  ? "bg-gradient-to-br from-green-400 to-emerald-600"
                  : error
                  ? "bg-gradient-to-br from-red-400 to-red-600"
                  : "bg-gradient-to-br from-lime-600 to-blue-600 animate-pulse"
              )}
            />
            <div
              className={cn(
                "h-14 w-14 rounded-full flex items-center justify-center shadow-lg",
                showSuccess
                  ? "bg-gradient-to-br from-green-400 to-emerald-600 shadow-green-500/30"
                  : error
                  ? "bg-gradient-to-br from-red-400 to-red-600 shadow-red-500/30"
                  : "bg-gradient-to-br from-lime-600 to-blue-600 shadow-lime-500/30"
              )}
            >
              {showSuccess ? (
                <CheckmarkCircle02Icon className="h-7 w-7 text-foreground" />
              ) : error ? (
                <AlertCircleIcon className="h-7 w-7 text-foreground" />
              ) : (
                <HardDriveIcon className="h-7 w-7 text-foreground" />
              )}
            </div>
          </div>

          {/* Title */}
          <div>
            <p className="text-sm font-semibold text-foreground">
              {showSuccess
                ? "Upload Complete"
                : error
                ? "Upload Failed"
                : `Uploading to ${providerName}`}
            </p>
            <p className="text-xs text-foreground/40 mt-1 truncate max-w-[260px]">
              {fileName}
            </p>
          </div>

          {/* Upload progress bar */}
          {isUploading && !showSuccess && !error && (
            <div className="w-full space-y-2">
              <div className="flex justify-between text-[11px] text-foreground/50">
                <span className="font-mono tabular-nums">{percentage}%</span>
                <span className="font-mono tabular-nums">
                  {formatSize(bytesUploaded)} / {formatSize(totalBytes)}
                </span>
              </div>

              <div
                className="relative h-2 rounded-full overflow-hidden"
                style={{ background: "rgba(255,255,255,0.08)" }}
              >
                <div
                  className="absolute inset-0 opacity-30"
                  style={{
                    background:
                      "linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.4) 50%, transparent 100%)",
                    animation: "shimmer 1.8s infinite",
                    backgroundSize: "200% 100%",
                  }}
                />
                <motion.div
                  className="absolute inset-y-0 left-0 rounded-full"
                  style={{
                    background: "linear-gradient(90deg,#a855f7,#3b82f6)",
                    width: `${percentage}%`,
                  }}
                  transition={{ duration: 0.3, ease: "easeOut" }}
                />
              </div>

              {progress && progress.uploadSpeed > 0 && (
                <div className="flex justify-between text-[10px] text-foreground/30">
                  <span>{formatSize(progress.uploadSpeed)}/s</span>
                  {remainingMs > 500 && <span>~{formatTime(remainingMs)} remaining</span>}
                </div>
              )}
            </div>
          )}

          {/* Success state */}
          {showSuccess && result && (
            <div className="w-full space-y-2">
              <div className="h-2 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.08)" }}>
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: "100%" }}
                  transition={{ duration: 0.4 }}
                  className="h-full rounded-full"
                  style={{ background: "linear-gradient(90deg,#22c55e,#10b981)" }}
                />
              </div>

              <p className="text-[11px] text-green-400/70">
                {formatSize(result.sizeBytes)} uploaded successfully
              </p>

              <div className="flex gap-2 mt-1">
                <Button
                  onClick={onOpenInDrive}
                  className="flex-1 h-9 gap-1.5 text-xs bg-white/5 hover:bg-secondary/10 border border-border/10 text-foreground"
                  variant="outline"
                >
                  <SquareArrowDiagonal01Icon className="h-3.5 w-3.5" />
                  Open in Drive
                </Button>
                <Button
                  onClick={() => {
                    const link = result.webViewLink ?? result.webContentLink;
                    if (link) {
                      onCopyLink(link);
                    }
                  }}
                  className="flex-1 h-9 gap-1.5 text-xs bg-white/5 hover:bg-secondary/10 border border-border/10 text-foreground"
                  variant="outline"
                >
                  <Copy01Icon className="h-3.5 w-3.5" />
                  Copy Link
                </Button>
              </div>

              <button
                onClick={onClose}
                className="text-xs text-foreground/30 hover:text-foreground/60 transition-colors mt-1"
              >
                Done
              </button>
            </div>
          )}

          {/* Error state */}
          {error && !isUploading && (
            <div className="w-full space-y-3">
              <p className="text-xs text-red-400/80">{error}</p>
              <Button
                onClick={onClose}
                className="w-full h-9 text-xs bg-white/5 hover:bg-secondary/10 border border-border/10 text-foreground"
                variant="outline"
              >
                Close
              </Button>
            </div>
          )}

          {/* Cancel button (during upload) */}
          {isUploading && !showSuccess && !error && (
            <button
              onClick={onCancel}
              className="text-xs text-foreground/30 hover:text-red-400 transition-colors mt-1 underline underline-offset-2"
            >
              Cancel Upload
            </button>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
