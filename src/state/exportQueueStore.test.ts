import { beforeEach, describe, expect, it } from "vitest";
import { autoConcurrency, useExportQueueStore, type ExportJobResult } from "./exportQueueStore";

function deferred() {
  let resolve!: (value: ExportJobResult | null) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<ExportJobResult | null>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const statuses = () => useExportQueueStore.getState().jobs.map((j) => j.status);
const result = (name: string): ExportJobResult => ({ filePath: `/tmp/${name}`, fileName: name, sizeBytes: 10 });

describe("export queue", () => {
  beforeEach(() => {
    useExportQueueStore.setState({ jobs: [], concurrency: 1, panelOpen: false });
  });

  it("auto runs one at a time unless the machine is strong", () => {
    expect(autoConcurrency({ cores: 4, memoryGb: 8 })).toBe(1);
    expect(autoConcurrency({ cores: 8, memoryGb: 8 })).toBe(1);
    expect(autoConcurrency({ cores: 12, memoryGb: 4 })).toBe(1);
    expect(autoConcurrency({ cores: 16, memoryGb: 8 })).toBe(2);
    expect(autoConcurrency({ cores: 16, memoryGb: null })).toBe(2);
  });

  it("starts the next job only when the previous one finishes", async () => {
    const a = deferred();
    const b = deferred();
    const { enqueue } = useExportQueueStore.getState();
    enqueue({ name: "a", detail: "", run: () => a.promise });
    enqueue({ name: "b", detail: "", run: () => b.promise });
    await flush();
    expect(statuses()).toEqual(["running", "queued"]);
    a.resolve(result("a"));
    await flush();
    expect(statuses()).toEqual(["done", "running"]);
    b.reject(new Error("disk full"));
    await flush();
    expect(statuses()).toEqual(["done", "failed"]);
    expect(useExportQueueStore.getState().jobs[1].error).toBe("disk full");
  });

  it("runs two together when set to 2", async () => {
    useExportQueueStore.getState().setConcurrency(2);
    const runs = [deferred(), deferred(), deferred()];
    for (const [i, d] of runs.entries()) {
      useExportQueueStore.getState().enqueue({ name: `j${i}`, detail: "", run: () => d.promise });
    }
    await flush();
    expect(statuses()).toEqual(["running", "running", "queued"]);
    runs[1].resolve(result("j1"));
    await flush();
    expect(statuses()).toEqual(["running", "done", "running"]);
  });

  it("cancelling a running job aborts it and moves on", async () => {
    let seenSignal: AbortSignal | null = null;
    const next = deferred();
    const { enqueue, cancel } = useExportQueueStore.getState();
    const firstId = enqueue({
      name: "a",
      detail: "",
      run: (signal) =>
        new Promise((_, reject) => {
          seenSignal = signal;
          signal.addEventListener("abort", () => reject(new DOMException("x", "AbortError")));
        }),
    });
    enqueue({ name: "b", detail: "", run: () => next.promise });
    await flush();
    cancel(firstId);
    await flush();
    expect(seenSignal!.aborted).toBe(true);
    expect(statuses()).toEqual(["cancelled", "running"]);
  });

  it("a waiting job can be cancelled and finished ones cleared", async () => {
    const a = deferred();
    const { enqueue, cancel, clearFinished } = useExportQueueStore.getState();
    enqueue({ name: "a", detail: "", run: () => a.promise });
    const waiting = enqueue({ name: "b", detail: "", run: () => a.promise });
    cancel(waiting);
    expect(statuses()).toEqual(["running", "cancelled"]);
    a.resolve(result("a"));
    await flush();
    clearFinished();
    expect(statuses()).toEqual([]);
  });
});
