import type { BugReport, DeveloperSessionData, IssueSummary } from "./types";
import { SEVERITY_LABELS, SEVERITY_COLORS, ISSUE_STATUS_LABELS, CONFIDENCE_LABELS, EVENT_TYPE_LABELS, EVENT_TYPE_ICONS, EVENT_TYPE_COLORS } from "./types";
import type { RecordingEvent, ConsoleLogEntry, NetworkRequestEntry, ScreenshotData, BrowserMetadata } from "./types";
import { IssueSummaryGenerator } from "./IssueSummaryGenerator";

export class IssueReportGenerator {
  private summaryGen = new IssueSummaryGenerator();

  generateReport(data: DeveloperSessionData, videoUrl: string, videoBlob: Blob | null): BugReport {
    return { sessionData: data, videoUrl, videoBlob, generatedAt: Date.now() };
  }

  exportToJSON(report: BugReport): string {
    const { videoBlob, sessionData } = report;
    const issueSummary = this.summaryGen.generate(sessionData);
    return JSON.stringify({
      issueSummary,
      sessionData: {
        ...sessionData,
        screenshots: sessionData.screenshots.map((s) => ({ ...s, dataUrl: "[base64]", thumbnailDataUrl: s.thumbnailDataUrl ? "[base64]" : undefined })),
      },
      videoUrl: report.videoUrl,
      videoBlobSize: videoBlob?.size || 0,
      videoBlobType: videoBlob?.type || "unknown",
      generatedAt: report.generatedAt,
    }, null, 2);
  }

  exportToMarkdown(report: BugReport): string {
    const { sessionData, videoUrl } = report;
    const summary = this.summaryGen.generate(sessionData);
    const meta = sessionData.browserMetadata;

    const lines: string[] = [];
    lines.push(`# Issue Report`);
    lines.push(`**Generated:** ${this.fmtDate(report.generatedAt)}  `);
    lines.push(`**Duration:** ${this.fmtDuration(sessionData)} | **Events:** ${sessionData.events.length} | **Errors:** ${sessionData.events.filter((e) => e.type === "error").length + sessionData.consoleLogs.filter((l) => l.level === "error").length}`);
    lines.push(``);
    lines.push(`## Issue Summary`);
    lines.push(`| | |`);
    lines.push(`|---|---|`);
    lines.push(`| Severity | **${SEVERITY_LABELS[summary.severity]}** |`);
    lines.push(`| Confidence | ${CONFIDENCE_LABELS[summary.confidence]} |`);
    lines.push(`| Status | ${ISSUE_STATUS_LABELS[summary.status]} |`);
    lines.push(``);
    for (const step of summary.narrative) lines.push(`- ${step}`);
    lines.push(``);
    lines.push(`### Expected vs Actual`);
    lines.push(`- **Expected:** ${summary.expectedResult}`);
    lines.push(`- **Actual:** ${summary.actualResult}`);

    if (meta) {
      lines.push(``);
      lines.push(`## Environment`);
      lines.push(`| | |`);
      lines.push(`|---|---|`);
      lines.push(`| Browser | ${meta.browserName} ${meta.browserVersion} |`);
      lines.push(`| OS | ${meta.operatingSystem} |`);
      lines.push(`| Resolution | ${meta.screenResolution} |`);
      lines.push(`| Language | ${meta.language} |`);
      lines.push(`| Timezone | ${meta.timezone} |`);
    }

    if (sessionData.events.length > 0) {
      lines.push(``);
      lines.push(`## Reproduction Timeline`);
      for (const event of sessionData.events) {
        const ts = this.fmt(event.timestamp);
        const label = EVENT_TYPE_LABELS[event.type];
        lines.push(`| \`${ts}\` | ${label} | ${event.title} |`);
      }
    }

    if (sessionData.userNotes) {
      lines.push(``);
      lines.push(`## Notes`);
      lines.push(sessionData.userNotes);
    }

    return lines.join("\n");
  }

