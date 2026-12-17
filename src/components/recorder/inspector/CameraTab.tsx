import { SegmentedControl } from "@/components/ui/segmented-control";
import { SectionLabel, Slider, SwitchRow } from "@/components/ui/studio-foundations";
import { ZOOM_PROFILES } from "./CursorTab";
import ZoomTuneCard from "./ZoomTuneCard";
import type { CameraTabProps } from "./types";

export default function CameraTab({ zoom, followSpeed, onFollowSpeedChange, smartCamera, onSmartCameraChange }: CameraTabProps) {
  const profiles = zoom.zoomProfiles ?? ZOOM_PROFILES;
  const activeProfile = profiles.find((profile) =>
    Math.abs((zoom.clickZoomStrength[0] ?? 1.85) - profile.click) < 0.01 &&
    Math.abs((zoom.hoverZoomStrength[0] ?? 1.12) - profile.idle) < 0.01 &&
    Math.abs((zoom.clickZoomHold[0] ?? 2.2) - profile.hold) < 0.01
  ) ?? profiles[1] ?? profiles[0];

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
        <SwitchRow
          title="Track during zoom"
          description="Follow cursor movement while zoomed in."
          checked={zoom.followCursorZoom}
          onCheckedChange={zoom.onFollowCursorZoomChange}
          disabled={!zoom.autoZoom || zoom.isBrowserFallback}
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
              onSmartCameraChange({ ...smartCamera, speed: value === "snappy" ? "snappy" : "smooth" })
            }
            options={[
              { label: "Smooth", value: "smooth" },
              { label: "Snappy", value: "snappy" },
            ]}
          />
          <p className="sr-inspector-hint">
            {smartCamera.speed === "snappy"
              ? "Quick push-in (≈0.4 s), slightly softer pull-out."
              : "Slow glide in (≈0.7 s) and a softer pull-out."}
          </p>
        </div>
      )}

      <div className="sr-inspector-profile-group">
        <span className="sr-inspector-field-label">Zoom profile</span>
        <SegmentedControl
          ariaLabel="Zoom profile"
          value={activeProfile?.label ?? "Focus"}
          onChange={(value) => {
            const profile = profiles.find((option) => option.label === value);
            if (profile) zoom.onZoomProfileSelect(profile);
          }}
          options={profiles.map((profile) => ({ label: profile.label, value: profile.label }))}
        />
        {activeProfile && <p className="sr-inspector-hint">{activeProfile.click.toFixed(2)}× on clicks · {activeProfile.idle.toFixed(2)}× between clicks</p>}
      </div>

      <div className="sr-inspector-slider-group">
        <Slider label="Zoom amount" value={zoom.clickZoomStrength[0] ?? 1} min={1} max={4} step={0.05} formatValue={(value) => `${value.toFixed(2)}×`} onChange={(value) => zoom.onClickZoomStrengthChange([value])} />
        <Slider label="Speed" value={followSpeed[0] ?? 0.08} min={0.01} max={0.3} step={0.01} formatValue={(value) => value.toFixed(2)} onChange={(value) => onFollowSpeedChange([value])} />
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
