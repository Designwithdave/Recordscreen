import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { ArrowLeft01Icon, Download01Icon, PlayIcon, PauseIcon, RepeatIcon, Share01Icon, SparklesIcon, MagicWand01Icon, Scissor01Icon, ComputerIcon, HardDriveIcon, Clock02Icon, VolumeHighIcon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type RecordingPreviewScreenProps = {
  recordedVideoUrl: string | null;
  duration: string;
  fileSize: string;
  sourceLabel?: string;
  audioLabel?: string;
  resolutionLabel?: string;
  onReRecord: () => void;
  onEdit: () => void;
  onExport: () => void;
  onShare: () => void;
};

function formatClock(value: number): string {
  const safe = Math.max(0, Math.floor(value));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export default function RecordingPreviewScreen({
  recordedVideoUrl,
  duration,
  fileSize,
  sourceLabel = "Entire Screen",
  audioLabel = "Microphone + system audio",
  resolutionLabel = "1920 × 1080",
  onReRecord,
  onEdit,
  onExport,
  onShare,
}: RecordingPreviewScreenProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(100);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !recordedVideoUrl) return;

    const onLoaded = () => {
      const nextDuration = Number.isFinite(video.duration) ? video.duration : 0;
      setDurationSeconds(nextDuration);
      setTrimEnd(nextDuration);
    };
    const onTimeUpdate = () => {
      setCurrentTime(video.currentTime);
    };
    const onEnded = () => setIsPlaying(false);

    video.addEventListener("loadedmetadata", onLoaded);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("ended", onEnded);

    return () => {
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("ended", onEnded);
    };
  }, [recordedVideoUrl]);

  const progress = durationSeconds > 0 ? (currentTime / durationSeconds) * 100 : 0;
  const trimWindow = useMemo(() => {
    const start = Math.min(trimStart, trimEnd);
    const end = Math.max(trimStart, trimEnd);
    return { start, end };
  }, [trimEnd, trimStart]);

  const detailCards: Array<[string, string, React.ComponentType<{ className?: string }>]> = [
    ["Duration", duration, Clock02Icon],
    ["Size", fileSize, HardDriveIcon],
    ["Source", sourceLabel, ComputerIcon],
    ["Audio", audioLabel, VolumeHighIcon],
  ];

  return (
    <div
      className="min-h-screen w-full overflow-hidden bg-background text-foreground"
    >
      <div className="mx-auto flex min-h-screen w-full max-w-[1600px] flex-col gap-6 px-5 py-6 lg:px-8">
        <motion.header
          initial={{ opacity: 0, y: -14 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col gap-4 rounded-lg border border-border bg-card px-5 py-4 shadow-[var(--shadow-sm)] md:flex-row md:items-center md:justify-between"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
              <SparklesIcon className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Recording ready
              </p>
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                Review before editing
              </h1>
              <p className="text-sm text-muted-foreground">
                Confirm the capture, audio, cursor movement, and timing before opening the editor.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {detailCards.map(([label, value, Icon]) => (
              <div key={label} className="rounded-lg border border-border bg-secondary px-3 py-2.5">
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.14em] text-muted-foreground font-semibold">
                  <Icon className="h-3 w-3" />
                  {label}
                </div>
                <div className="mt-1 truncate text-sm font-medium text-foreground">{value}</div>
              </div>
            ))}
          </div>
        </motion.header>

        <div className="grid flex-1 gap-6 xl:grid-cols-[minmax(0,1.35fr)_340px]">
          <motion.section
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 }}
            className="flex min-h-0 flex-col gap-4 rounded-lg border border-border bg-card p-4 shadow-[var(--shadow-md)]"
          >
            <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-border bg-background">
              {recordedVideoUrl ? (
                <video
                  ref={videoRef}
                  src={recordedVideoUrl}
                  className="h-full w-full object-contain"
                  onClick={() => {
                    const video = videoRef.current;
                    if (!video) return;
                    if (isPlaying) {
                      video.pause();
                      setIsPlaying(false);
                    } else {
                      void video.play();
                      setIsPlaying(true);
                    }
                  }}
                />
              ) : (
                <div className="flex h-full min-h-[420px] items-center justify-center text-sm text-foreground/40">
                  No preview available
                </div>
              )}

              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
              <div className="absolute left-4 top-4 rounded-lg border border-border bg-card/90 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-foreground/80">
                Preview first
              </div>

              {recordedVideoUrl && (
                <button
                  type="button"
                  className="absolute inset-0 flex items-center justify-center"
                  onClick={() => {
                    const video = videoRef.current;
                    if (!video) return;
                    if (isPlaying) {
                      video.pause();
                      setIsPlaying(false);
                    } else {
                      void video.play();
                      setIsPlaying(true);
                    }
                  }}
                >
                  <div
                    className={cn(
                      "flex h-18 w-18 items-center justify-center rounded-full border border-border/30 bg-card/80 text-foreground shadow-xl backdrop-blur-md transition-transform",
                      isPlaying && "opacity-0"
                    )}
                  >
                    <PlayIcon className="ml-1 h-7 w-7 fill-current" />
                  </div>
                </button>
              )}
            </div>

            <div className="rounded-lg border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
                <span className="font-semibold uppercase tracking-[0.24em]">Timeline</span>
                <span className="font-mono tabular-nums">{formatClock(currentTime)} / {formatClock(durationSeconds)}</span>
              </div>
              <div className="mt-3 h-2 rounded-full bg-secondary">
                <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(durationSeconds, 0.001)}
                step={0.01}
                value={currentTime}
                onChange={(event) => {
                  const nextTime = Number(event.target.value);
                  const video = videoRef.current;
                  if (!video) return;
                  video.currentTime = nextTime;
                  setCurrentTime(nextTime);
                }}
                className="mt-3 w-full accent-primary"
              />

              <div className="mt-4 grid gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-border bg-card p-3">
                  <div className="flex items-center justify-between text-xs uppercase tracking-[0.14em] text-muted-foreground font-semibold">
                    <span>Trim start</span>
                    <span className="font-mono tabular-nums">{formatClock(trimWindow.start)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(durationSeconds, 0.001)}
                    step={0.01}
                    value={trimStart}
                    onChange={(event) => setTrimStart(Number(event.target.value))}
                    className="mt-3 w-full accent-primary"
                  />
                </div>
                <div className="rounded-lg border border-border bg-card p-3">
                  <div className="flex items-center justify-between text-xs uppercase tracking-[0.14em] text-muted-foreground font-semibold">
                    <span>Trim end</span>
                    <span className="font-mono tabular-nums">{formatClock(trimWindow.end)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(durationSeconds, 0.001)}
                    step={0.01}
                    value={trimEnd}
                    onChange={(event) => setTrimEnd(Number(event.target.value))}
                    className="mt-3 w-full accent-primary"
                  />
                </div>
              </div>
            </div>
          </motion.section>

          <motion.aside
            initial={{ opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.08 }}
            className="flex min-h-0 flex-col gap-4 rounded-lg border border-border bg-card p-4 shadow-[var(--shadow-md)]"
          >
            <div className="rounded-lg border border-border bg-secondary p-4">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Recording Details</h2>
              <div className="mt-3 space-y-2 text-sm text-foreground">
                <DetailRow label="Duration" value={duration} />
                <DetailRow label="Resolution" value={resolutionLabel} />
                <DetailRow label="File size" value={fileSize} />
                <DetailRow label="Audio sources" value={audioLabel} />
                <DetailRow label="Source" value={sourceLabel} />
              </div>
            </div>

            <div className="rounded-lg border border-border bg-secondary p-4">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Next step</h3>
              <p className="mt-2 text-sm leading-relaxed text-foreground/70">
                Verify the capture first. If the recording is good, move into editing. If not, re-record now.
              </p>
            </div>

            <div className="mt-auto grid gap-3">
              <Button variant="outline" className="justify-start gap-2" onClick={onReRecord}>
                <RepeatIcon className="h-4 w-4" />
                Re-record
              </Button>
              <Button className="justify-start gap-2 bg-primary text-primary-foreground hover:bg-primary/90" onClick={onEdit}>
                <MagicWand01Icon className="h-4 w-4" />
                Edit
              </Button>
              <Button variant="secondary" className="justify-start gap-2" onClick={onExport}>
                <Download01Icon className="h-4 w-4" />
                Export
              </Button>
              <Button variant="ghost" className="justify-start gap-2 text-foreground/70 hover:bg-secondary hover:text-foreground" onClick={onShare}>
                <Share01Icon className="h-4 w-4" />
                Share
              </Button>
            </div>

            <div className="flex items-center gap-3 rounded-lg border border-primary/20 bg-primary/5 px-4 py-3 text-xs text-foreground/80">
              <Scissor01Icon className="h-4 w-4 text-primary shrink-0" />
              Trim changes are preview-only here and can be refined in the editor.
            </div>
          </motion.aside>
        </div>

        <div className="flex justify-start pb-2">
          <Button variant="ghost" className="gap-2 text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={onReRecord}>
            <ArrowLeft01Icon className="h-4 w-4" />
            Back to recorder
          </Button>
        </div>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-card px-3 py-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="truncate text-xs font-medium text-foreground">{value}</span>
    </div>
  );
}
