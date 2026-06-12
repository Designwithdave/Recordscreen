import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowDown01Icon, ArrowUp01Icon, Camera01Icon, Image01Icon, Download01Icon, Copy01Icon, Delete02Icon, Cancel01Icon, ZoomInAreaIcon } from "hugeicons-react";
import type { ScreenshotData } from "../types";
import { cn } from "@/lib/utils";

type ScreenshotsPanelProps = {
  screenshots: ScreenshotData[];
  onSeek: (time: number) => void;
  onDownload?: (screenshot: ScreenshotData, format: "png" | "jpg") => void;
  onCopy?: (screenshot: ScreenshotData) => void;
  onDelete?: (screenshotId: string) => void;
  onPreview?: (screenshot: ScreenshotData | null) => void;
  compact?: boolean;
};

function formatTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

function getCaptureLabel(trigger?: string): string {
  if (!trigger) return "Manual Capture";
  switch (trigger) {
    case "click": return "Click Capture";
    case "error": return "Error Capture";
    case "navigation": return "Navigation Capture";
    case "issue-marker": return "Issue Marker";
    default: return "Manual Capture";
  }
}

export function ScreenshotsPanel({ screenshots, onSeek, onDownload, onCopy, onDelete, onPreview, compact }: ScreenshotsPanelProps) {
  const [isOpen, setIsOpen] = useState(true);
  const [previewingScreenshot, setPreviewingScreenshot] = useState<ScreenshotData | null>(null);
  const [contextMenu, setContextMenu] = useState<{ screenshot: ScreenshotData; x: number; y: number } | null>(null);

  const handlePreview = (screenshot: ScreenshotData) => {
    setPreviewingScreenshot(screenshot);
    onPreview?.(screenshot);
  };

  const handleContextMenu = (e: React.MouseEvent, screenshot: ScreenshotData) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ screenshot, x: e.clientX, y: e.clientY });
  };

  const downloadAsFormat = (screenshot: ScreenshotData, format: "png" | "jpg") => {
    const link = document.createElement("a");
    link.download = `screenshot_${screenshot.id}.${format}`;

    if (format === "jpg" && screenshot.dataUrl.startsWith("data:image/png")) {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        link.href = canvas.toDataURL("image/jpeg", 0.92);
        link.click();
      };
      img.src = screenshot.dataUrl;
    } else {
      link.href = screenshot.dataUrl;
      link.click();
    }

    onDownload?.(screenshot, format);
    setContextMenu(null);
  };

  const handleCopy = async (screenshot: ScreenshotData) => {
    try {
      const img = new Image();
      img.onload = async () => {
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
        if (blob) {
          await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
        }
      };
      img.src = screenshot.dataUrl;
      onCopy?.(screenshot);
    } catch {
      // Clipboard not available
    }
    setContextMenu(null);
  };

  const handleDelete = (screenshotId: string) => {
    onDelete?.(screenshotId);
    if (previewingScreenshot?.id === screenshotId) {
      setPreviewingScreenshot(null);
    }
    setContextMenu(null);
  };

  return (
    <>
      <div className="rounded-xl border border-border/8 bg-secondary overflow-hidden">
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="flex w-full items-center justify-between p-3 text-left hover:bg-secondary transition-colors"
        >
          <div className="flex items-center gap-2">
            <Camera01Icon className="h-4 w-4 text-foreground/40" />
            <span className="text-xs font-semibold uppercase tracking-[0.2em] text-foreground/45">
              Screenshots
            </span>
            <span className="text-[10px] text-foreground/25 ml-1">{screenshots.length}</span>
          </div>
          {isOpen ? <ArrowUp01Icon className="h-3.5 w-3.5 text-foreground/30" /> : <ArrowDown01Icon className="h-3.5 w-3.5 text-foreground/30" />}
        </button>

        <AnimatePresence>
          {isOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              {screenshots.length === 0 ? (
                <div className="px-3 pb-3 text-xs text-foreground/25">No screenshots captured</div>
              ) : (
                <div className={cn("grid gap-2 p-3 pt-0", compact ? "grid-cols-2" : "grid-cols-3")}>
                  {screenshots.map((screenshot) => (
                    <button
                      key={screenshot.id}
                      onClick={() => handlePreview(screenshot)}
                      onContextMenu={(e) => handleContextMenu(e, screenshot)}
                      className="group relative aspect-video rounded-lg border border-border/8 overflow-hidden bg-background/40 hover:border-border/20 transition-all"
                    >
                      {screenshot.thumbnailDataUrl || screenshot.dataUrl ? (
                        <img
                          src={screenshot.thumbnailDataUrl || screenshot.dataUrl}
                          alt={`Screenshot at ${formatTimestamp(screenshot.timestamp)}`}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          <Image01Icon className="h-5 w-5 text-foreground/20" />
                        </div>
                      )}
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-1">
                        <span className="text-[9px] font-mono text-white/80">{formatTimestamp(screenshot.timestamp)}</span>
                      </div>
                      <div className="absolute inset-x-0 top-0 p-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <span className="text-[8px] text-white/60 bg-black/40 rounded px-1 py-0.5">{getCaptureLabel(screenshot.triggerEvent)}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {contextMenu && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.12 }}
            className="fixed z-[60] min-w-[160px] rounded-xl border border-border/8 bg-background p-1.5 shadow-xl"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onClick={() => setContextMenu(null)}
          >
            <button
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-foreground/70 hover:bg-foreground/[0.06]"
              onClick={() => handlePreview(contextMenu.screenshot)}
            >
              <ZoomInAreaIcon className="h-3.5 w-3.5" />
              Open Preview
            </button>
            <button
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-foreground/70 hover:bg-foreground/[0.06]"
              onClick={() => downloadAsFormat(contextMenu.screenshot, "png")}
            >
              <Download01Icon className="h-3.5 w-3.5" />
              Download PNG
            </button>
            <button
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-foreground/70 hover:bg-foreground/[0.06]"
              onClick={() => downloadAsFormat(contextMenu.screenshot, "jpg")}
            >
              <Download01Icon className="h-3.5 w-3.5" />
              Download JPG
            </button>
            <button
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-foreground/70 hover:bg-foreground/[0.06]"
              onClick={() => handleCopy(contextMenu.screenshot)}
            >
              <Copy01Icon className="h-3.5 w-3.5" />
              Copy Image
            </button>
            <div className="my-1 border-t border-border/8" />
            <button
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-red-400 hover:bg-red-400/10"
              onClick={() => handleDelete(contextMenu.screenshot.id)}
            >
              <Delete02Icon className="h-3.5 w-3.5" />
              Delete Screenshot
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {previewingScreenshot && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 backdrop-blur-sm"
            onClick={() => { setPreviewingScreenshot(null); onPreview?.(null); }}
          >
            <button
              className="absolute top-4 right-4 rounded-xl bg-white/10 p-2 text-white hover:bg-white/20 transition"
              onClick={() => { setPreviewingScreenshot(null); onPreview?.(null); }}
            >
              <Cancel01Icon className="h-5 w-5" />
            </button>
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-2">
              <button
                className="rounded-xl bg-white/10 px-4 py-2 text-xs text-white hover:bg-white/20 transition"
                onClick={() => downloadAsFormat(previewingScreenshot, "png")}
              >
                Download PNG
              </button>
              <button
                className="rounded-xl bg-white/10 px-4 py-2 text-xs text-white hover:bg-white/20 transition"
                onClick={() => downloadAsFormat(previewingScreenshot, "jpg")}
              >
                Download JPG
              </button>
              <button
                className="rounded-xl bg-white/10 px-4 py-2 text-xs text-white hover:bg-white/20 transition"
                onClick={() => handleCopy(previewingScreenshot)}
              >
                Copy Image
              </button>
              <button
                className="rounded-xl bg-red-400/20 px-4 py-2 text-xs text-red-300 hover:bg-red-400/30 transition"
                onClick={() => handleDelete(previewingScreenshot.id)}
              >
                Delete
              </button>
            </div>
            <div className="absolute top-4 left-4 text-xs text-white/60 font-mono">
              {formatTimestamp(previewingScreenshot.timestamp)}
            </div>
            <img
              src={previewingScreenshot.dataUrl}
              alt={`Screenshot at ${formatTimestamp(previewingScreenshot.timestamp)}`}
              className="max-h-[85vh] max-w-[90vw] rounded-xl shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
