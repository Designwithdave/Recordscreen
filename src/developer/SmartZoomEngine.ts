import type { SmartZoomSuggestion } from "./types";

export class SmartZoomEngine {
  private suggestions: SmartZoomSuggestion[] = [];
  private startTime = 0;

  start(): void {
    this.startTime = Date.now();
    this.suggestions = [];
  }

  stop(): SmartZoomSuggestion[] {
    return [...this.suggestions];
  }

  reset(): void {
    this.suggestions = [];
    this.startTime = 0;
  }

  addSuggestion(reason: string, target: string, zoomLevel = 1.5, duration = 1.0): SmartZoomSuggestion {
    const timestamp = Date.now() - this.startTime;
    const suggestion: SmartZoomSuggestion = {
      id: `zoom_${this.suggestions.length + 1}`,
      timestamp,
      zoomLevel,
      duration,
      animation: "smooth",
      reason,
      target,
    };
    this.suggestions.push(suggestion);
    return suggestion;
  }

  getSuggestions(): SmartZoomSuggestion[] {
    return [...this.suggestions];
  }

  suggestZoomForClick(target: string, x: number, y: number): SmartZoomSuggestion {
    return this.addSuggestion("Mouse click interaction", target, 1.5, 1.0);
  }

  suggestZoomForError(target: string): SmartZoomSuggestion {
    return this.addSuggestion("Error dialog appeared", target, 2.0, 1.5);
  }

  suggestZoomForFormInput(target: string): SmartZoomSuggestion {
    return this.addSuggestion("Form input focus", target, 1.5, 0.8);
  }

  suggestZoomForNavigation(target: string): SmartZoomSuggestion {
    return this.addSuggestion("Page navigation", target, 1.3, 0.8);
  }
}
