import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SectionLabel } from "@/components/ui/studio-foundations";
import { AI_PROVIDER_PRESETS, getAiProviderConfig, setAiProviderConfig, type AiProvider } from "@/lib/aiZoomTuner";
import { MagicWand01Icon, Loading01Icon } from "../editorIcons";

export default function ZoomTuneCard({
  onTune,
  loading = false,
  message,
  hasCursorData,
}: {
  onTune?: () => void;
  loading?: boolean;
  message?: string | null;
  hasCursorData: boolean;
}) {
  const [provider, setProvider] = useState(() => getAiProviderConfig().provider);
  const tune = () => {
    const config = getAiProviderConfig();
    const next = setAiProviderConfig({ ...config, provider });
    if (next.provider !== "local" && !next.apiKey.trim()) return;
    onTune?.();
  };

  return (
    <section className="sr-zoom-tune-card" aria-label="AI zoom tuning">
      <div className="sr-zoom-tune-card__heading">
        <div>
          <SectionLabel>AI Tune Zoom</SectionLabel>
          <p>Adjust zoom strength from cursor movement.</p>
        </div>
        <Button type="button" variant="secondary" size="sm" disabled={loading || !hasCursorData || !onTune} onClick={tune}>
          {loading ? <Loading01Icon className="h-3.5 w-3.5" aria-hidden="true" /> : <MagicWand01Icon className="h-3.5 w-3.5" aria-hidden="true" />}
          Tune
        </Button>
      </div>
      <label className="sr-zoom-tune-card__provider">
        <span>Provider</span>
        <select value={provider} onChange={(event) => setProvider(event.currentTarget.value as AiProvider)}>
          {Object.entries(AI_PROVIDER_PRESETS).map(([value, preset]) => (
            <option key={value} value={value}>{preset.label}</option>
          ))}
        </select>
      </label>
      {message && <p className="sr-zoom-tune-card__message" role="status">{message}</p>}
    </section>
  );
}
