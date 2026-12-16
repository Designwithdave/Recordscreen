import { Link01Icon } from "hugeicons-react";
import { useGoogleDrive } from "@/hooks/useGoogleDrive";
import { isElectron } from "@/lib/nativeBridge";
import { useInstantShareStore } from "@/state/instantShareStore";

/**
 * Setup-panel row: upload to Google Drive while recording. Rendered inside a
 * `studio-setup-section`; uses the panel's own switch styling.
 */
export default function InstantShareToggle({ disabled }: { disabled?: boolean }) {
  const enabled = useInstantShareStore((s) => s.enabled);
  const setEnabled = useInstantShareStore((s) => s.setEnabled);
  const { status, accountEmail, connect } = useGoogleDrive();

  if (!isElectron()) return null;
  const connected = status === "connected";

  return (
    <section className="studio-setup-section">
      <div className="studio-setting-row">
        <div className="studio-setting-copy">
          <span className="studio-camera-heading">
            <span className="studio-section-icon" aria-hidden="true"><Link01Icon size={16} /></span>
            <span className="studio-setting-title">Instant share</span>
          </span>
          <span className="studio-setting-caption">
            {!connected
              ? "Upload to Google Drive while you record"
              : enabled
                ? `Link copied when you stop · ${accountEmail ?? "Google Drive"}`
                : "Off"}
          </span>
        </div>
        {connected ? (
          <button
            type="button"
            role="switch"
            aria-label="Instant share"
            aria-checked={enabled}
            disabled={disabled}
            className="studio-switch"
            onClick={() => setEnabled(!enabled)}
          />
        ) : (
          <button
            type="button"
            className="studio-ghost-button"
            onClick={() => void connect()}
            disabled={disabled || status === "connecting"}
          >
            Connect Drive
          </button>
        )}
      </div>
    </section>
  );
}
