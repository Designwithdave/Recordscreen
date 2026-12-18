import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SectionLabel, Slider, SwitchRow } from "@/components/ui/studio-foundations";
import { ZOOM_PROFILES } from "./CursorTab";
import ZoomTuneCard from "./ZoomTuneCard";
import type { CameraTabProps } from "./types";

export default function CameraTab({ zoom, smartCamera, onSmartCameraChange }: CameraTabProps) {
  const profiles = zoom.zoomProfiles ?? ZOOM_PROFILES;
  // Matched on the zoom amount alone: that is what a profile changes on the lane.
  const activeProfile = profiles.find((profile) =>
    Math.abs((zoom.clickZoomStrength[0] ?? 1.85) - profile.click) < 0.01
  );

  return (
    <section className="editor-inspector-flow sr-inspector-content">
      <SectionLabel>Camera / Zoom</SectionLabel>
      <div className="sr-inspector-switch-group">
        <SwitchRow
          title="Follow cursor"
          description="Keep the important action in view."
          checked={zoom.autoZoom}
          onCheckedChange={zoom.onAutoZoomChange}
          disabled={zoom.isBrowserFallback}
        />
        {smartCamera && onSmartCameraChange && (
          <>
            <SwitchRow
              title="Smart camera"
              description="Zooms centre the action, then glide with your cursor instead of zooming out."
              checked={smartCamera.enabled}
              onCheckedChange={(enabled) => onSmartCameraChange({ ...smartCamera, enabled })}
              disabled={!zoom.autoZoom}
            />
            <SwitchRow
              title="Motion blur"
              description="Blur fast camera moves, like a real camera."
              checked={smartCamera.motionBlur}
              onCheckedChange={(motionBlur) => onSmartCameraChange({ ...smartCamera, motionBlur })}
              disabled={!zoom.autoZoom || !smartCamera.enabled}
            />
          </>
        )}
      </div>

      {smartCamera && onSmartCameraChange && smartCamera.enabled && zoom.autoZoom && (
        <div className="sr-inspector-profile-group">
          <span className="sr-inspector-field-label">Camera speed</span>
          <SegmentedControl
            ariaLabel="Camera speed"
            value={smartCamera.speed}
            onChange={(value) =>
              onSmartCameraChange({
                ...smartCamera,
                speed: value === "snappy" || value === "smooth" ? value : "cinematic",
              })
            }
            options={[
              { label: "Cinematic", value: "cinematic" },
              { label: "Smooth", value: "smooth" },
              { label: "Snappy", value: "snappy" },
            ]}
          />
          <p className="sr-inspector-hint">
            {smartCamera.speed === "snappy"
              ? "Quick push-in (≈0.4 s), slightly softer pull-out."
              : smartCamera.speed === "smooth"
                ? "Glide in (≈0.7 s) and a softer pull-out."
                : "Every move eases in and out: ≈1 s push-in, 1.2 s pull-out."}
          </p>
        </div>
      )}

      <div className="sr-inspector-profile-group">
        <span className="sr-inspector-field-label">Zoom profile</span>
        <SegmentedControl
          ariaLabel="Zoom profile"
          value={activeProfile?.label ?? ""}
          onChange={(value) => {
            const profile = profiles.find((option) => option.label === value);
            if (profile) zoom.onZoomProfileSelect(profile);
          }}
          options={profiles.map((profile) => ({ label: profile.label, value: profile.label }))}
        />
        <p className="sr-inspector-hint">
          {activeProfile ? `${activeProfile.label}: ` : "Custom: "}
          {(zoom.clickZoomStrength[0] ?? 1).toFixed(2)}× at the strongest zoom
        </p>
      </div>

      {zoom.onRebuildFromClicks && (
        <div className="sr-inspector-profile-group">
          <Button type="button" variant="secondary" size="sm" onClick={zoom.onRebuildFromClicks} disabled={!zoom.autoZoom}>
            Rebuild zooms from clicks
          </Button>
          <p className="sr-inspector-hint">Replaces the zoom lane with zooms on this recording's clicks. Undo brings yours back.</p>
        </div>
      )}

      <div className="sr-inspector-slider-group">
        <Slider label="Zoom amount" value={zoom.clickZoomStrength[0] ?? 1} min={1} max={4} step={0.05} formatValue={(value) => `${value.toFixed(2)}×`} onChange={(value) => zoom.onClickZoomStrengthChange([value])} />
      </div>

      {!zoom.isBrowserFallback && (
        <ZoomTuneCard
          onTune={zoom.onAiTuneZoom}
          loading={zoom.isAiTuneLoading}
          message={zoom.aiTuneMessage}
          hasCursorData={Boolean(zoom.cursorDataset?.totalSamples)}
        />
      )}
    </section>
  );
}
