import type { SessionSummary, DeveloperSessionData } from "./types";
import { EVENT_TYPE_LABELS } from "./types";

export class AISummaryGenerator {
  generate(data: DeveloperSessionData): SessionSummary {
    const clickEvents = data.events.filter((e) => e.type === "click" || e.type === "double-click");
    const errorEvents = data.events.filter((e) => e.type === "error");
    const issueMarkers = data.events.filter((e) => e.type === "issue-marker");
    const screenshotEvents = data.events.filter((e) => e.type === "screenshot");
    const keyboardEvents = data.events.filter((e) => e.type === "keyboard");

    const eventDescriptions = data.events.map((e) => {
      const label = EVENT_TYPE_LABELS[e.type];
      const ts = this.fmt(e.timestamp);
      return `[${ts}] ${label}: ${e.title}`;
    });

    const errorDescriptions = [
      ...errorEvents.map((e) => `Error: ${e.title}`),
      ...issueMarkers.map((e) => `Issue Marked: ${e.title}`),
    ];

    let outcome = "Recording completed successfully.";
    if (issueMarkers.length > 0) {
      outcome = `${issueMarkers.length} issue(s) were marked during recording. Review the issue markers in the timeline.`;
    }
    if (errorEvents.length > 0) {
      outcome = "Errors were encountered during recording. Review the event timeline for details.";
    }

    const title = this.generateTitle(data);

    const description = [
      `Recording captured ${clickEvents.length} click(s) and ${keyboardEvents.length} keyboard action(s).`,
      issueMarkers.length > 0 ? `${issueMarkers.length} issue marker(s) placed.` : "No issues were marked.",
      screenshotEvents.length > 0 ? `${screenshotEvents.length} screenshot(s) captured.` : null,
      data.screenshots.length > 0 ? `${data.screenshots.length} key moment screenshot(s) available.` : null,
    ].filter(Boolean).join(" ");

    return {
      title,
      description,
      events: eventDescriptions,
      errors: errorDescriptions,
      outcome,
      generatedAt: Date.now(),
    };
  }

  private fmt(ms: number): string {
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec.toString().padStart(2, "0")}`;
  }

  private generateTitle(data: DeveloperSessionData): string {
    const errorCount = data.events.filter((e) => e.type === "error").length;
    const issueCount = data.events.filter((e) => e.type === "issue-marker").length;

    if (errorCount > 0 || issueCount > 0) {
      return `Issue Report: ${errorCount + issueCount} issue(s) detected`;
    }

    const steps = data.events.filter((e) =>
      ["click", "double-click", "keyboard", "screenshot"].includes(e.type)
    ).length;

    return steps > 0
      ? `Session Recording: ${steps} interaction step(s)`
      : "Session Recording";
  }
}
