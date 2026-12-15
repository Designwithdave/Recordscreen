import { create } from "zustand";

/**
 * Export queue: several exports lined up and run back to back.
 *
 * Each job carries its own `run` closure, built by the export dialog from the
 * recording's settings at the moment it was queued, so later edits (or
 * switching tabs) don't change a job that's waiting. Jobs run one at a time on
 * most machines; a machine with lots of cores and memory may run two together.
 * "Auto" decides from the hardware; the user can force 1 or 2.
 */

export type ExportJobStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export interface ExportJobUi {
  status: (text: string) => void;
  /** 0..100 */
  percent: (value: number) => void;
}

export interface ExportJobResult {
  filePath: string | null;
  fileName: string;
  sizeBytes: number;
}

export interface ExportJob {
  id: string;
  name: string;
  /** "1080p · 60 fps · High" */
  detail: string;
  status: ExportJobStatus;
  statusText: string;
  percent: number;
  error: string | null;
  result: ExportJobResult | null;
  queuedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export type ExportConcurrencySetting = "auto" | 1 | 2;

type JobRunner = (signal: AbortSignal, ui: ExportJobUi) => Promise<ExportJobResult | null>;

interface ExportQueueState {
  jobs: ExportJob[];
  concurrency: ExportConcurrencySetting;
  panelOpen: boolean;
  enqueue: (job: { name: string; detail: string; run: JobRunner }) => string;
  cancel: (id: string) => void;
  remove: (id: string) => void;
  clearFinished: () => void;
  setConcurrency: (value: ExportConcurrencySetting) => void;
  setPanelOpen: (open: boolean) => void;
}

const CONCURRENCY_KEY = "screenrec.exportQueue.concurrency";

function loadConcurrency(): ExportConcurrencySetting {
  try {
    const raw = globalThis.localStorage?.getItem(CONCURRENCY_KEY);
    if (raw === "1") return 1;
    if (raw === "2") return 2;
  } catch {
    // Storage can be unavailable; fall back to auto.
  }
  return "auto";
}

export interface HardwareInfo {
  cores: number;
  /** GB, as reported by the browser (Chromium caps this at 8). */
  memoryGb: number | null;
}

export function readHardwareInfo(): HardwareInfo {
  const nav = (globalThis.navigator ?? {}) as Navigator & { deviceMemory?: number };
  const cores = Number(nav.hardwareConcurrency) || 4;
  const memoryGb = typeof nav.deviceMemory === "number" ? nav.deviceMemory : null;
  return { cores, memoryGb };
}

/**
 * How many exports run at once on "Auto". Each export already spreads its
 * rendering over half the cores, so a second export only helps when there are
 * plenty left over: 12+ logical cores and at least 8 GB of memory.
 */
export function autoConcurrency(info: HardwareInfo = readHardwareInfo()): 1 | 2 {
  const enoughMemory = info.memoryGb == null || info.memoryGb >= 8;
  return info.cores >= 12 && enoughMemory ? 2 : 1;
}

export function resolveConcurrency(setting: ExportConcurrencySetting, info?: HardwareInfo): 1 | 2 {
  return setting === "auto" ? autoConcurrency(info) : setting;
}

const runners = new Map<string, JobRunner>();
const controllers = new Map<string, AbortController>();
let idCounter = 0;

export const useExportQueueStore = create<ExportQueueState>((set, get) => {
  const patchJob = (id: string, patch: Partial<ExportJob>) =>
    set((state) => ({
      jobs: state.jobs.map((job) => (job.id === id ? { ...job, ...patch } : job)),
    }));

  const pump = () => {
    const { jobs, concurrency } = get();
    const limit = resolveConcurrency(concurrency);
    let running = jobs.filter((job) => job.status === "running").length;
    for (const job of jobs) {
      if (running >= limit) break;
      if (job.status !== "queued") continue;
      running += 1;
      void start(job.id);
    }
  };

  const start = async (id: string) => {
    const run = runners.get(id);
    if (!run) {
      patchJob(id, { status: "failed", error: "This export can no longer be run.", finishedAt: Date.now() });
      return;
    }
    const controller = new AbortController();
    controllers.set(id, controller);
    patchJob(id, { status: "running", statusText: "Preparing…", startedAt: Date.now(), percent: 0 });
    let lastPercent = -1;
    const ui: ExportJobUi = {
      status: (text) => patchJob(id, { statusText: text }),
      percent: (value) => {
        const rounded = Math.max(0, Math.min(100, Math.round(value)));
        if (rounded === lastPercent) return;
        lastPercent = rounded;
        patchJob(id, { percent: rounded });
      },
    };
    try {
      const result = await run(controller.signal, ui);
      if (controller.signal.aborted) {
        patchJob(id, { status: "cancelled", statusText: "Cancelled", finishedAt: Date.now() });
      } else if (!result) {
        patchJob(id, { status: "cancelled", statusText: "Not saved", finishedAt: Date.now() });
      } else {
        patchJob(id, { status: "done", statusText: "Saved", percent: 100, result, finishedAt: Date.now() });
      }
    } catch (error) {
      const aborted =
        controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
      patchJob(id, {
        status: aborted ? "cancelled" : "failed",
        statusText: aborted ? "Cancelled" : "Failed",
        error: aborted ? null : error instanceof Error ? error.message : String(error),
        finishedAt: Date.now(),
      });
    } finally {
      controllers.delete(id);
      runners.delete(id);
      pump();
    }
  };

  return {
    jobs: [],
    concurrency: loadConcurrency(),
    panelOpen: false,
    enqueue: ({ name, detail, run }) => {
      idCounter += 1;
      const id = `export-${Date.now().toString(36)}-${idCounter}`;
      runners.set(id, run);
      set((state) => ({
        panelOpen: true,
        jobs: [
          ...state.jobs,
          {
            id,
            name,
            detail,
            status: "queued",
            statusText: "Waiting",
            percent: 0,
            error: null,
            result: null,
            queuedAt: Date.now(),
            startedAt: null,
            finishedAt: null,
          },
        ],
      }));
      pump();
      return id;
    },
    cancel: (id) => {
      const job = get().jobs.find((j) => j.id === id);
      if (!job) return;
      if (job.status === "queued") {
        runners.delete(id);
        patchJob(id, { status: "cancelled", statusText: "Cancelled", finishedAt: Date.now() });
        return;
      }
      if (job.status === "running") {
        patchJob(id, { statusText: "Cancelling…" });
        controllers.get(id)?.abort();
      }
    },
    remove: (id) => {
      const job = get().jobs.find((j) => j.id === id);
      if (!job || job.status === "running") return;
      runners.delete(id);
      set((state) => ({ jobs: state.jobs.filter((j) => j.id !== id) }));
    },
    clearFinished: () =>
      set((state) => ({
        jobs: state.jobs.filter((j) => j.status === "queued" || j.status === "running"),
      })),
    setConcurrency: (value) => {
      try {
        globalThis.localStorage?.setItem(CONCURRENCY_KEY, String(value));
      } catch {
        // Not persisted; still applies for this session.
      }
      set({ concurrency: value });
      pump();
    },
    setPanelOpen: (open) => set({ panelOpen: open }),
  };
});

/** True while any job is waiting or running. */
export function isExportQueueBusy(jobs: readonly ExportJob[]): boolean {
  return jobs.some((job) => job.status === "queued" || job.status === "running");
}