  exportToHTML(report: BugReport): string {
    const { sessionData, videoUrl } = report;
    const summary = this.summaryGen.generate(sessionData);
    const meta = sessionData.browserMetadata;
    const errorCount = sessionData.events.filter((e) => e.type === "error").length +
      sessionData.consoleLogs.filter((l) => l.level === "error").length +

      sessionData.networkRequests.filter((r) => r.status >= 400 || r.error).length;
    const reportId = `SCR-${Date.now().toString(36).toUpperCase()}`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${summary.severity === "critical" || summary.severity === "high" ? "Issue" : "Session"} Report — ${reportId}</title>
<style>${this.css()}</style>
</head>
<body>
<nav class="nav">
  <a href="#summary">Summary</a>
  <a href="#environment">Environment</a>
  <a href="#preview">Recording</a>
  <a href="#timeline">Timeline</a>
  ${sessionData.screenshots.length > 0 ? `<a href="#screenshots">Screenshots</a>` : ""}
  ${sessionData.consoleLogs.length > 0 || sessionData.networkRequests.length > 0 ? `<a href="#diagnostics">Diagnostics</a>` : ""}
</nav>

<main>
${this.renderHeader(reportId, sessionData, summary)}

<section id="summary" class="card hero">
  <div class="flex-between">
    <h2>Issue Summary</h2>
    <div class="badges">
      <span class="badge" style="background:${SEVERITY_COLORS[summary.severity]}22;color:${SEVERITY_COLORS[summary.severity]};border-color:${SEVERITY_COLORS[summary.severity]}44">${SEVERITY_LABELS[summary.severity]}</span>
      <span class="badge">${CONFIDENCE_LABELS[summary.confidence]}</span>
      <span class="badge">${ISSUE_STATUS_LABELS[summary.status]}</span>
    </div>
  </div>
  <div class="narrative">
    ${summary.narrative.map((step) => `<div class="narrative-step">${step}</div>`).join("")}
  </div>
</section>

<section class="card">
  <h2>Expected vs Actual</h2>
  <div class="expected-actual">
    <div class="ea-block expected">
      <div class="ea-label">Expected Result</div>
      <div class="ea-text">${summary.expectedResult}</div>
    </div>
    <div class="ea-divider"></div>
    <div class="ea-block actual">
      <div class="ea-label">Actual Result</div>
      <div class="ea-text">${summary.actualResult}</div>
    </div>
  </div>
</section>

${this.renderEnvironment(sessionData, meta)}
${this.renderPreview(sessionData, videoUrl, errorCount)}
${this.renderTimeline(sessionData.events)}
${this.renderScreenshots(sessionData.screenshots)}
${sessionData.userNotes ? this.renderNotes(sessionData.userNotes) : ""}
${this.renderDiagnostics(sessionData)}
${this.renderFooter(reportId, report.generatedAt, sessionData)}
</main>

<script>${this.js()}</script>
</body>
</html>`;
  }

  // ── Section Renderers ────────────────────────────────────────────────────

  private renderHeader(reportId: string, data: DeveloperSessionData, summary: IssueSummary): string {
    const recordingDate = this.fmtDate(data.recordingStartedAt);
    const duration = this.fmtDuration(data);
    const errorCount = data.events.filter((e) => e.type === "error").length +
      data.consoleLogs.filter((l) => l.level === "error").length +
      data.networkRequests.filter((r) => r.status >= 400 || r.error).length;

    return `<header class="report-header">
  <div class="header-top">
    <div class="header-icon">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
    </div>
    <div>
      <h1>Issue Report</h1>
      <div class="header-meta">
        <span>${reportId}</span>
        <span>${recordingDate}</span>
        <span>${duration}</span>
        ${errorCount > 0 ? `<span class="error-pill">${errorCount} error${errorCount > 1 ? "s" : ""}</span>` : ""}
      </div>
    </div>
  </div>
  <div class="header-sub">Generated by Screenrec Developer Recording Mode</div>
</header>`;
  }

  private renderEnvironment(data: DeveloperSessionData, meta: BrowserMetadata | null): string {
    if (!meta) return "";

    const duration = this.fmtDuration(data);
    const recordingDate = this.fmtDate(data.recordingStartedAt);

    return `<section id="environment" class="card">
  <h2>Environment</h2>
  <div class="env-grid">
    <div class="env-item"><span class="env-key">Browser</span><span class="env-val">${meta.browserName} ${meta.browserVersion}</span></div>
    <div class="env-item"><span class="env-key">Operating System</span><span class="env-val">${meta.operatingSystem}</span></div>
    <div class="env-item"><span class="env-key">Resolution</span><span class="env-val">${meta.screenResolution}</span></div>
    <div class="env-item"><span class="env-key">Language</span><span class="env-val">${meta.language}</span></div>
    <div class="env-item"><span class="env-key">Timezone</span><span class="env-val">${meta.timezone}</span></div>
    <div class="env-item"><span class="env-key">Recording Duration</span><span class="env-val">${duration}</span></div>
  </div>
</section>`;
  }

  private renderPreview(data: DeveloperSessionData, videoUrl: string, errorCount: number): string {
    const duration = this.fmtDuration(data);
    const eventCount = data.events.length;
    const screenshotCount = data.screenshots.length;

    return `<section id="preview" class="card">
  <h2>Recording Preview</h2>
  <div class="preview-card">
    <div class="preview-meta">
      <div class="pm-item"><span class="pm-value">${duration}</span><span class="pm-label">Duration</span></div>
      <div class="pm-item"><span class="pm-value">${eventCount}</span><span class="pm-label">Events</span></div>
      <div class="pm-item${errorCount > 0 ? " error-pm" : ""}"><span class="pm-value">${errorCount}</span><span class="pm-label">Errors</span></div>
      <div class="pm-item"><span class="pm-value">${screenshotCount}</span><span class="pm-label">Screenshots</span></div>
    </div>
    ${videoUrl ? `<div class="video-container"><video src="${videoUrl}" controls preload="metadata"></video></div>` : `<div class="no-video">No recording available</div>`}
  </div>
</section>`;
  }

  private renderTimeline(events: RecordingEvent[]): string {
    if (events.length === 0) {
      return `<section id="timeline" class="card"><h2>Reproduction Timeline</h2><div class="empty-state">No events captured during this recording.</div></section>`;
    }

    const items = events.map((event) => {
      const ts = this.fmt(event.timestamp);
      const timeSec = (event.timestamp / 1000).toFixed(1);
      const isIssue = event.type === "issue-marker";
      const isError = event.type === "error";
      const label = EVENT_TYPE_LABELS[event.type];
      const icon = EVENT_TYPE_ICONS[event.type] || "●";
      const color = EVENT_TYPE_COLORS[event.type] || "#a1a1aa";

      return `<div class="tl-item${isIssue ? " tl-issue" : ""}${isError ? " tl-error" : ""}" data-time="${event.timestamp}" onclick="document.querySelector('video')?.currentTime && (document.querySelector('video').currentTime=${timeSec})">
  <div class="tl-dot${isError ? " tl-dot-error" : isIssue ? " tl-dot-issue" : ""}" style="color:${color}">${icon}</div>
  <div class="tl-content">
    <div class="tl-time">${ts}</div>
    <div class="tl-event">
      <span class="tl-type">${label}</span>
      <span class="tl-title${isIssue ? " tl-title-issue" : ""}">${event.title}</span>
    </div>
  </div>
</div>`;
    }).join("");

    return `<section id="timeline" class="card">
  <h2>Reproduction Timeline</h2>
  <div class="timeline">${items}</div>
</section>`;
  }

  private renderScreenshots(screenshots: ScreenshotData[]): string {
    if (screenshots.length === 0) return "";

    const items = screenshots.map((s) => {
      const ts = this.fmt(s.timestamp);
      const timeSec = (s.timestamp / 1000).toFixed(1);
      const label = s.triggerEvent ? `Triggered by ${s.triggerEvent}` : `Captured at ${ts}`;

      return `<div class="ss-card" onclick="document.querySelector('video')?.currentTime && (document.querySelector('video').currentTime=${timeSec})">
  <div class="ss-img-wrap">
    ${s.thumbnailDataUrl || s.dataUrl ? `<img src="${s.thumbnailDataUrl || s.dataUrl}" alt="Screenshot ${ts}" loading="lazy">` : `<div class="ss-placeholder"></div>`}
  </div>
  <div class="ss-info">
    <span class="ss-time">${ts}</span>
    <span class="ss-label">${label}</span>
  </div>
</div>`;
    }).join("");

    return `<section id="screenshots" class="card">
  <h2>Key Moments</h2>
  <div class="screenshot-grid">${items}</div>
</section>`;
  }

  private renderNotes(notes: string): string {
    return `<section class="card">
  <h2>Additional Notes</h2>
  <div class="notes-content">${notes}</div>
</section>`;
  }

  private renderDiagnostics(data: DeveloperSessionData): string {
    const hasLogs = data.consoleLogs.length > 0;
    const hasNetwork = data.networkRequests.length > 0;
    const hasMeta = !!data.browserMetadata;

    if (!hasLogs && !hasNetwork && !hasMeta) return "";

    const sections: string[] = [];

    if (hasLogs) sections.push(this.renderConsoleLogs(data.consoleLogs));
    if (hasNetwork) sections.push(this.renderNetworkRequests(data.networkRequests));
    if (hasMeta) sections.push(this.renderBrowserMeta(data.browserMetadata!));

    return `<section id="diagnostics" class="card">
  <h2>Technical Diagnostics</h2>
  ${sections.join("")}
</section>`;
  }

  private renderConsoleLogs(logs: ConsoleLogEntry[]): string {
    const levelColors: Record<string, string> = {
      error: "#ef4444",
      warn: "#f59e0b",
      info: "#3b82f6",
      log: "#9ca3af",
      debug: "#6b7280",
    };

    const items = logs.slice(0, 50).map((l) => {
      const ts = this.fmt(l.timestamp);
      return `<tr class="log-row ${l.level}">
  <td class="log-time">${ts}</td>
  <td class="log-level" style="color:${levelColors[l.level] || "#9ca3af"}">${l.level.toUpperCase()}</td>
  <td class="log-message">${this.escapeHtml(l.message)}</td>
</tr>`;
    }).join("");

    return `<details class="diag-section" open>
  <summary>Console Logs <span class="diag-count">${logs.length}</span></summary>
  <div class="table-wrap">
    <table class="log-table">
      <thead><tr><th>Time</th><th>Level</th><th>Message</th></tr></thead>
      <tbody>${items}</tbody>
    </table>
  </div>
  ${logs.length > 50 ? `<div class="truncated">Showing 50 of ${logs.length} log entries.</div>` : ""}
</details>`;
  }

  private renderNetworkRequests(requests: NetworkRequestEntry[]): string {
    const items = requests.map((r) => {
      const ts = this.fmt(r.timestamp);
      const statusColor = r.status >= 400 ? "#ef4444" : r.status >= 300 ? "#f59e0b" : r.error ? "#ef4444" : "#22c55e";
      return `<tr class="req-row">
  <td class="req-time">${ts}</td>
  <td class="req-method">${r.method}</td>
  <td class="req-url">${this.escapeHtml(r.url)}</td>
  <td class="req-status" style="color:${statusColor}">${r.status || "ERR"}</td>
  <td class="req-duration">${r.duration}ms</td>
</tr>`;
    }).join("");

    return `<details class="diag-section">
  <summary>Network Requests <span class="diag-count">${requests.length}</span></summary>
  <div class="table-wrap">
    <table class="req-table">
      <thead><tr><th>Time</th><th>Method</th><th>URL</th><th>Status</th><th>Duration</th></tr></thead>
      <tbody>${items}</tbody>
    </table>
  </div>
</details>`;
  }

  private renderBrowserMeta(meta: BrowserMetadata): string {
    return `<details class="diag-section">
  <summary>Browser Metadata</summary>
  <div class="meta-grid">
    <div class="meta-row"><span>Browser</span><span>${meta.browserName} ${meta.browserVersion}</span></div>
    <div class="meta-row"><span>OS</span><span>${meta.operatingSystem}</span></div>
    <div class="meta-row"><span>Resolution</span><span>${meta.screenResolution}</span></div>
    <div class="meta-row"><span>Language</span><span>${meta.language}</span></div>
    <div class="meta-row"><span>Timezone</span><span>${meta.timezone}</span></div>
    <div class="meta-row"><span>User Agent</span><span>${this.escapeHtml(meta.userAgent)}</span></div>
  </div>
</details>`;
  }

  private renderFooter(reportId: string, generatedAt: number, data: DeveloperSessionData): string {
    const duration = this.fmtDuration(data);
    return `<footer class="report-footer">
  <div class="footer-grid">
    <span>Report ID: ${reportId}</span>
    <span>Generated: ${this.fmtDate(generatedAt)}</span>
    <span>Recording Duration: ${duration}</span>
  </div>
  <div class="footer-brand">Generated by Screenrec Developer Recording Mode</div>
</footer>`;
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private fmt(ms: number): string {
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec.toString().padStart(2, "0")}`;
  }

