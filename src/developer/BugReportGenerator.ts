import type { BugReport, DeveloperSessionData } from "./types";
import type { SessionSummary } from "./types";
import type { ConsoleLogEntry } from "./types";
import type { NetworkRequestEntry } from "./types";
import type { RecordingEvent } from "./types";
import type { ScreenshotData } from "./types";
import type { BrowserMetadata } from "./types";
import { EVENT_TYPE_LABELS } from "./types";

export class BugReportGenerator {
  generateReport(data: DeveloperSessionData, videoUrl: string, videoBlob: Blob | null): BugReport {
    return {
      sessionData: data,
      videoUrl,
      videoBlob,
      generatedAt: Date.now(),
    };
  }

  exportToJSON(report: BugReport): string {
    const { videoBlob, ...serializable } = report;
    return JSON.stringify({
      ...serializable,
      videoBlobSize: videoBlob?.size || 0,
      videoBlobType: videoBlob?.type || "unknown",
    }, null, 2);
  }

  exportToHTML(report: BugReport): string {
    const { sessionData, videoUrl } = report;
    const meta = sessionData.browserMetadata;

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Bug Report - ${sessionData.sessionSummary?.title || "Recording Session"}</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 900px; margin: 0 auto; padding: 24px; background: #0a0a0a; color: #e5e5e5; }
  h1 { font-size: 1.5rem; margin-bottom: 0.25rem; }
  h2 { font-size: 1.1rem; margin-top: 1.5rem; border-bottom: 1px solid #222; padding-bottom: 0.25rem; }
  .meta { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 8px; margin: 16px 0; }
  .meta-item { background: #111; border: 1px solid #222; border-radius: 8px; padding: 8px 12px; }
  .meta-item .label { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.1em; color: #666; }
  .meta-item .value { font-size: 0.9rem; margin-top: 4px; }
  .event { display: flex; gap: 12px; align-items: baseline; padding: 4px 0; border-bottom: 1px solid #111; font-size: 0.85rem; }
  .event .icon { width: 20px; text-align: center; flex-shrink: 0; }
  .event .time { color: #666; width: 50px; flex-shrink: 0; font-variant-numeric: tabular-nums; }
  .event .label { color: #888; width: 80px; flex-shrink: 0; font-size: 0.75rem; }
  .log-entry { padding: 4px 0; border-bottom: 1px solid #111; font-size: 0.8rem; font-family: monospace; }
  .log-entry.error { color: #f87171; }
  .log-entry.warn { color: #facc15; }
  .screenshots { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 8px; margin: 16px 0; }
  .screenshot img { width: 100%; border-radius: 6px; border: 1px solid #222; }
  video { width: 100%; max-height: 400px; border-radius: 8px; border: 1px solid #222; margin: 16px 0; }
  .summary { background: #111; border: 1px solid #222; border-radius: 8px; padding: 16px; margin: 16px 0; }
  .summary p { margin: 0.25rem 0; font-size: 0.9rem; }
  .notes { background: #111; border: 1px solid #222; border-radius: 8px; padding: 12px; margin: 16px 0; min-height: 60px; color: #666; }
</style>
</head>
<body>
<h1>${sessionData.sessionSummary?.title || "Recording Session Report"}</h1>
${this.renderSummary(sessionData.sessionSummary)}
${this.renderMetadata(meta)}
${this.renderNotes(sessionData.userNotes)}
${videoUrl ? `<video src="${videoUrl}" controls></video>` : ""}
${this.renderEvents(sessionData.events)}
${this.renderLogs(sessionData.consoleLogs)}
${this.renderNetwork(sessionData.networkRequests)}
${this.renderScreenshots(sessionData.screenshots)}
</body>
</html>`;
  }

  private renderSummary(summary: SessionSummary | null): string {
    if (!summary) return "";
    return `<div class="summary"><p><strong>${summary.description}</strong></p><p>${summary.outcome}</p></div>`;
  }

  private renderMetadata(meta: BrowserMetadata | null): string {
    if (!meta) return "";
    return `<div class="meta">
      <div class="meta-item"><div class="label">Browser</div><div class="value">${meta.browserName} ${meta.browserVersion}</div></div>
      <div class="meta-item"><div class="label">OS</div><div class="value">${meta.operatingSystem}</div></div>
      <div class="meta-item"><div class="label">Resolution</div><div class="value">${meta.screenResolution}</div></div>
      <div class="meta-item"><div class="label">Language</div><div class="value">${meta.language}</div></div>
      <div class="meta-item"><div class="label">Timezone</div><div class="value">${meta.timezone}</div></div>
    </div>`;
  }

  private renderNotes(notes: string): string {
    if (!notes) return "";
    return `<h2>User Notes</h2><div class="notes">${notes || "No notes provided."}</div>`;
  }

  private renderEvents(events: RecordingEvent[]): string {
    if (!events.length) return "";
    const iconMap: Record<string, string> = {
      click: "●", doubleclick: "◉", rightclick: "◈", keypress: "⌨",
      navigation: "🌐", urlchange: "🔗", modalopen: "📋", modalclose: "📋",
      formsubmit: "📤", tabswitch: "📑", error: "⚠", scroll: "↕", resize: "⇲",
      input: "✎", custom: "◆",
    };
    return `<h2>Events (${events.length})</h2>
${events.map((e) => {
  const icon = iconMap[e.type] || "●";
  const label = EVENT_TYPE_LABELS[e.type];
  const ts = this.fmt(e.timestamp);
  return `<div class="event"><span class="icon">${icon}</span><span class="time">${ts}</span><span class="label">${label}</span><span>${e.title}</span></div>`;
}).join("\n")}`;
  }

  private renderLogs(logs: ConsoleLogEntry[]): string {
    if (!logs.length) return "";
    return `<h2>Console Logs (${logs.length})</h2>
${logs.map((l) => {
  const ts = this.fmt(l.timestamp);
  return `<div class="log-entry ${l.level}">[${ts}] [${l.level.toUpperCase()}] ${l.message}</div>`;
}).join("\n")}`;
  }

  private renderNetwork(requests: NetworkRequestEntry[]): string {
    if (!requests.length) return "";
    return `<h2>Network Requests (${requests.length})</h2>
${requests.map((r) => {
  const ts = this.fmt(r.timestamp);
  const color = r.status >= 400 ? "color:#f87171;" : r.error ? "color:#f87171;" : "";
  return `<div class="event"><span class="time">${ts}</span><span style="${color}">${r.method}</span><span>${r.url}</span><span style="${color}">${r.status || "ERR"}</span><span>${r.duration}ms</span></div>`;
}).join("\n")}`;
  }

  private renderScreenshots(screenshots: ScreenshotData[]): string {
    if (!screenshots.length) return "";
    return `<h2>Screenshots (${screenshots.length})</h2><div class="screenshots">
${screenshots.map((s) => `<div class="screenshot"><img src="${s.thumbnailDataUrl || s.dataUrl}" alt="Screenshot at ${this.fmt(s.timestamp)}" /></div>`).join("\n")}
</div>`;
  }

  private fmt(ms: number): string {
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec.toString().padStart(2, "0")}`;
  }
}
