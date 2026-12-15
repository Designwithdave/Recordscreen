import { useMemo } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircleIcon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Download01Icon,
  Folder01Icon,
  Loading01Icon,
} from "hugeicons-react";
import { cn } from "@/lib/utils";
import { isElectron } from "@/lib/nativeBridge";
import {
  autoConcurrency,
  readHardwareInfo,
  resolveConcurrency,
  useExportQueueStore,
  type ExportConcurrencySetting,
  type ExportJob,
} from "@/state/exportQueueStore";
import "./export-queue.css";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function showInFolder(path: string) {
  const bridge = (window as unknown as { electronBridge?: { showInFolder?(p: string): Promise<void> } })
    .electronBridge;
  void bridge?.showInFolder?.(path);
}

function JobRow({ job }: { job: ExportJob }) {
  const cancel = useExportQueueStore((s) => s.cancel);
  const remove = useExportQueueStore((s) => s.remove);
  const active = job.status === "running" || job.status === "queued";
  return (
    <li className="sr-export-queue__job" data-status={job.status}>
      <div className="sr-export-queue__job-icon" aria-hidden="true">
        {job.status === "running" ? (
          <Loading01Icon className="h-4 w-4 animate-spin" />
        ) : job.status === "done" ? (
          <CheckmarkCircle02Icon className="h-4 w-4" />
        ) : job.status === "failed" ? (
          <AlertCircleIcon className="h-4 w-4" />
        ) : (
          <Download01Icon className="h-4 w-4" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[13px] font-medium" title={job.name}>
            {job.name}
          </span>
          <span className="shrink-0 tabular-nums text-[11px] opacity-70">
            {job.status === "running"
              ? `${job.percent}%`
              : job.status === "done"
                ? formatBytes(job.result?.sizeBytes ?? 0)
                : job.status === "queued"
                  ? "Waiting"
                  : job.status === "failed"
                    ? "Failed"
                    : "Cancelled"}
          </span>
        </div>
        <div className="truncate text-[11px] opacity-60" title={job.error ?? undefined}>
          {job.status === "failed" && job.error ? job.error : job.status === "running" ? job.statusText : job.detail}
        </div>
        {job.status === "running" && (
          <div className="sr-export-queue__bar" aria-hidden="true">
            <i style={{ width: `${Math.max(2, job.percent)}%` }} />
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {job.status === "done" && job.result?.filePath && isElectron() && (
          <button
            type="button"
            className="sr-export-queue__icon-btn"
            onClick={() => showInFolder(job.result!.filePath!)}
            title="Show in folder"
            aria-label={`Show ${job.name} in folder`}
          >
            <Folder01Icon className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          className="sr-export-queue__icon-btn"
          onClick={() => (active ? cancel(job.id) : remove(job.id))}
          title={active ? "Cancel" : "Remove from list"}
          aria-label={active ? `Cancel ${job.name}` : `Remove ${job.name}`}
        >
          <Cancel01Icon className="h-3.5 w-3.5" />
        </button>
      </div>
    </li>
  );
}

/**
 * Floating export queue (bottom left of the editor). Collapsed it's a pill
 * with the overall progress; expanded it lists every job with cancel/remove
 * and the "Run at once" setting. Hidden when the queue is empty.
 */
export default function ExportQueuePanel() {
  const jobs = useExportQueueStore((s) => s.jobs);
  const open = useExportQueueStore((s) => s.panelOpen);
  const setOpen = useExportQueueStore((s) => s.setPanelOpen);
  const concurrency = useExportQueueStore((s) => s.concurrency);
  const setConcurrency = useExportQueueStore((s) => s.setConcurrency);
  const clearFinished = useExportQueueStore((s) => s.clearFinished);

  const hardware = useMemo(() => readHardwareInfo(), []);
  const autoValue = autoConcurrency(hardware);
  const effective = resolveConcurrency(concurrency, hardware);

  const counts = useMemo(() => {
    const c = { queued: 0, running: 0, done: 0, failed: 0, cancelled: 0 };
    for (const job of jobs) c[job.status] += 1;
    return c;
  }, [jobs]);
  const pending = counts.queued + counts.running;
  const finished = counts.done + counts.failed + counts.cancelled;
  // Overall progress across everything still in the list that will produce a file.
  const overall = useMemo(() => {
    const relevant = jobs.filter((j) => j.status !== "cancelled" && j.status !== "failed");
    if (relevant.length === 0) return 0;
    const sum = relevant.reduce((acc, j) => acc + (j.status === "done" ? 100 : j.status === "running" ? j.percent : 0), 0);
    return Math.round(sum / relevant.length);
  }, [jobs]);

  if (jobs.length === 0) return null;

  const options: { value: ExportConcurrencySetting; label: string }[] = [
    { value: "auto", label: `Auto (${autoValue})` },
    { value: 1, label: "1" },
    { value: 2, label: "2" },
  ];

  return (
    <div className="sr-export-queue" data-open={open ? "true" : undefined}>
      <AnimatePresence initial={false}>
        {open && (
          <motion.section
            key="panel"
            className="sr-export-queue__panel"
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            aria-label="Export queue"
          >
            <header className="sr-export-queue__head">
              <div>
                <h3 className="text-[13px] font-semibold">Export queue</h3>
                <p className="text-[11px] opacity-60">
                  {pending > 0
                    ? `${counts.running} running · ${counts.queued} waiting`
                    : `${counts.done} of ${jobs.length} saved`}
                </p>
              </div>
              <button
                type="button"
                className="sr-export-queue__icon-btn"
                onClick={() => setOpen(false)}
                aria-label="Collapse export queue"
                title="Collapse"
              >
                <Cancel01Icon className="h-3.5 w-3.5" />
              </button>
            </header>
            <ul className="sr-export-queue__list">
              {jobs.map((job) => (
                <JobRow key={job.id} job={job} />
              ))}
            </ul>
            <footer className="sr-export-queue__foot">
              <div
                className="flex items-center gap-1.5"
                title={`This computer: ${hardware.cores} cores${hardware.memoryGb ? `, ${hardware.memoryGb}+ GB memory` : ""}. Auto runs ${autoValue === 1 ? "one export at a time" : "two exports together"}.`}
              >
                <span className="text-[11px] opacity-70">Run at once</span>
                <div className="sr-export-queue__seg" role="radiogroup" aria-label="Exports to run at once">
                  {options.map((o) => (
                    <button
                      key={String(o.value)}
                      type="button"
                      role="radio"
                      aria-checked={concurrency === o.value}
                      className={cn(concurrency === o.value && "is-active")}
                      onClick={() => setConcurrency(o.value)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
              {finished > 0 && (
                <button type="button" className="text-[11px] underline-offset-2 opacity-70 hover:underline" onClick={clearFinished}>
                  Clear finished
                </button>
              )}
            </footer>
            {effective === 2 && pending > 1 && (
              <p className="sr-export-queue__note">Two exports run together on this computer.</p>
            )}
          </motion.section>
        )}
      </AnimatePresence>
      {!open && (
        <button type="button" className="sr-export-queue__pill" onClick={() => setOpen(true)} aria-label="Show export queue">
          {pending > 0 ? (
            <Loading01Icon className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <CheckmarkCircle02Icon className="h-3.5 w-3.5" />
          )}
          <span className="text-[12px] font-medium">
            {pending > 0 ? `Exporting ${counts.done + 1} of ${jobs.length - counts.cancelled - counts.failed}` : "Exports done"}
          </span>
          {pending > 0 && <span className="tabular-nums text-[11px] opacity-70">{overall}%</span>}
        </button>
      )}
    </div>
  );
}
