import { useEffect } from "react";
import {
  AlertCircleIcon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Copy01Icon,
  GoogleDriveIcon,
  Link01Icon,
  Loading01Icon,
} from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { nativeBridge } from "@/lib/nativeBridge";
import { useAppMode } from "@/state/appMode";
import {
  cancelInstantShare,
  ensureInstantShareListener,
  useInstantShareStore,
} from "@/state/instantShareStore";

function formatMB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Floating status card for instant share: live upload progress while
 * recording, "link copied" at Stop, and "ready" once Drive has the file.
 */
export default function InstantShareCard() {
  const current = useInstantShareStore((s) => s.current);
  const dismiss = useInstantShareStore((s) => s.dismiss);
  const { mode } = useAppMode();

  useEffect(() => {
    ensureInstantShareListener();
  }, []);

  if (!current || mode !== "studio") return null;

  const remaining = Math.max(0, current.bytesRecorded - current.bytesUploaded);
  const pct =
    current.bytesRecorded > 0
      ? Math.min(100, Math.round((current.bytesUploaded / current.bytesRecorded) * 100))
      : 0;

  const copy = () => {
    if (current.shareUrl) {
      void nativeBridge.instantShareCopyLink(current.shareUrl).then((ok) => {
        if (ok) useInstantShareStore.setState({ current: { ...current, linkCopied: true } });
      });
    }
  };

  let title: string;
  let detail: string;
  let icon = <Loading01Icon className="h-4 w-4 animate-spin text-lime-400" />;
  switch (current.phase) {
    case "starting":
      title = "Starting instant share…";
      detail = "Opening an upload on Google Drive";
      break;
    case "live":
      title = "Uploading while you record";
      detail = `${formatMB(current.bytesUploaded)} on Drive · ${formatMB(remaining)} waiting`;
      icon = <GoogleDriveIcon className="h-4 w-4 text-lime-400" />;
      break;
    case "finishing":
      title = current.linkCopied ? "Link copied — finishing upload" : "Finishing upload";
      detail = `${formatMB(remaining)} left to send`;
      break;
    case "ready":
      title = "Link ready";
      detail = "Anyone with the link can watch. Drive may take a minute to process the video.";
      icon = <CheckmarkCircle02Icon className="h-4 w-4 text-green-400" />;
      break;
    case "error":
      title = "Instant share failed";
      detail = current.error ?? "Upload failed. The recording is still saved on this computer.";
      icon = <AlertCircleIcon className="h-4 w-4 text-red-400" />;
      break;
    case "cancelled":
      title = "Instant share stopped";
      detail = "Nothing was kept on Google Drive.";
      icon = <Cancel01Icon className="h-4 w-4 text-foreground/50" />;
      break;
    default:
      return null;
  }

  const canCancel = current.phase === "starting" || current.phase === "live";

  return (
    <div
      role="status"
      className="fixed bottom-4 right-4 z-[80] w-80 rounded-2xl border border-border/40 bg-background/95 p-3.5 shadow-2xl backdrop-blur"
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 shrink-0">{icon}</div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">{title}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>
        </div>
        <button
          aria-label="Close"
          className="text-foreground/40 hover:text-foreground"
          onClick={() => (canCancel ? void cancelInstantShare() : dismiss())}
          title={canCancel ? "Stop sharing" : "Close"}
        >
          <Cancel01Icon className="h-3.5 w-3.5" />
        </button>
      </div>

      {(current.phase === "live" || current.phase === "finishing") && (
        <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-secondary">
          <div className="h-full rounded-full bg-lime-500 transition-[width]" style={{ width: `${pct}%` }} />
        </div>
      )}

      {current.shareUrl && current.phase !== "cancelled" && (
        <div className="mt-2.5 flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-border/30 bg-secondary/50 px-2 py-1.5">
            <Link01Icon className="h-3 w-3 shrink-0 text-foreground/50" />
            <span className="truncate font-mono text-[11px] text-foreground/70">{current.shareUrl}</span>
          </div>
          <Button size="sm" variant="secondary" className="h-7 gap-1 px-2 text-xs" onClick={copy}>
            <Copy01Icon className="h-3 w-3" />
            {current.linkCopied ? "Copied" : "Copy"}
          </Button>
        </div>
      )}
    </div>
  );
}
