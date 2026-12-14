type ActivityDetails = Record<string, string | number | boolean | null | undefined>;

interface ActiveActivity {
  name: string;
  startedAt: number;
  foreground: boolean;
}

const active = new Map<number, ActiveActivity>();
let nextId = 0;
let exportRunning = false;
const exportPauseHandlers = new Set<() => void>();
const backgroundIdleHandlers = new Set<() => void>();

export function isExportRunning(): boolean {
  return exportRunning;
}

export function subscribeToExportPause(handler: () => void): () => void {
  exportPauseHandlers.add(handler);
  if (exportRunning) handler();
  return () => exportPauseHandlers.delete(handler);
}

export function setExportRunning(running: boolean): void {
  exportRunning = running;
  if (running) {
    for (const handler of [...exportPauseHandlers]) handler();
  }
}

export function waitForBackgroundActivitiesIdle(): Promise<void> {
  const hasBackgroundActivity = () => [...active.values()].some((entry) => !entry.foreground);
  if (!hasBackgroundActivity()) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (hasBackgroundActivity()) return;
      backgroundIdleHandlers.delete(check);
      resolve();
    };
    backgroundIdleHandlers.add(check);
  });
}

function timestamp(): string {
  return new Date().toISOString();
}

function snapshot(): string[] {
  return [...active.values()].map((entry) => entry.name);
}

export function startExportActivity(
  name: string,
  details: ActivityDetails = {},
  foreground = false
): () => void {
  const id = ++nextId;
  const startedAt = performance.now();
  const running = snapshot();
  active.set(id, { name, startedAt, foreground });
  console.info(`[ExportActivity] ${timestamp()} START ${name} ${JSON.stringify({
    ...details,
    alreadyActive: running,
  })}`);

  if (foreground) {
    const background = running.filter((entry) => entry !== name);
    if (background.length) {
      console.warn(`[ExportActivity] ${timestamp()} FOREGROUND OVERLAP ${name} ${JSON.stringify({ background })}`);
    }
  } else {
    const currentForeground = [...active.values()]
      .filter((entry) => entry.foreground && entry.name !== name)
      .map((entry) => entry.name);
    if (currentForeground.length) {
      console.warn(`[ExportActivity] ${timestamp()} OVERLAP ${name} ${JSON.stringify({ foreground: currentForeground })}`);
    }
  }

  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    const activity = active.get(id);
    if (!activity) return;
    active.delete(id);
    console.info(`[ExportActivity] ${timestamp()} STOP ${activity.name} ${JSON.stringify({
      durationMs: Math.round(performance.now() - activity.startedAt),
      remaining: snapshot(),
    })}`);
    for (const handler of [...backgroundIdleHandlers]) handler();
  };
}

export function logExportActivity(
  event: string,
  details: ActivityDetails = {}
): void {
  console.info(`[ExportActivity] ${timestamp()} ${event} ${JSON.stringify({
    ...details,
    active: snapshot(),
  })}`);
}
