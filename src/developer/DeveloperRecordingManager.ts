import type { DeveloperRecordingConfig, DeveloperSessionData } from "./types";
import { createEmptyDeveloperSession, DEFAULT_DEVELOPER_CONFIG } from "./types";
import { EventTracker } from "./EventTracker";
import { ScreenshotCaptureService } from "./ScreenshotCaptureService";
import { SmartZoomEngine } from "./SmartZoomEngine";
import { CursorTrackingEngine } from "./CursorTrackingEngine";
import { BrowserMetadataCollector } from "./BrowserMetadataCollector";
import { AISummaryGenerator } from "./AISummaryGenerator";
import { BugReportGenerator } from "./BugReportGenerator";
import type { BugReport } from "./types";

export class DeveloperRecordingManager {
  private config: DeveloperRecordingConfig = { ...DEFAULT_DEVELOPER_CONFIG };
  private sessionData: DeveloperSessionData;
  private active = false;

  readonly eventTracker = new EventTracker();
  readonly screenshotService = new ScreenshotCaptureService();
  readonly smartZoomEngine = new SmartZoomEngine();
  readonly cursorEngine = new CursorTrackingEngine();
  readonly browserMetadataCollector = new BrowserMetadataCollector();
  readonly aiSummarizer = new AISummaryGenerator();
  readonly bugReportGenerator = new BugReportGenerator();

  private eventUnsubscribe: (() => void) | null = null;

  constructor() {
    this.sessionData = createEmptyDeveloperSession(DEFAULT_DEVELOPER_CONFIG);
  }

  configure(config: Partial<DeveloperRecordingConfig>): void {
    this.config = { ...this.config, ...config };
  }

  getConfig(): DeveloperRecordingConfig {
    return { ...this.config };
  }

  startRecording(): void {
    this.sessionData = createEmptyDeveloperSession(this.config);
    this.sessionData.recordingStartedAt = Date.now();
    this.active = true;

    if (this.config.captureBrowserMetadata) {
      this.sessionData.browserMetadata = this.browserMetadataCollector.collect();
    }

    if (this.config.trackUserInteractions) {
      this.eventTracker.start();
      this.eventUnsubscribe = this.eventTracker.addEventListener((event) => {
        if (!this.active) return;
        if (event.type === "recording-start" || event.type === "recording-stop") return;
        this.sessionData.events.push(event);

        if (this.config.captureScreenshots) {
          let trigger: ScreenshotCaptureService extends { capture(trigger: infer T, ...args: unknown[]): unknown } ? T : never;
          switch (event.type) {
            case "click": trigger = "click"; break;
            case "issue-marker": trigger = "custom"; break;
            default: trigger = "custom"; break;
          }
          this.screenshotService.capture(trigger as "click" | "error" | "navigation" | "modal" | "formsubmit" | "custom", event.id);
        }

        if (this.config.smartZoom) {
          switch (event.type) {
            case "click":
              this.smartZoomEngine.suggestZoomForClick(event.title, 0, 0);
              break;
            case "issue-marker":
              this.smartZoomEngine.suggestZoomForError(event.title);
              break;
          }
        }
      });
    }

    if (this.config.captureScreenshots) {
      this.screenshotService.start();
    }

    if (this.config.smartZoom) {
      this.smartZoomEngine.start();
    }

    if (this.config.followCursor) {
      this.cursorEngine.configure(this.config.cursorFollowConfig);
      this.cursorEngine.start();
    }
  }

  stopRecording(): void {
    this.active = false;
    this.sessionData.recordingEndedAt = Date.now();

    if (this.config.trackUserInteractions) {
      this.eventUnsubscribe?.();
      this.eventUnsubscribe = null;
      this.sessionData.events = this.eventTracker.stop();
    }

    if (this.config.captureScreenshots) {
      this.sessionData.screenshots = this.screenshotService.stop();
    }

    if (this.config.smartZoom) {
      this.sessionData.smartZoomSuggestions = this.smartZoomEngine.stop();
    }

    if (this.config.followCursor) {
      this.cursorEngine.stop();
    }

    this.sessionData.sessionSummary = this.aiSummarizer.generate(this.sessionData);
  }

  getSessionData(): DeveloperSessionData {
    return this.sessionData;
  }

  setUserNotes(notes: string): void {
    if (this.sessionData) {
      this.sessionData.userNotes = notes;
    }
  }

  markIssue(note?: string): void {
    if (!this.active) return;
    this.eventTracker.markIssue(note);
    if (this.config.captureScreenshots) {
      this.screenshotService.capture("custom", "issue-marker");
    }
  }

  captureScreenshot(): string | null {
    if (!this.active || !this.config.captureScreenshots) return null;
    const id = `ss_${Date.now()}`;
    this.screenshotService.capture("custom", "manual").then((screenshot) => {
      if (screenshot) {
        this.eventTracker.markScreenshot(screenshot.id);
      }
    });
    return id;
  }

  generateBugReport(videoUrl: string, videoBlob: Blob | null): BugReport {
    return this.bugReportGenerator.generateReport(this.sessionData, videoUrl, videoBlob);
  }

  reset(): void {
    this.active = false;
    this.eventUnsubscribe?.();
    this.eventTracker.reset();
    this.screenshotService.reset();
    this.smartZoomEngine.reset();
    this.cursorEngine.stop();
    this.sessionData = createEmptyDeveloperSession(this.config);
  }

  addCustomEvent(title: string, metadata?: Record<string, unknown>): void {
    if (!this.active) return;
    this.eventTracker.addCustomEvent("custom", title, metadata);
  }
}
