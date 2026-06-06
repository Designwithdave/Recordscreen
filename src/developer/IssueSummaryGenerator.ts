import type { IssueSummary, DeveloperSessionData, RecordingEvent } from "./types";

export class IssueSummaryGenerator {
  generate(data: DeveloperSessionData): IssueSummary {
    const severity = this.determineSeverity(data);
    const confidence = this.determineConfidence(data);
    const status = this.determineStatus(data);
    const narrative = this.generateNarrative(data);
    const { expectedResult, actualResult } = this.generateExpectedVsActual(data);

    return { severity, confidence, status, narrative, expectedResult, actualResult };
  }

  private determineSeverity(data: DeveloperSessionData): IssueSummary["severity"] {
    const errors = data.events.filter((e) => e.type === "error").length;
    const issues = data.events.filter((e) => e.type === "issue-marker").length;

    if (errors >= 2 || (errors >= 1 && issues >= 1)) return "critical";
    if (errors >= 1 || issues >= 2) return "high";
    if (issues >= 1) return "medium";
    if (data.events.length > 10) return "low";
    return "low";
  }

  private determineConfidence(data: DeveloperSessionData): IssueSummary["confidence"] {
    const eventCount = data.events.length;
    const errorCount = data.events.filter((e) => e.type === "error").length;
    const issueCount = data.events.filter((e) => e.type === "issue-marker").length;

    if ((errorCount > 0 || issueCount > 0) && eventCount > 5) return "high";
    if (eventCount > 8) return "high";
    if (eventCount > 3) return "medium";
    return "low";
  }

  private determineStatus(data: DeveloperSessionData): IssueSummary["status"] {
    const errors = data.events.filter((e) => e.type === "error").length;
    const issues = data.events.filter((e) => e.type === "issue-marker").length;

    if (errors > 0 || issues > 0) return "reproduced";
    if (data.events.length > 5) return "observed";
    if (data.events.length > 0) return "partially_reproduced";
    return "failed_to_reproduce";
  }

  private generateNarrative(data: DeveloperSessionData): string[] {
    const steps: string[] = [];
    const events = data.events;

    if (events.length === 0) {
      steps.push("No user interactions were captured during this recording.");
      return steps;
    }

    const clickEvents = events.filter((e) => e.type === "click" || e.type === "double-click" || e.type === "right-click");
    const keyEvents = events.filter((e) => e.type === "keyboard");
    const issueMarkers = events.filter((e) => e.type === "issue-marker");
    const errorEvents = events.filter((e) => e.type === "error");
    const screenshotEvents = events.filter((e) => e.type === "screenshot");

    if (clickEvents.length > 0) {
      const summary = this.summarizeClicks(clickEvents);
      steps.push(`Performed ${clickEvents.length} click interaction(s): ${summary}.`);
    }

    if (keyEvents.length > 0) {
      steps.push(`${keyEvents.length} keyboard action(s) detected.`);
    }

    if (issueMarkers.length > 0) {
      for (const issue of issueMarkers) {
        const ts = this.fmt(issue.timestamp);
        steps.push(`Issue marked at ${ts}: ${issue.title}.`);
      }
    }

    if (screenshotEvents.length > 0) {
      steps.push(`${screenshotEvents.length} screenshot(s) captured.`);
    }

    if (errorEvents.length > 0) {
      steps.push(`${errorEvents.length} error(s) occurred during the session.`);
    }

    if (data.screenshots.length > 0) {
      steps.push(`${data.screenshots.length} key moment screenshot(s) available.`);
    }

    const duration = data.recordingEndedAt - data.recordingStartedAt;
    if (duration > 0) {
      steps.push(`Recording duration: ${this.fmtDuration(data)}.`);
    }

    if (steps.length === 0) {
      steps.push("Recording captured user activity without notable events.");
    }

    return steps;
  }

  private summarizeClicks(events: RecordingEvent[]): string {
    const uniqueTargets = new Map<string, number>();
    for (const e of events) {
      const name = e.title.replace(/^(Clicked |Double-clicked |Right-clicked )/, "");
      uniqueTargets.set(name, (uniqueTargets.get(name) || 0) + 1);
    }
    const top = [...uniqueTargets.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name]) => name);
    if (top.length === 0) return "various elements";
    return top.join(", ");
  }

  private generateExpectedVsActual(data: DeveloperSessionData): { expectedResult: string; actualResult: string } {
    const errors = data.events.filter((e) => e.type === "error");
    const issues = data.events.filter((e) => e.type === "issue-marker");

    let expected = "The application should function without errors.";
    let actual = "The recording completed without captured issues.";

    if (issues.length > 0) {
      expected = "The workflow should complete without user-reported issues.";
      actual = issues.map((e) => e.title).join(". ") + ".";
    } else if (errors.length > 0) {
      actual = errors.map((e) => e.title).join(". ") + ".";
    }

    return { expectedResult: expected, actualResult: actual };
  }

  private fmt(ms: number): string {
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec.toString().padStart(2, "0")}`;
  }

  private fmtDuration(data: DeveloperSessionData): string {
    const ms = data.recordingEndedAt - data.recordingStartedAt;
    if (ms <= 0) return "—";
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec.toString().padStart(2, "0")}`;
  }
}
