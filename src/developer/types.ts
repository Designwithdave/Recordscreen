export type RecordingEventType =
  | "recording-start"
  | "recording-stop"
  | "click"
  | "double-click"
  | "right-click"
  | "keyboard"
  | "navigation"
  | "screenshot"
  | "issue-marker"
  | "error"
  | "custom";

export const EVENT_TYPE_LABELS: Record<RecordingEventType, string> = {
  "recording-start": "Recording Started",
  "recording-stop": "Recording Stopped",
  "click": "Click",
  "double-click": "Double Click",
  "right-click": "Right Click",
  "keyboard": "Keyboard",
  "navigation": "Navigation",
  "screenshot": "Screenshot",
  "issue-marker": "Issue Marker",
  "error": "Error",
  "custom": "Custom",
};

export const EVENT_TYPE_ICONS: Record<RecordingEventType, string> = {
  "recording-start": "▶",
  "recording-stop": "⏹",
  "click": "●",
  "double-click": "◉",
  "right-click": "◈",
  "keyboard": "⌨",
  "navigation": "↗",
  "screenshot": "📷",
  "issue-marker": "🐛",
  "error": "⚠",
  "custom": "◆",
};

export const EVENT_TYPE_COLORS: Record<RecordingEventType, string> = {
  "recording-start": "#22c55e",
  "recording-stop": "#ef4444",
  "click": "#38bdf8",
  "double-click": "#60a5fa",
  "right-click": "#818cf8",
  "keyboard": "#34d399",
  "navigation": "#fbbf24",
  "screenshot": "#e879f9",
  "issue-marker": "#f97316",
  "error": "#ef4444",
  "custom": "#a78bfa",
};

export type RecordingEvent = {
  id: string;
  type: RecordingEventType;
  timestamp: number;
  title: string;
  metadata?: Record<string, unknown>;
};

export type ScreenshotData = {
  id: string;
  timestamp: number;
  dataUrl: string;
  triggerEvent?: string;
  thumbnailDataUrl?: string;
};

export type BrowserMetadata = {
  browserName: string;
  browserVersion: string;
  operatingSystem: string;
  screenResolution: string;
  language: string;
  timezone: string;
  userAgent: string;
  capturedAt: number;
};

export type ConsoleLogEntry = {
  id: string;
  timestamp: number;
  level: "error" | "warn" | "info" | "log" | "debug";
  message: string;
  source?: string;
  stack?: string;
};

export type NetworkRequestEntry = {
  id: string;
  timestamp: number;
  method: string;
  url: string;
  status: number;
  duration: number;
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  requestBody?: string;
  responseBody?: string;
  error?: string;
};

export type SessionSummary = {
  title: string;
  description: string;
  events: string[];
  errors: string[];
  outcome: string;
  generatedAt: number;
};

export type SmartZoomSuggestion = {
  id: string;
  timestamp: number;
  zoomLevel: number;
  duration: number;
  animation: "smooth" | "linear" | "easeInOut";
  reason: string;
  target: string;
};

export type CursorFollowConfig = {
  strength: "low" | "medium" | "high";
  smoothing: number;
};

export type DeveloperRecordingConfig = {
  trackUserInteractions: boolean;
  captureScreenshots: boolean;
  captureBrowserMetadata: boolean;
  smartZoom: boolean;
  followCursor: boolean;
  cursorFollowConfig: CursorFollowConfig;
};

export const DEFAULT_DEVELOPER_CONFIG: DeveloperRecordingConfig = {
  trackUserInteractions: true,
  captureScreenshots: true,
  captureBrowserMetadata: true,
  smartZoom: false,
  followCursor: false,
  cursorFollowConfig: {
    strength: "medium",
    smoothing: 1.0,
  },
};

export type DeveloperSessionData = {
  config: DeveloperRecordingConfig;
  events: RecordingEvent[];
  screenshots: ScreenshotData[];
  browserMetadata: BrowserMetadata | null;
  consoleLogs: ConsoleLogEntry[];
  networkRequests: NetworkRequestEntry[];
  smartZoomSuggestions: SmartZoomSuggestion[];
  sessionSummary: SessionSummary | null;
  userNotes: string;
  recordingStartedAt: number;
  recordingEndedAt: number;
};

export function createEmptyDeveloperSession(config: DeveloperRecordingConfig): DeveloperSessionData {
  return {
    config,
    events: [],
    screenshots: [],
    browserMetadata: null,
    consoleLogs: [],
    networkRequests: [],
    smartZoomSuggestions: [],
    sessionSummary: null,
    userNotes: "",
    recordingStartedAt: 0,
    recordingEndedAt: 0,
  };
}

export type IssueSummary = {
  severity: "low" | "medium" | "high" | "critical";
  confidence: "low" | "medium" | "high";
  status: "observed" | "reproduced" | "partially_reproduced" | "failed_to_reproduce";
  narrative: string[];
  expectedResult: string;
  actualResult: string;
};

export const ISSUE_STATUS_LABELS: Record<IssueSummary["status"], string> = {
  observed: "Observed",
  reproduced: "Reproduced",
  partially_reproduced: "Partially Reproduced",
  failed_to_reproduce: "Failed to Reproduce",
};

export const SEVERITY_LABELS: Record<IssueSummary["severity"], string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
};

export const SEVERITY_COLORS: Record<IssueSummary["severity"], string> = {
  low: "#22c55e",
  medium: "#f59e0b",
  high: "#f97316",
  critical: "#ef4444",
};

export const CONFIDENCE_LABELS: Record<IssueSummary["confidence"], string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

export type BugReport = {
  sessionData: DeveloperSessionData;
  videoUrl: string;
  videoBlob: Blob | null;
  generatedAt: number;
};
