import type { RecordingEvent, RecordingEventType } from "./types";

let eventCounter = 0;

export type EventHandler = (event: RecordingEvent) => void;

export class EventTracker {
  private events: RecordingEvent[] = [];
  private listeners: EventHandler[] = [];
  private startTime = 0;
  private boundHandlers: Array<{ target: EventTarget; type: string; handler: EventListener }> = [];
  private lastThrottle: Record<string, number> = {};

  start(): void {
    this.startTime = Date.now();
    this.events = [];
    this.attachDOMListeners();
    this.recordEvent("recording-start", "Recording started");
  }

  stop(): RecordingEvent[] {
    this.recordEvent("recording-stop", "Recording stopped");
    this.detachAllListeners();
    return [...this.events];
  }

  reset(): void {
    this.events = [];
    this.startTime = 0;
    this.detachAllListeners();
  }

  addEventListener(fn: EventHandler): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  addCustomEvent(type: RecordingEventType, title: string, metadata?: Record<string, unknown>): void {
    this.recordEvent(type, title, metadata);
  }

  markIssue(note?: string): void {
    this.recordEvent("issue-marker", note ? `Issue: ${note}` : "Issue marked", { note });
  }

  markScreenshot(screenshotId: string): void {
    this.recordEvent("screenshot", "Screenshot captured", { screenshotId });
  }

  getEvents(): RecordingEvent[] {
    return [...this.events];
  }

  private recordEvent(type: RecordingEventType, title: string, metadata?: Record<string, unknown>): void {
    const timestamp = Date.now() - this.startTime;
    const event: RecordingEvent = {
      id: `event_${String(++eventCounter).padStart(3, "0")}`,
      type,
      timestamp,
      title,
      metadata,
    };
    this.events.push(event);
    this.listeners.forEach((fn) => fn(event));
  }

  private attachDOMListeners(): void {
    this.bind(document, "click", (e: Event) => {
      const me = e as MouseEvent;
      const target = (me.target as HTMLElement)?.tagName?.toLowerCase() || "element";
      const id = (me.target as HTMLElement)?.id || "";
      const classes = (me.target as HTMLElement)?.className || "";
      let title = `Clicked ${target}`;
      if (id) title = `Clicked #${id}`;
      else if (typeof classes === "string" && classes.trim()) {
        const firstClass = classes.trim().split(/\s+/)[0];
        title = `Clicked .${firstClass}`;
      }
      this.recordEvent("click", title, {
        x: me.clientX,
        y: me.clientY,
        tag: target,
        id: id || undefined,
        classes: typeof classes === "string" ? classes : undefined,
      });
    });

    this.bind(document, "dblclick", (e: Event) => {
      const me = e as MouseEvent;
      const target = (me.target as HTMLElement)?.tagName?.toLowerCase() || "element";
      this.recordEvent("double-click", `Double-clicked ${target}`, {
        x: me.clientX,
        y: me.clientY,
        tag: target,
      });
    });

    this.bind(document, "contextmenu", (e: Event) => {
      const me = e as MouseEvent;
      const target = (me.target as HTMLElement)?.tagName?.toLowerCase() || "element";
      this.recordEvent("right-click", `Right-clicked ${target}`, {
        x: me.clientX,
        y: me.clientY,
        tag: target,
      });
    });

    this.bind(document, "keydown", (e: Event) => {
      const ke = e as KeyboardEvent;
      if (ke.target instanceof HTMLInputElement || ke.target instanceof HTMLTextAreaElement) return;
      if (["Enter", "Escape", "Tab", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(ke.key)) {
        this.throttledRecord("keyboard", `Key: ${ke.key}`, { key: ke.key, code: ke.code });
      }
    });

    this.bind(window, "resize", () => {
      this.throttledRecord("custom", "Window resized", {
        width: window.innerWidth,
        height: window.innerHeight,
      });
    });

    window.addEventListener("popstate", () => {
      this.recordEvent("navigation", `Navigated to: ${location.href}`, { url: location.href });
    });
  }

  private throttledRecord(type: RecordingEventType, title: string, metadata?: Record<string, unknown>): void {
    const now = Date.now();
    if (this.lastThrottle[type] && now - this.lastThrottle[type] < 500) return;
    this.lastThrottle[type] = now;
    this.recordEvent(type, title, metadata);
  }

  private bind(target: EventTarget, event: string, handler: EventListener, capture?: boolean): void {
    target.addEventListener(event, handler, capture);
    this.boundHandlers.push({ target, type: event, handler });
  }

  private detachAllListeners(): void {
    this.boundHandlers.forEach(({ target, type, handler }) => {
      target.removeEventListener(type, handler);
    });
    this.boundHandlers = [];
  }
}
