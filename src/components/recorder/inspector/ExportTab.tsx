import { Button } from "@/components/ui/button";
import { SectionLabel } from "@/components/ui/studio-foundations";
import type { ExportTabProps } from "./types";

export default function ExportTab({
  onExport,
  isNative,
  captureMode,
  cursorDataset,
  zoomKeyframes,
}: ExportTabProps) {
  const sourceMode = isNative ? "Native" : captureMode === "browser_fallback" ? "Browser" : captureMode ?? "Browser";
  const cursorSamples = cursorDataset?.totalSamples;

  return (
    <section className="editor-inspector-flow sr-inspector-content">
      <SectionLabel>Export</SectionLabel>
      <div className="sr-export-summary">
        <div className="sr-export-summary__heading">
          <span>Current project</span>
          <span className="sr-export-summary__status">Project summary</span>
        </div>
        <dl>
          <div><dt>Capture</dt><dd>{sourceMode.toLowerCase() === "browser" ? "Browser" : sourceMode}</dd></div>
          <div><dt>Cursor samples</dt><dd>{cursorSamples == null ? "—" : cursorSamples.toLocaleString()}</dd></div>
          <div><dt>Zoom points</dt><dd>{zoomKeyframes.length}</dd></div>
          {/* TODO(design): show resolution, frame rate, duration, codec and estimated size from the export draft. */}
          <div><dt>Output size</dt><dd>—</dd></div>
        </dl>
      </div>
      <Button type="button" variant="secondary" onClick={onExport} className="sr-export-open-button">
        Open export settings
      </Button>
    </section>
  );
}
