/**
 * Captions panel — generate, edit and style captions for the open recording.
 *
 * Opened from the timeline's Captions lane (double-click a cue, or the
 * "Captions" button). All editing is controlled: the Editor owns the cue list
 * and style, so they're saved with the project and reach the export.
 */
import { useEffect, useMemo, useRef } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import {
  createCueId,
  normalizeCues,
  toSrt,
  type CaptionCue,
  type CaptionStyle,
} from "@/lib/captions";
import { CAPTION_LANGUAGES, updateCaptionSettings, useCaptionSettings } from "@/captions/captionSettings";
import { CAPTION_MODELS, type CaptionModelId } from "@/captions/captionEngine";
import type { CaptionGenerationState } from "@/captions/useCaptionGeneration";

export interface CaptionsPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cues: CaptionCue[];
  onCuesChange: (cues: CaptionCue[]) => void;
  style: CaptionStyle;
  onStyleChange: (style: CaptionStyle) => void;
  currentTime: number;
  duration: number;
  onSeek: (time: number) => void;
  /** Cue to scroll to and focus when the panel opens. */
  focusCueId?: string | null;
  generation: CaptionGenerationState;
  generationLabel: string | null;
  isGenerating: boolean;
  onGenerate: () => void;
  onCancelGeneration: () => void;
  /** Trimmed range of the clip, so the SRT lines up with the exported video. */
  trimStart: number;
  trimEnd: number;
  recordingName?: string;
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const m = Math.floor(safe / 60);
  const s = safe - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

function safeFileName(name: string): string {
  return name.replace(/[^\p{L}\p{N} ._-]+/gu, "").trim() || "captions";
}

