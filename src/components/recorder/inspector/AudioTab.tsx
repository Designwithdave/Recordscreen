import { SectionLabel, Slider, SwitchRow } from "@/components/ui/studio-foundations";
import { VolumeHighIcon } from "../editorIcons";
import type { AudioTabProps } from "./types";

export default function AudioTab({
  onReduceNoise,
  onNoiseReductionChange,
  isReducingNoise,
  isPlaying,
  noiseResult,
}: AudioTabProps) {
  return (
    <section className="editor-inspector-flow sr-inspector-content">
      <SectionLabel>Audio</SectionLabel>
      <div className="sr-audio-input-row">
        <span className="sr-audio-input-row__icon"><VolumeHighIcon aria-hidden="true" /></span>
        <span className="sr-audio-input-row__name">Default microphone</span>
        <span className="sr-audio-input-row__duration">—</span>
      </div>
      {/* TODO(design): show the selected input device and captured audio duration when the project exposes them. */}
      {/* TODO(design): connect the volume control when per-project audio gain is available. */}
      <Slider label="Volume" value={null} min={0} max={200} step={1} formatValue={() => "—"} onChange={() => undefined} disabled />
      <div className="sr-inspector-switch-group">
        <SwitchRow
          title="Noise reduction"
          description={isReducingNoise ? "Applying noise reduction…" : "Reduce background noise in the recording."}
          checked={!!noiseResult}
          disabled={isReducingNoise || isPlaying}
          onCheckedChange={(enabled) => {
            if (enabled) onReduceNoise();
            else onNoiseReductionChange?.(false);
          }}
        />
        {/* TODO(design): connect loudness normalization when project audio settings expose its value. */}
        <SwitchRow title="Normalize loudness" description="Unavailable for this recording." />
      </div>
    </section>
  );
}
