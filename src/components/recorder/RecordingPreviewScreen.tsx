import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  ArrowLeft01Icon,
  Camera01Icon,
  CheckmarkCircle02Icon,
  ComputerIcon,
  Download01Icon,
  HardDriveIcon,
  MagicWand01Icon,
  PauseIcon,
  PlayIcon,
  RepeatIcon,
  Scissor01Icon,
  VolumeHighIcon,
  ZoomInAreaIcon,
} from "hugeicons-react";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import "./recording-preview-screen.css";

type RecordingPreviewScreenProps = {
  recordedVideoUrl: string | null;
  duration: string;
  fileSize: string;
  sourceLabel?: string;
  audioLabel?: string;
  resolutionLabel?: string;
  formatLabel?: string;
  zoomKeyframes?: ZoomKeyframe[];
  onReRecord: () => void;
  onEdit: () => void;
  onExport: () => void;
  onShare: () => void;
};

type ReviewCheck = {
  title: string;
  description: string;
};

const reviewChecks: ReviewCheck[] = [
  { title: "Audio is clear", description: "No clipping or dropouts" },
  { title: "Cursor moves as expected", description: "Clicks and pauses look right" },
  { title: "Timing looks right", description: "Start and end are trimmed" },
];

function parseDuration(value: string): number {
  const parts = value.split(":").map(Number);
  if (!parts.length || parts.some((part) => !Number.isFinite(part))) return 0;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function formatPreciseTime(value: number): string {
  const safe = Math.max(0, value);
  const minutes = Math.floor(safe / 60);
  const seconds = (safe % 60).toFixed(1).padStart(4, "0");
  return `${minutes}:${seconds}`;
}

function formatTick(value: number): string {
  if (value < 60) return `${Math.round(value)}s`;
  const minutes = Math.floor(value / 60);
  const seconds = Math.round(value % 60);
  return seconds ? `${minutes}:${seconds.toString().padStart(2, "0")}` : `${minutes}m`;
}

export default function RecordingPreviewScreen({
  recordedVideoUrl,
  duration,
  fileSize,
  sourceLabel = "Entire screen",
  audioLabel = "Microphone",
  resolutionLabel = "1920 × 1080",
  formatLabel,
  zoomKeyframes = [],
  onReRecord,
  onEdit,
  onExport,
}: RecordingPreviewScreenProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [checkedItems, setCheckedItems] = useState([true, false, false]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !recordedVideoUrl) return;

    const onLoaded = () => {
      const nextDuration = Number.isFinite(video.duration) ? video.duration : 0;
      setDurationSeconds(nextDuration);
      setTrimStart(0);
      setTrimEnd(nextDuration);
    };
    const onTimeUpdate = () => setCurrentTime(video.currentTime);
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);

    video.addEventListener("loadedmetadata", onLoaded);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    if (video.readyState >= 1) onLoaded();

    return () => {
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
    };
  }, [recordedVideoUrl]);

  const totalDuration = durationSeconds || parseDuration(duration);
  const safeDuration = Math.max(totalDuration, 0.001);
  const trimWindow = useMemo(() => ({
    start: Math.min(trimStart, trimEnd),
    end: Math.max(trimStart, trimEnd),
  }), [trimEnd, trimStart]);
  const progress = Math.min(100, (currentTime / safeDuration) * 100);
  const trimStartPercent = Math.min(100, (trimWindow.start / safeDuration) * 100);
  const trimEndPercent = Math.min(100, (trimWindow.end / safeDuration) * 100);
  const keptDuration = Math.max(0, trimWindow.end - trimWindow.start);
  const hasTrim = trimWindow.start > 0.01 || trimWindow.end < totalDuration - 0.01;
  const ticks = useMemo(() => {
    const intervalCount = 6;
    return Array.from({ length: intervalCount + 1 }, (_, index) => {
      const time = totalDuration * (index / intervalCount);
      return { time, position: index * (100 / intervalCount) };
    });
  }, [totalDuration]);
  const zoomEvents = useMemo(() => {
    const frames = [...zoomKeyframes].sort((a, b) => a.time - b.time);
    return frames.flatMap((frame) => {
      if (frame.source === "initial" || frame.source === "return" || frame.scale <= 1.01) return [];
      const endFrame = frames.find((candidate) => candidate.source === "return" && candidate.time > frame.time);
      const end = Math.min(totalDuration, endFrame?.time ?? frame.time + Math.max(frame.duration, 0.5));
      if (end <= frame.time) return [];
      return [{
        start: Math.max(0, frame.time),
        end,
        scale: frame.scale,
        label: frame.label || frame.source,
      }];
    });
  }, [totalDuration, zoomKeyframes]);
  const hasAudio = audioLabel.trim().toLowerCase() !== "no audio";
  const completedChecks = checkedItems.filter(Boolean).length;
  const previewResolutionLabel = resolutionLabel
    .replace(/\s*×\s*/g, "×")
    .replace(" @ ", " · ");

  const togglePlayback = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => setIsPlaying(false));
    } else {
      video.pause();
    }
  };

  const seekTo = (time: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = time;
    setCurrentTime(time);
  };

  const resetTrim = () => {
    setTrimStart(0);
    setTrimEnd(totalDuration);
  };

  return (
    <div className="review-screen">
      <header className="review-header">
        <div className="review-header-title">
          <button type="button" className="review-recorder-link" onClick={onReRecord}>
            <ArrowLeft01Icon aria-hidden="true" />
            <span>Recorder</span>
          </button>
          <span className="review-header-divider" aria-hidden="true" />
          <div className="review-heading-copy">
            <h1>Review recording</h1>
            <p>Check audio, cursor and timing before you edit.</p>
          </div>
        </div>

        <div className="review-header-spacer" aria-hidden="true" />
        <div className="review-header-actions">
          <button type="button" className="review-secondary-button" onClick={onReRecord}>
            <RepeatIcon aria-hidden="true" />
            Re-record
          </button>
          <button type="button" className="review-secondary-button" onClick={onExport}>
            <Download01Icon aria-hidden="true" />
            Export
          </button>
          <button type="button" className="review-primary-button" onClick={onEdit}>
            <MagicWand01Icon aria-hidden="true" />
            Edit recording
          </button>
        </div>
      </header>

      <main className="review-main">
        <section className="review-workspace" aria-label="Recording preview and timeline">
          <div className="review-preview-stage">
            <div className="review-stage-label">Preview</div>
            <div className="review-resolution-chip">{previewResolutionLabel}</div>

            <div className="review-video-frame">
              {recordedVideoUrl ? (
                <>
                  <video
                    ref={videoRef}
                    src={recordedVideoUrl}
                    className="review-video"
                    playsInline
                    onClick={togglePlayback}
                    onEnded={() => setIsPlaying(false)}
                  />
                  <button
                    type="button"
                    className={`review-play-overlay${isPlaying ? " is-playing" : ""}`}
                    onClick={togglePlayback}
                    aria-label={isPlaying ? "Pause recording preview" : "Play recording preview"}
                  >
                    {isPlaying ? <PauseIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
                  </button>
                </>
              ) : (
                <div className="review-video-empty">No preview available</div>
              )}
            </div>
          </div>

          <section className="review-timeline" aria-label="Playback and trim controls">
            <div className="review-timeline-toolbar">
              <div className="review-playback-controls">
                <button
                  type="button"
                  className="review-play-button"
                  onClick={togglePlayback}
                  disabled={!recordedVideoUrl}
                  aria-label={isPlaying ? "Pause recording" : "Play recording"}
                >
                  {isPlaying ? <PauseIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
                </button>
                <span className="review-time-readout">
                  <strong>{formatPreciseTime(currentTime)}</strong>
                  <span>/</span>
                  <span>{formatPreciseTime(totalDuration)}</span>
                </span>
              </div>

              <div className="review-timeline-actions">
                <span className="review-trim-summary">
                  <Scissor01Icon aria-hidden="true" />
                  <strong>{formatPreciseTime(trimWindow.start)} – {formatPreciseTime(trimWindow.end)}</strong>
                  <span>· {keptDuration.toFixed(1)}s kept</span>
                </span>
                {hasTrim && (
                  <button type="button" className="review-reset-trim" onClick={resetTrim}>
                    Reset trim
                  </button>
                )}
              </div>
            </div>

            <div className="review-track-grid">
              <div className="review-track-labels" aria-hidden="true">
                <span className="review-label-ruler" />
                <span className="review-track-name"><ComputerIcon aria-hidden="true" /> Video</span>
                <span className="review-track-name"><ZoomInAreaIcon aria-hidden="true" /> Zoom</span>
                {hasAudio && <span className="review-track-name"><VolumeHighIcon aria-hidden="true" /> Audio</span>}
              </div>

              <div className="review-track-lanes">
                <div className="review-timeline-ruler">
                  <div className="review-ruler-marks" aria-hidden="true">
                    {ticks.map(({ time, position }) => (
                      <span key={position} style={{ left: `${position}%` }}>{formatTick(time)}</span>
                    ))}
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={safeDuration}
                    step={0.01}
                    value={Math.min(currentTime, safeDuration)}
                    style={{ "--review-progress": `${progress}%` } as CSSProperties}
                    onChange={(event) => seekTo(Number(event.target.value))}
                    disabled={!recordedVideoUrl}
                    aria-label="Seek through recording"
                    className="review-ruler-scrubber"
                  />
                </div>

                <div
                  className="review-video-track"
                  style={{
                    "--trim-start": `${trimStartPercent}%`,
                    "--trim-end": `${trimEndPercent}%`,
                  } as CSSProperties}
                >
                  <div
                    className="review-trim-selection"
                    style={{ left: `${trimStartPercent}%`, width: `${Math.max(0, trimEndPercent - trimStartPercent)}%` }}
                  />
                  <input
                    type="range"
                    min={0}
                    max={safeDuration}
                    step={0.01}
                    value={Math.min(trimStart, safeDuration)}
                    onChange={(event) => setTrimStart(Number(event.target.value))}
                    disabled={!recordedVideoUrl}
                    aria-label="Trim start"
                    className="review-trim-handle review-trim-start"
                  />
                  <input
                    type="range"
                    min={0}
                    max={safeDuration}
                    step={0.01}
                    value={Math.min(trimEnd, safeDuration)}
                    onChange={(event) => setTrimEnd(Number(event.target.value))}
                    disabled={!recordedVideoUrl}
                    aria-label="Trim end"
                    className="review-trim-handle review-trim-end"
                  />
                </div>

                <div className="review-zoom-track" aria-label={`${zoomEvents.length} zoom events`}>
                  {zoomEvents.map((event, index) => {
                    const left = (event.start / safeDuration) * 100;
                    const width = Math.max(2, ((event.end - event.start) / safeDuration) * 100);
                    return (
                      <span
                        className="review-zoom-event"
                        key={`${event.start}-${index}`}
                        style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%` }}
                        title={`${event.label} · ${event.scale.toFixed(2)}×`}
                      >
                        {event.label} · {event.scale.toFixed(2)}×
                      </span>
                    );
                  })}
                </div>

                {hasAudio && (
                  <div className="review-audio-track" title={`Audio included in recording: ${audioLabel}`}>
                    <span>{audioLabel}</span>
                  </div>
                )}

                <div className="review-playhead-overlay" style={{ left: `${progress}%` }} aria-hidden="true" />
              </div>
            </div>

          </section>
        </section>

        <aside className="review-inspector" aria-label="Recording details and review checklist">
          <section className="review-info-card">
            <div className="review-recording-title">
              <span className="review-recording-icon"><Camera01Icon aria-hidden="true" /></span>
              <div>
                <h2>Screen recording</h2>
                <p>Saved locally{formatLabel ? ` · ${formatLabel}` : ""}</p>
              </div>
            </div>
            <dl className="review-details-list">
              <div><dt>Duration</dt><dd>{duration}</dd></div>
              <div><dt>Resolution</dt><dd>{resolutionLabel}</dd></div>
              <div><dt>File size</dt><dd>{fileSize}</dd></div>
              <div><dt>Audio</dt><dd>{audioLabel}</dd></div>
              <div><dt>Source</dt><dd>{sourceLabel}</dd></div>
            </dl>
          </section>

          <section className="review-checklist-card">
            <div className="review-checklist-heading">
              <h2>Before you edit</h2>
              <span>{completedChecks} of {reviewChecks.length}</span>
            </div>
            <div className="review-checklist-progress" aria-hidden="true">
              <span style={{ width: `${(completedChecks / reviewChecks.length) * 100}%` }} />
            </div>
            <div className="review-checklist-items">
              {reviewChecks.map((item, index) => (
                <button
                  type="button"
                  key={item.title}
                  className="review-check-item"
                  aria-pressed={checkedItems[index]}
                  onClick={() => setCheckedItems((current) => current.map((checked, itemIndex) => itemIndex === index ? !checked : checked))}
                >
                  <span className={`review-check-mark${checkedItems[index] ? " is-checked" : ""}`} aria-hidden="true">
                    {checkedItems[index] && <CheckmarkCircle02Icon />}
                  </span>
                  <span className="review-check-copy">
                    <strong>{item.title}</strong>
                    <span>{item.description}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <div className="review-note-card">
            <Scissor01Icon aria-hidden="true" />
            <p>Trims here are a preview. Fine-tune them in the editor.</p>
          </div>
        </aside>
      </main>
    </div>
  );
}
