/**
 * NativePipelineStatus — shows the hybrid architecture status in the editor sidebar.
 *
 * Displays:
 *  - Whether running in Electron (native) or browser (fallback) mode
 *  - Cursor dataset stats (samples, clicks, scrolls)
 *  - Zoom keyframe summary
 *  - Import controls for loading a cursor.json sidecar
 *  - A clear unsupported-state notice in browser fallback mode
 */

import React, { useRef } from "react";
import { cn } from "@/lib/utils";
import { ComputerIcon, CursorPointer01Icon, Chip02Icon, File01Icon, Upload01Icon, CheckmarkCircle02Icon, AlertCircleIcon, ZoomInAreaIcon, Activity01Icon, Alert02Icon, CancelCircleIcon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { CursorDatasetAccessor, loadDatasetFromFile } from "@/lib/cursorDataset";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import type { CaptureMode, CaptureCapabilities } from "@/lib/nativeBridge";

interface NativePipelineStatusProps {
  isNative: boolean;
  /** Active capture pipeline mode — preferred over `isNative` */
  captureMode?: CaptureMode;
  /** Full capability set — preferred over captureMode/isNative when provided */
  capabilities?: CaptureCapabilities;
  /** Feature flags from the hybrid recorder */
  features?: {
    cursorTelemetry: boolean;
    cursorSuppression: boolean;
    cursorReplacement: boolean;
    smartZoom: boolean;
    zoomKeyframes: boolean;
  };
  cursorDataset: CursorDatasetAccessor | null;
  zoomKeyframes: ZoomKeyframe[];
  liveSampleCount?: number;
  isRecording?: boolean;
  onDatasetLoaded?: (dataset: CursorDatasetAccessor) => void;
  className?: string;
}

export function NativePipelineStatus({
  isNative,
  captureMode,
  capabilities,
  features,
  cursorDataset,
  zoomKeyframes,
  liveSampleCount = 0,
  isRecording = false,
  onDatasetLoaded,
  className,
}: NativePipelineStatusProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mode = captureMode ?? (isNative ? "native" : "browser_fallback");
  // Resolve capability flags — prefer explicit capabilities object if provided
  const caps = capabilities ?? {
    mode: mode === "native" ? ("native_windows" as const) : ("browser_fallback" as const),
    hasDesktopTelemetry: mode === "native",
    hasDpiAwareCursorMapping: mode === "native",
    supportsCursorSuppression: mode === "native",
    supportsSmartZoom: mode === "native",
    supportsCursorReplacement: mode === "native",
    supportsDeterministicReplay: mode === "native",
  };
  const isBrowserFallback = caps.mode === "browser_fallback";

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = await loadDatasetFromFile(file);
      onDatasetLoaded?.(new CursorDatasetAccessor(raw));
    } catch (err) {
      console.error("[NativePipeline] Failed to load dataset:", err);
    }
  };

  const hasDataset = cursorDataset !== null;
  const clickCount = hasDataset ? cursorDataset.totalClicks : 0;
  const sampleCount = hasDataset ? cursorDataset.totalSamples : liveSampleCount;
  const zoomInKfs = zoomKeyframes.filter((k) => k.scale > 1);

  return (
    <div className={cn("space-y-3 text-xs", className)}>
      {/* Mode badge */}
      <div className="flex items-center gap-2">
        <div
          className={cn(
            "flex items-center gap-1.5 px-2 py-1 rounded-full text-xs font-medium border",
            !isBrowserFallback
              ? "bg-lime-500/20 border-lime-500/40 text-lime-300"
              : "bg-amber-500/20 border-amber-500/40 text-amber-300"
          )}
        >
          {!isBrowserFallback ? <Chip02Icon size={10} /> : <ComputerIcon size={10} />}
          {!isBrowserFallback ? "Native Windows" : "Browser Fallback"}
        </div>
        {isRecording && (
          <div className="flex items-center gap-1 text-red-400 animate-pulse">
            <Activity01Icon size={10} />
            <span>Recording</span>
          </div>
        )}
      </div>

      {/* ── Browser fallback: unsupported feature notice ── */}
      {isBrowserFallback && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-amber-400 font-medium">
            <Alert02Icon size={11} />
            <span>Limited mode — browser only</span>
          </div>
          <p className="text-amber-500/80 leading-relaxed">
            Install the{" "}
            <span className="text-amber-300 font-medium">Electron Windows app</span>{" "}
            for native cursor telemetry, DPI-aware mapping, Smart Zoom, and cursor replacement.
          </p>
          <ul className="space-y-1 pl-1">
            {[
              { label: "Desktop cursor telemetry", supported: caps.hasDesktopTelemetry },
              { label: "Windows DPI-aware mapping", supported: caps.hasDpiAwareCursorMapping },
              { label: "System cursor suppression", supported: caps.supportsCursorSuppression },
              { label: "Smart Zoom & zoom keyframes", supported: caps.supportsSmartZoom },
              { label: "Frame-deterministic replay", supported: caps.supportsDeterministicReplay },
            ].map((item) => (
              <li key={item.label} className="flex items-center gap-1.5 text-amber-500/70">
                <CancelCircleIcon size={9} className="shrink-0 text-amber-500/50" />
                {item.label}
              </li>
            ))}
          </ul>
          <p className="text-slate-500 text-[10px] pt-0.5">
            Preview recording works normally. Install the Electron app for the
            full Windows telemetry pipeline.
          </p>
        </div>
      )}

      {/* Architecture description */}
      <div className="text-slate-500 leading-relaxed">
        {!isBrowserFallback ? (
          <>
            <span className="text-slate-400 font-medium">Windows native</span> cursor
            telemetry via Raw Input — DPI-aware, multi-ComputerIcon, 60fps.
          </>
        ) : (
          <>
            <span className="text-slate-400 font-medium">Browser DOM</span> cursor
            tracking via mousemove + rAF heartbeat.{" "}
            <span className="text-amber-400">
              Install the Electron app for full Windows telemetry.
            </span>
          </>
        )}
      </div>

      {/* Pipeline stages */}
      <div className="space-y-1.5">
        <Label className="text-slate-400 text-xs uppercase tracking-widest">Pipeline</Label>
        <PipelineStage
          icon={<ComputerIcon size={10} />}
          label="Video Capture"
          status="ok"
          detail={!isBrowserFallback ? "desktopCapturer" : "getDisplayMedia"}
        />
        <PipelineStage
          icon={<CursorPointer01Icon size={10} />}
          label="Cursor Telemetry"
          status={
            isBrowserFallback
              ? "degraded"
              : hasDataset
              ? "ok"
              : isRecording
              ? "active"
              : "pending"
          }
          detail={
            isBrowserFallback
              ? "DOM-only · not DPI-aware · no desktop telemetry"
              : hasDataset
              ? `Native Windows · ${sampleCount.toLocaleString()} samples · ${clickCount} clicks`
              : isRecording
              ? `Native Windows · ${liveSampleCount.toLocaleString()} samples live`
              : "Awaiting recording"
          }
        />
        <PipelineStage
          icon={<ZoomInAreaIcon size={10} />}
          label="Smart Zoom"
          status={
            isBrowserFallback
              ? "unsupported"
              : zoomKeyframes.length > 0
              ? "ok"
              : "pending"
          }
          detail={
            isBrowserFallback
              ? "Unsupported in browser mode · requires native telemetry"
              : zoomKeyframes.length > 0
              ? `${zoomInKfs.length} zoom events · ${zoomKeyframes.length} total`
              : "Generated after recording"
          }
        />
        <PipelineStage
          icon={<CursorPointer01Icon size={10} />}
          label="Cursor Replacement"
          status={
            isBrowserFallback
              ? "unsupported"
              : hasDataset
              ? "ok"
              : "pending"
          }
          detail={
            isBrowserFallback
              ? "Unsupported in browser mode · requires native telemetry"
              : hasDataset
              ? "Supported · Native Windows"
              : "Awaiting recording"
          }
        />
        <PipelineStage
          icon={<File01Icon size={10} />}
          label="cursor.json"
          status={hasDataset ? "ok" : "pending"}
          detail={
            hasDataset
              ? `v${2} · ${cursorDataset.duration.toFixed(1)}s · ${cursorDataset.sampleRate}fps`
              : "Not yet generated"
          }
        />
      </div>

      {/* Import cursor.json */}
      {!hasDataset && (
        <div className="pt-1">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={handleFileImport}
          />
          <Button
            variant="outline"
            size="sm"
            className="w-full h-7 text-xs border-slate-700 text-slate-400 hover:text-slate-200 hover:border-slate-600 gap-1.5"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload01Icon size={10} />
            Import cursor.json
          </Button>
          <p className="text-slate-600 mt-1 text-center">
            Load a cursor.json sidecar from a previous recording
          </p>
        </div>
      )}
    </div>
  );
}

