import { SectionLabel, Slider, SwitchRow } from "@/components/ui/studio-foundations";
import { CameraLayoutGlyph } from "@/components/timeline/Timeline";
import { CAMERA_LAYOUT_OPTIONS } from "@/lib/cameraLayouts";
import type { WebcamTabProps } from "./types";

const POSITIONS = [
  { value: "top-left", label: "Top left" },
  { value: "top-right", label: "Top right" },
  { value: "bottom-left", label: "Bottom left" },
  { value: "bottom-right", label: "Bottom right" },
] as const;

/**
 * Camera panel, modelled on Screen Studio's: Hide camera, Layout, Position,
 * Size, Roundness, Mirror camera and Camera during zoom. Everything here
 * applies to the whole video; the Layout lane on the timeline changes the
 * layout for part of it.
 */
export default function WebcamTab({
  hasCamera,
  hidden,
  onHiddenChange,
  layout,
  onLayoutChange,
  position,
  onPositionChange,
  scale,
  onScaleChange,
  style,
  onStyleChange,
  freeFloat,
  onFreeFloatChange,
}: WebcamTabProps) {
  if (!hasCamera) {
    return (
      <section className="editor-inspector-flow sr-inspector-content sr-webcam-tab">
        <SectionLabel>Camera</SectionLabel>
        <p className="sr-inspector-hint">
          This recording has no camera. Turn the camera on in the recorder to use these settings.
        </p>
      </section>
    );
  }

  return (
    <section className="editor-inspector-flow sr-inspector-content sr-webcam-tab">
      <SectionLabel>Camera</SectionLabel>
      <div className="sr-inspector-switch-group">
        <SwitchRow
          title="Hide camera"
          description="Remove the camera from the whole video."
          checked={hidden}
          onCheckedChange={onHiddenChange}
        />
      </div>

      <div className="sr-inspector-profile-group">
        <span className="sr-inspector-field-label">Layout at playhead</span>
        <div className="sr-webcam-layouts" role="radiogroup" aria-label="Camera layout at playhead">
          {CAMERA_LAYOUT_OPTIONS.map((option) => (
            <button
              key={option.kind}
              type="button"
              role="radio"
              aria-checked={layout === option.kind}
              className={layout === option.kind ? "is-active" : undefined}
              onClick={() => onLayoutChange(option.kind)}
              disabled={hidden}
              title={option.label}
            >
              <CameraLayoutGlyph kind={option.kind} size={26} />
              <span>{option.label}</span>
            </button>
          ))}
        </div>
        <p className="sr-inspector-hint">
          Changes the layout piece under the playhead. Split the Layout lane on the timeline to use a different layout for part of the video.
        </p>
      </div>

      <div className="sr-inspector-profile-group">
        <span className="sr-inspector-field-label">Position</span>
        <div className="sr-webcam-positions" role="radiogroup" aria-label="Camera position">
          {POSITIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={position === option.value}
              aria-label={option.label}
              title={option.label}
              className={`sr-webcam-pos sr-webcam-pos--${option.value}${position === option.value ? " is-active" : ""}`}
              onClick={() => onPositionChange(option.value)}
              disabled={hidden}
            >
              <span />
            </button>
          ))}
        </div>
        <p className="sr-inspector-hint">You can also drag the camera on the canvas.</p>
      </div>

      <div className="sr-inspector-slider-group">
        <Slider
          label="Size"
          value={Math.round(scale * 100)}
          min={50}
          max={250}
          step={5}
          defaultValue={100}
          formatValue={(value) => `${value}%`}
          onChange={(value) => onScaleChange(value / 100)}
          disabled={hidden}
        />
        <Slider
          label="Roundness"
          value={Math.round(style.roundness * 100)}
          min={0}
          max={100}
          step={1}
          defaultValue={100}
          formatValue={(value) => (value >= 100 ? "Circle" : `${value}%`)}
          onChange={(value) => onStyleChange({ roundness: value / 100 })}
          disabled={hidden}
        />
      </div>

      <div className="sr-inspector-switch-group">
        <SwitchRow
          title="Mirror camera"
          description="Flip the camera horizontally, like looking in a mirror."
          checked={style.mirror}
          onCheckedChange={(mirror) => onStyleChange({ mirror })}
          disabled={hidden}
        />
      </div>

      <SectionLabel>Camera during zoom</SectionLabel>
      <div className="sr-inspector-switch-group">
        <SwitchRow
          title="Shrink during zoom"
          description="Make the camera smaller while the screen is zoomed in, so it covers less."
          checked={style.shrinkDuringZoom}
          onCheckedChange={(shrinkDuringZoom) => onStyleChange({ shrinkDuringZoom })}
          disabled={hidden}
        />
      </div>
      {style.shrinkDuringZoom && (
        <div className="sr-inspector-slider-group">
          <Slider
            label="Size during zoom"
            value={Math.round(style.zoomSize * 100)}
            min={30}
            max={100}
            step={5}
            defaultValue={70}
            formatValue={(value) => `${value}%`}
            onChange={(value) => onStyleChange({ zoomSize: value / 100 })}
            disabled={hidden}
          />
        </div>
      )}

      <SectionLabel>Advanced</SectionLabel>
      <div className="sr-inspector-switch-group">
        <SwitchRow
          title="Free float"
          description="Let the camera sit anywhere on the canvas, not only over the recording."
          checked={freeFloat}
          onCheckedChange={onFreeFloatChange}
          disabled={hidden}
        />
      </div>
    </section>
  );
}