export default function CaptionsPanel({
  open,
  onOpenChange,
  cues,
  onCuesChange,
  style,
  onStyleChange,
  currentTime,
  duration,
  onSeek,
  focusCueId,
  generation,
  generationLabel,
  isGenerating,
  onGenerate,
  onCancelGeneration,
  trimStart,
  trimEnd,
  recordingName,
}: CaptionsPanelProps) {
  const settings = useCaptionSettings();
  const listRef = useRef<HTMLDivElement>(null);
  const activeId = useMemo(
    () => cues.find((cue) => currentTime >= cue.start && currentTime < cue.end)?.id ?? null,
    [cues, currentTime],
  );

  useEffect(() => {
    if (!open || !focusCueId) return;
    const handle = window.setTimeout(() => {
      const el = listRef.current?.querySelector<HTMLTextAreaElement>(`[data-cue-id="${focusCueId}"] textarea`);
      el?.scrollIntoView({ block: "center" });
      el?.focus();
    }, 50);
    return () => window.clearTimeout(handle);
  }, [focusCueId, open]);

  const updateCue = (id: string, patch: Partial<CaptionCue>) =>
    onCuesChange(cues.map((cue) => (cue.id === id ? { ...cue, ...patch, source: "manual" } : cue)));

  const commitTimes = () => onCuesChange(normalizeCues(cues, duration));

  const removeCue = (id: string) => onCuesChange(cues.filter((cue) => cue.id !== id));

  const addCueAtPlayhead = () => {
    const start = Math.min(currentTime, Math.max(0, duration - 0.5));
    const next = normalizeCues(
      [...cues, { id: createCueId(), start, end: Math.min(duration || start + 2, start + 2), text: "New caption", source: "manual" }],
      duration,
    );
    onCuesChange(next);
  };

  const downloadSrt = () => {
    const srt = toSrt(cues, trimStart, trimEnd);
    const blob = new Blob([srt], { type: "application/x-subrip" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${safeFileName(recordingName ?? "captions")}.srt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const hasCues = cues.length > 0;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="captions-panel flex w-[400px] max-w-[92vw] flex-col gap-4 overflow-hidden sm:max-w-[400px]">
        <SheetHeader>
          <SheetTitle>Captions</SheetTitle>
          <SheetDescription>
            Speech is transcribed on this computer. Edit any line, then export with captions burned in or save an .srt file.
          </SheetDescription>
        </SheetHeader>

        {/* ── Generate ─────────────────────────────────────────────── */}
        <section className="flex flex-col gap-2 rounded-lg border border-border/60 p-3">
          <div className="grid grid-cols-[1.25fr_1fr] gap-2 text-xs">
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground">Quality</span>
              <select
                className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                value={settings.model}
                disabled={isGenerating}
                onChange={(event) => updateCaptionSettings({ model: event.target.value as CaptionModelId })}
              >
                {(Object.keys(CAPTION_MODELS) as CaptionModelId[]).map((id) => (
                  <option key={id} value={id}>
                    {CAPTION_MODELS[id].label} · {CAPTION_MODELS[id].approxMb} MB
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground">Language</span>
              <select
                className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                value={settings.language}
                disabled={isGenerating}
                onChange={(event) => updateCaptionSettings({ language: event.target.value })}
              >
                {CAPTION_LANGUAGES.map((lang) => (
                  <option key={lang.code || "auto"} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex items-center gap-2">
            {isGenerating ? (
              <>
                <span className="flex-1 text-xs text-muted-foreground" aria-live="polite">{generationLabel}</span>
                <Button size="sm" variant="ghost" onClick={onCancelGeneration}>Cancel</Button>
              </>
            ) : (
              <>
                <Button size="sm" onClick={onGenerate} className="flex-1">
                  {hasCues ? "Regenerate from audio" : "Generate captions"}
                </Button>
              </>
            )}
          </div>
          {hasCues && !isGenerating ? (
            <p className="text-[11px] text-muted-foreground">Regenerating replaces the captions below.</p>
          ) : null}
          {generation.phase === "error" ? (
            <p className="text-xs text-destructive" role="alert">{generation.message}</p>
          ) : null}
        </section>

        {/* ── Style ────────────────────────────────────────────────── */}
        <section className="flex flex-col gap-3 rounded-lg border border-border/60 p-3 text-sm">
          <label className="flex items-center justify-between gap-3">
            <span>Show in preview</span>
            <Switch checked={style.visible} onCheckedChange={(visible) => onStyleChange({ ...style, visible })} />
          </label>
          <label className="flex items-center justify-between gap-3">
            <span>Burn into exported video</span>
            <Switch checked={style.burnIn} onCheckedChange={(burnIn) => onStyleChange({ ...style, burnIn })} />
          </label>
          <div className="flex items-center gap-3">
            <span className="w-14 shrink-0">Size</span>
            <Slider
              min={0.6}
              max={1.8}
              step={0.05}
              value={[style.fontScale]}
              onValueChange={([fontScale]) => onStyleChange({ ...style, fontScale })}
              aria-label="Caption size"
            />
          </div>
          <div className="flex items-center gap-3">
            <span className="w-14 shrink-0">Position</span>
            <div className="flex gap-1" role="radiogroup" aria-label="Caption position">
              {(["bottom", "top"] as const).map((position) => (
                <Button
                  key={position}
                  size="sm"
                  variant={style.position === position ? "default" : "outline"}
                  role="radio"
                  aria-checked={style.position === position}
                  onClick={() => onStyleChange({ ...style, position })}
                >
                  {position === "bottom" ? "Bottom" : "Top"}
                </Button>
              ))}
            </div>
          </div>
        </section>

        {/* ── Cue list ─────────────────────────────────────────────── */}
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{cues.length} {cues.length === 1 ? "line" : "lines"}</span>
          <Button size="sm" variant="ghost" onClick={addCueAtPlayhead}>+ Add at playhead</Button>
        </div>
        <div ref={listRef} className="-mr-2 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-2">
          {cues.map((cue) => (
            <div
              key={cue.id}
              data-cue-id={cue.id}
              className={`rounded-md border p-2 ${cue.id === activeId ? "border-amber-500/70 bg-amber-500/10" : "border-border/60"}`}
            >
              <div className="mb-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                <button type="button" className="font-mono hover:text-foreground" onClick={() => onSeek(cue.start)} title="Jump to this line">
                  {formatClock(cue.start)}
                </button>
                <span>→</span>
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  className="w-16 rounded border border-border bg-background px-1 font-mono"
                  aria-label="Start time in seconds"
                  value={Number(cue.start.toFixed(2))}
                  onChange={(event) => updateCue(cue.id, { start: Number(event.target.value) })}
                  onBlur={commitTimes}
                />
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  className="w-16 rounded border border-border bg-background px-1 font-mono"
                  aria-label="End time in seconds"
                  value={Number(cue.end.toFixed(2))}
                  onChange={(event) => updateCue(cue.id, { end: Number(event.target.value) })}
                  onBlur={commitTimes}
                />
                <button
                  type="button"
                  className="ml-auto rounded px-1 hover:text-destructive"
                  onClick={() => removeCue(cue.id)}
                  aria-label="Delete this line"
                >
                  ✕
                </button>
              </div>
              <textarea
                className="w-full resize-none rounded border border-transparent bg-transparent p-1 text-sm focus:border-border focus:outline-none"
                rows={2}
                value={cue.text}
                onFocus={() => onSeek(cue.start)}
                onChange={(event) => updateCue(cue.id, { text: event.target.value })}
              />
            </div>
          ))}
          {!hasCues && !isGenerating ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No captions yet. Generate them from the recording's audio, or turn on Live captions before your next recording.
            </p>
          ) : null}
        </div>

        <div className="flex gap-2 border-t border-border/60 pt-3">
          <Button size="sm" variant="outline" className="flex-1" disabled={!hasCues} onClick={downloadSrt}>
            Save .srt file
          </Button>
          <Button size="sm" variant="ghost" disabled={!hasCues || isGenerating} onClick={() => onCuesChange([])}>
            Clear all
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