// ── Sub-components ───────────────────────────────────────────────────────────

interface PipelineStageProps {
  icon: React.ReactNode;
  label: string;
  status: "ok" | "pending" | "active" | "error" | "degraded" | "unsupported";
  detail?: string;
}

function PipelineStage({ icon, label, status, detail }: PipelineStageProps) {
  return (
    <div className="flex items-start gap-2">
      <div
        className={cn(
          "mt-0.5 shrink-0",
          status === "ok" && "text-green-400",
          status === "active" && "text-blue-400 animate-pulse",
          status === "pending" && "text-slate-600",
          status === "error" && "text-red-400",
          status === "degraded" && "text-amber-400",
          status === "unsupported" && "text-slate-600"
        )}
      >
        {status === "ok" ? (
          <CheckmarkCircle02Icon size={10} />
        ) : status === "error" ? (
          <AlertCircleIcon size={10} />
        ) : status === "unsupported" ? (
          <CancelCircleIcon size={10} />
        ) : status === "degraded" ? (
          <Alert02Icon size={10} />
        ) : (
          icon
        )}
      </div>
      <div className="min-w-0">
        <span
          className={cn(
            "font-medium",
            status === "ok" && "text-slate-300",
            status === "active" && "text-blue-300",
            status === "pending" && "text-slate-600",
            status === "error" && "text-red-400",
            status === "degraded" && "text-amber-400",
            status === "unsupported" && "text-slate-600 line-through"
          )}
        >
          {label}
        </span>
        {detail && (
          <p className={cn(
            "truncate",
            status === "unsupported" ? "text-slate-700" : "text-slate-600"
          )}>{detail}</p>
        )}
      </div>
    </div>
  );
}

export default NativePipelineStatus;
