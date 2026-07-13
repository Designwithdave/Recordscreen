import type { ConsoleLogEntry } from "./types";

let logCounter = 0;

export class ConsoleLogCollector {
  private logs: ConsoleLogEntry[] = [];
  private startTime = 0;
  private originalConsole: Partial<Record<"error" | "warn" | "log" | "info" | "debug", (...args: unknown[]) => void>> = {};
  private active = false;

  start(): void {
    this.startTime = Date.now();
    this.logs = [];
    this.active = true;
    this.interceptConsole();
  }

  stop(): ConsoleLogEntry[] {
    this.active = false;
    this.restoreConsole();
    return [...this.logs];
  }

  reset(): void {
    this.logs = [];
    this.startTime = 0;
    if (this.active) this.restoreConsole();
  }

  getLogs(): ConsoleLogEntry[] {
    return [...this.logs];
  }

  private addLog(level: ConsoleLogEntry["level"], message: string, stack?: string): void {
    if (!this.active) return;
    const timestamp = Date.now() - this.startTime;
    this.logs.push({
      id: `log_${String(++logCounter).padStart(3, "0")}`,
      timestamp,
      level,
      message: String(message).substring(0, 1000),
      stack,
    });
  }

  private interceptConsole(): void {
    const levels: Array<ConsoleLogEntry["level"]> = ["error", "warn", "log", "info", "debug"];
    levels.forEach((level) => {
      const orig = console[level] as (...args: unknown[]) => void;
      if (typeof orig !== "function") return;
      this.originalConsole[level] = orig;
      console[level] = (...args: unknown[]) => {
        orig.apply(console, args);
        const message = args.map((a) => {
          try { return typeof a === "object" ? JSON.stringify(a).substring(0, 500) : String(a); } catch { return String(a); }
        }).join(" ");
        this.addLog(level, message);
      };
    });

    const errorHandler = (event: ErrorEvent) => {
      this.addLog("error", event.message || "Uncaught exception", event.error?.stack);
    };
    window.addEventListener("error", errorHandler);
    (this as unknown as Record<string, unknown>)._errorHandler = errorHandler;

    const rejectionHandler = (event: PromiseRejectionEvent) => {
      this.addLog("error", `Unhandled rejection: ${String(event.reason)}`);
    };
    window.addEventListener("unhandledrejection", rejectionHandler);
    (this as unknown as Record<string, unknown>)._rejectionHandler = rejectionHandler;
  }

  private restoreConsole(): void {
    (Object.keys(this.originalConsole) as Array<ConsoleLogEntry["level"]>).forEach((level) => {
      console[level] = this.originalConsole[level]!;
    });
    this.originalConsole = {};
    const errorHandler = (this as unknown as Record<string, unknown>)._errorHandler as EventListener;
    if (errorHandler) window.removeEventListener("error", errorHandler);
    const rejectionHandler = (this as unknown as Record<string, unknown>)._rejectionHandler as EventListener;
    if (rejectionHandler) window.removeEventListener("unhandledrejection", rejectionHandler);
  }
}
