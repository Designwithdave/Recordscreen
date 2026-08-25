import { Bug01Icon } from "../editorIcons";
import { EventInspector } from "@/developer/ui/EventInspector";
import { ScreenshotsPanel } from "@/developer/ui/ScreenshotsPanel";
import type { EventsTabProps } from "./types";

export default function EventsTab({
  isDeveloperMode,
  developerData,
  selectedEventId,
  onSelectEvent,
  onSeek,
  onDeleteScreenshot,
}: EventsTabProps) {
  return (
    <>
      {isDeveloperMode && developerData ? (
        <div className="space-y-4">
          <EventInspector
            event={developerData.events.find((e) => e.id === selectedEventId) || null}
            onClose={() => onSelectEvent(null)}
          />
          <ScreenshotsPanel
            screenshots={developerData.screenshots}
            onSeek={onSeek}
            onDelete={onDeleteScreenshot}
          />
          {developerData.sessionSummary && (
            <div className="rounded-xl border border-border/8 bg-secondary p-4">
              <div className="flex items-center gap-2 mb-2">
                <Bug01Icon className="h-4 w-4 text-lime-400" />
                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-foreground/45">AI Summary</span>
              </div>
              <p className="text-sm font-medium text-foreground/80">{developerData.sessionSummary.title}</p>
              <p className="mt-1 text-xs text-foreground/55">{developerData.sessionSummary.description}</p>
              <p className="mt-1 text-xs text-foreground/45">{developerData.sessionSummary.outcome}</p>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <Bug01Icon className="h-10 w-10 text-foreground/15 mb-3" />
          <p className="text-sm text-foreground/40">No developer data available</p>
          <p className="mt-1 text-xs text-foreground/25">Record in Developer Mode to see events, logs, and more.</p>
        </div>
      )}
    </>
  );
}