  private fmtDate(timestamp: number): string {
    if (!timestamp) return "—";
    try {
      return new Date(timestamp).toLocaleString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    } catch {
      return "—";
    }
  }

  private fmtDuration(data: DeveloperSessionData): string {
    const ms = data.recordingEndedAt - data.recordingStartedAt;
    if (ms <= 0) return "—";
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec.toString().padStart(2, "0")}`;
  }

  private escapeHtml(text: string): string {
    const map: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#x27;" };
    return text.replace(/[&<>"']/g, (ch) => map[ch] || ch);
  }

  // ── CSS ──────────────────────────────────────────────────────────────────

  private css(): string {
    return `
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;background:#0b0b10;color:#e1e1e6;line-height:1.6;-webkit-font-smoothing:antialiased}
main{max-width:860px;margin:0 auto;padding:32px 24px 64px}

/* Nav */
.nav{position:fixed;top:0;left:0;right:0;z-index:100;display:flex;gap:8px;padding:12px 24px;background:rgba(11,11,16,0.85);backdrop-filter:blur(16px);border-bottom:1px solid #1e1e2e;overflow-x:auto}
.nav a{color:#a1a1aa;text-decoration:none;font-size:13px;font-weight:500;padding:6px 12px;border-radius:8px;transition:all .15s;white-space:nowrap}
.nav a:hover{color:#e1e1e6;background:#ffffff08}

/* Header */
.report-header{padding:48px 0 24px}
.header-top{display:flex;align-items:center;gap:16px}
.header-icon{width:44px;height:44px;border-radius:12px;background:#ffffff06;border:1px solid #ffffff0a;display:flex;align-items:center;justify-content:center;color:#a78bfa}
.report-header h1{font-size:1.75rem;font-weight:700;letter-spacing:-0.02em}
.header-meta{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}
.header-meta span{font-size:12px;color:#71717a;background:#ffffff04;padding:2px 8px;border-radius:6px}
.header-sub{font-size:12px;color:#52525b;margin-top:8px}
.error-pill{background:#ef444412!important;color:#ef4444!important;font-weight:600!important}

/* Cards */
.card{background:#111118;border:1px solid #1e1e2e;border-radius:16px;padding:24px;margin-bottom:16px}
.card h2{font-size:15px;font-weight:600;margin-bottom:16px;color:#e4e4e7}

/* Hero section */
.hero{border-color:#4c1d95;background:linear-gradient(135deg,#111118 0%,#181124 100%)}
.flex-between{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap}
.badges{display:flex;gap:6px;flex-wrap:wrap}
.badge{font-size:11px;font-weight:600;padding:3px 10px;border-radius:8px;border:1px solid #ffffff0d;background:#ffffff06;color:#a1a1aa;white-space:nowrap}

.narrative{margin-top:16px;display:flex;flex-direction:column;gap:6px}
.narrative-step{font-size:14px;color:#d4d4d8;padding:8px 0;padding-left:28px;position:relative}
.narrative-step::before{content:"";position:absolute;left:4px;top:13px;width:8px;height:8px;border-radius:50%;background:#a78bfa;opacity:0.6}

/* Expected vs Actual */
.expected-actual{display:grid;grid-template-columns:1fr auto 1fr;gap:16px;align-items:start}
.ea-block{padding:16px;border-radius:12px}
.ea-block.expected{background:#22c55e08;border:1px solid #22c55e22}
.ea-block.actual{background:#ef444408;border:1px solid #ef444422}
.ea-label{font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px}
.ea-block.expected .ea-label{color:#22c55e}
.ea-block.actual .ea-label{color:#ef4444}
.ea-text{font-size:13px;color:#d4d4d8}
.ea-divider{width:2px;background:#ffffff08;align-self:stretch;min-height:60px}

/* Environment */
.env-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px}
.env-item{background:#ffffff03;border:1px solid #ffffff06;border-radius:10px;padding:12px 16px;display:flex;flex-direction:column;gap:4px}
.env-key{font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:#52525b}
.env-val{font-size:13px;color:#d4d4d8;font-weight:500}

/* Preview */
.preview-card{border-radius:12px;overflow:hidden;border:1px solid #ffffff08;background:#000}
.preview-meta{display:grid;grid-template-columns:repeat(4,1fr);gap:1px;background:#1e1e2e;border-bottom:1px solid #1e1e2e}
.pm-item{background:#0d0d14;padding:14px 12px;text-align:center}
.pm-value{display:block;font-size:18px;font-weight:700;color:#e4e4e7;font-variant-numeric:tabular-nums}
.pm-label{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:#52525b;margin-top:2px}
.error-pm .pm-value{color:#ef4444}
.video-container{position:relative}
.video-container video{width:100%;display:block;max-height:480px;object-fit:contain;background:#000}
.no-video{padding:60px;text-align:center;color:#52525b;font-size:14px}

/* Timeline */
.timeline{position:relative;padding-left:32px}
.timeline::before{content:"";position:absolute;left:11px;top:8px;bottom:8px;width:2px;background:#1e1e2e}
.tl-item{position:relative;padding:6px 0 16px;cursor:pointer;transition:background .1s}
.tl-item:last-child{padding-bottom:0}
.tl-item:hover{background:#ffffff02;margin-left:-28px;padding-left:28px;border-radius:8px}
.tl-dot{position:absolute;left:-27px;top:10px;width:24px;height:24px;border-radius:50%;background:#111118;border:2px solid #27272a;display:flex;align-items:center;justify-content:center;font-size:12px;z-index:1}
.tl-dot-error{border-color:#ef4444;color:#ef4444}
.tl-dot-issue{border-color:#f97316;color:#f97316}
.tl-content{display:flex;align-items:baseline;gap:12px}
.tl-time{font-size:12px;color:#52525b;font-variant-numeric:tabular-nums;width:48px;flex-shrink:0}
.tl-event{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.tl-type{font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:#71717a;background:#ffffff06;padding:1px 6px;border-radius:4px}
.tl-title{font-size:13px;color:#d4d4d8}
.tl-error .tl-title{color:#fca5a5}
.tl-issue .tl-title,.tl-title-issue{color:#fdba74}

/* Screenshots */
.screenshot-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px}
.ss-card{border-radius:10px;overflow:hidden;border:1px solid #1e1e2e;cursor:pointer;transition:border-color .15s;background:#000}
.ss-card:hover{border-color:#a78bfa66}
.ss-img-wrap{aspect-ratio:16/9;overflow:hidden;background:#0d0d14}
.ss-img-wrap img{width:100%;height:100%;object-fit:cover}
.ss-placeholder{width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:#27272a}
.ss-info{padding:8px 10px;background:#111118}
.ss-time{font-size:13px;font-weight:600;color:#d4d4d8;display:block}
.ss-label{font-size:10px;color:#52525b;margin-top:2px;display:block}

/* Notes */
.notes-content{padding:16px;background:#ffffff03;border:1px solid #ffffff06;border-radius:10px;font-size:13px;color:#a1a1aa;min-height:40px;white-space:pre-wrap}

/* Diagnostics */
.diag-section{margin-bottom:16px;border:1px solid #ffffff06;border-radius:10px;overflow:hidden}
.diag-section:last-child{margin-bottom:0}
.diag-section summary{padding:12px 16px;background:#ffffff02;font-size:13px;font-weight:500;cursor:pointer;display:flex;align-items:center;gap:8px;user-select:none}
.diag-section summary:hover{background:#ffffff04}
.diag-count{font-size:10px;color:#52525b;background:#ffffff06;padding:1px 6px;border-radius:4px}
.diag-section[open] summary{border-bottom:1px solid #ffffff06}

.table-wrap{overflow-x:auto}
.table-wrap table{width:100%;border-collapse:collapse;font-size:12px}
.table-wrap th{text-align:left;padding:8px 12px;font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:#52525b;background:#ffffff02;border-bottom:1px solid #ffffff06}
.table-wrap td{padding:6px 12px;border-bottom:1px solid #ffffff03;font-size:12px;color:#a1a1aa}
.log-row.error td,.req-row.error td{background:#ef444404}
.log-time,.req-time{color:#52525b;font-variant-numeric:tabular-nums;width:56px}
.log-level{font-weight:600;width:52px}
.log-message{word-break:break-word;max-width:0;width:100%}
.req-method{font-weight:600;font-size:11px;width:52px}
.req-url{word-break:break-word;max-width:0;width:100%}
.req-status{font-weight:600;width:52px;font-variant-numeric:tabular-nums}
.req-duration{width:60px;text-align:right;color:#52525b;font-variant-numeric:tabular-nums}
.truncated{padding:8px 16px;font-size:11px;color:#52525b}

/* Browser meta grid */
.meta-grid{padding:12px 16px}
.meta-row{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #ffffff03;font-size:12px}
.meta-row:last-child{border-bottom:none}
.meta-row span:first-child{color:#71717a}
.meta-row span:last-child{color:#a1a1aa;text-align:right;max-width:60%;word-break:break-word}

/* Footer */
.report-footer{margin-top:32px;padding-top:16px;border-top:1px solid #1e1e2e}
.footer-grid{display:flex;flex-wrap:wrap;gap:16px;margin-bottom:12px}
.footer-grid span{font-size:11px;color:#52525b}
.footer-brand{font-size:10px;color:#3f3f46}

/* Empty state */
.empty-state{padding:32px;text-align:center;color:#52525b;font-size:13px}

/* Mobile */
@media(max-width:640px){
  main{padding:16px}
  .card{padding:16px}
  .expected-actual{grid-template-columns:1fr}
  .ea-divider{display:none}
  .preview-meta{grid-template-columns:repeat(2,1fr)}
  .report-header h1{font-size:1.25rem}
}
`;
  }

  // ── JS ───────────────────────────────────────────────────────────────────

  private js(): string {
    return `document.querySelectorAll('.tl-item').forEach(el=>{
  el.addEventListener('click',()=>{
    const t=parseFloat(el.dataset.time||'0')/1000;
    const v=document.querySelector('video');
    if(v){v.currentTime=t;v.play().catch(()=>{})}
    el.scrollIntoView({behavior:'smooth',block:'center'})
  })
});
document.querySelectorAll('details').forEach(d=>{d.open=false});
document.querySelector('#diagnostics details')?.setAttribute('open','');
let observer=new IntersectionObserver(e=>{e.forEach(e=>{if(e.isIntersecting)document.querySelectorAll('.nav a').forEach(a=>{a.style.color='#a1a1aa';if(a.getAttribute('href')==='#'+e.target.id&&a.getAttribute('href'))a.style.color='#a78bfa'})})},{threshold:0.3});
document.querySelectorAll('section[id]').forEach(s=>observer.observe(s));`;
  }
}
