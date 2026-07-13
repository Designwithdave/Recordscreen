import type { BrowserMetadata } from "./types";

export class BrowserMetadataCollector {
  collect(): BrowserMetadata {
    const ua = navigator.userAgent;
    let browserName = "Unknown";
    let browserVersion = "Unknown";

    if (ua.includes("Firefox")) {
      browserName = "Firefox";
      const m = ua.match(/Firefox\/(\d+)/);
      if (m) browserVersion = m[1];
    } else if (ua.includes("Edg")) {
      browserName = "Edge";
      const m = ua.match(/Edg\/(\d+)/);
      if (m) browserVersion = m[1];
    } else if (ua.includes("Chrome")) {
      browserName = "Chrome";
      const m = ua.match(/Chrome\/(\d+)/);
      if (m) browserVersion = m[1];
    } else if (ua.includes("Safari")) {
      browserName = "Safari";
      const m = ua.match(/Version\/(\d+)/);
      if (m) browserVersion = m[1];
    }

    let os = "Unknown";
    if (ua.includes("Windows NT 10")) os = "Windows 10";
    else if (ua.includes("Windows NT 11") || ua.includes("Windows NT 10.0.22")) os = "Windows 11";
    else if (ua.includes("Windows")) os = "Windows";
    else if (ua.includes("Mac OS X")) {
      os = "macOS";
      const m = ua.match(/Mac OS X (\d+[._]\d+)/);
      if (m) os = `macOS ${m[1].replace("_", ".")}`;
    } else if (ua.includes("Linux")) os = "Linux";

    return {
      browserName,
      browserVersion,
      operatingSystem: os,
      screenResolution: `${window.screen.width} × ${window.screen.height}`,
      language: navigator.language || "Unknown",
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Unknown",
      userAgent: ua,
      capturedAt: Date.now(),
    };
  }
}
