import { useEffect, useRef } from "react";
import WaveSurfer from "wavesurfer.js";
import Hover from "wavesurfer.js/dist/plugins/hover.esm.js";
import Regions from "wavesurfer.js/dist/plugins/regions.esm.js";

interface TimelineWaveformProps {
  waveform: number[];
  duration: number;
  width: number;
  height: number;
  currentTime: number;
}

const SILENCE_THRESHOLD = 0.01;
const MIN_SILENCE_DURATION = 0.1;
const MERGE_DURATION = 0.2;

function computeNonSilentRegions(
  peaks: number[],
  duration: number
): { start: number; end: number }[] {
  const scale = duration / peaks.length;

  // Find silent regions
  const silentRegions: { start: number; end: number }[] = [];
  let startIdx = 0;
  let isSilent = false;
  for (let i = 0; i < peaks.length; i++) {
    if (peaks[i] < SILENCE_THRESHOLD) {
      if (!isSilent) {
        startIdx = i;
        isSilent = true;
      }
    } else if (isSilent) {
      isSilent = false;
      if (scale * (i - startIdx) > MIN_SILENCE_DURATION) {
        silentRegions.push({
          start: scale * startIdx,
          end: scale * i,
        });
      }
    }
  }

  // Merge close silent regions
  const mergedSilent: typeof silentRegions = [];
  let lastRegion: (typeof silentRegions)[number] | null = null;
  for (const r of silentRegions) {
    if (lastRegion && r.start - lastRegion.end < MERGE_DURATION) {
      lastRegion.end = r.end;
    } else {
      lastRegion = { ...r };
      mergedSilent.push(lastRegion);
    }
  }

  // Invert to get non-silent regions
  const regions: typeof silentRegions = [];
  let lastEnd = 0;
  for (const r of mergedSilent) {
    if (r.start > lastEnd) {
      regions.push({ start: lastEnd, end: r.start });
    }
    lastEnd = r.end;
  }
  if (lastEnd < duration) {
    regions.push({ start: lastEnd, end: duration });
  }

  return regions;
}

export default function TimelineWaveform({
  waveform,
  duration,
  width,
  height,
  currentTime,
}: TimelineWaveformProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wavesurferRef = useRef<WaveSurfer | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (wavesurferRef.current) {
      wavesurferRef.current.destroy();
      wavesurferRef.current = null;
    }

    if (waveform.length === 0 || duration <= 0 || width <= 0) return;

    const tokens = getComputedStyle(container);
    const tokenColor = (name: string) => tokens.getPropertyValue(name).trim();

    const wavesurfer = WaveSurfer.create({
      container,
      peaks: [waveform],
      duration,
      width,
      height,
      fillParent: false,
      minPxPerSec: width / duration,
      normalize: true,
      interact: false,
      dragToSeek: false,
      autoScroll: false,
      hideScrollbar: true,
      cursorWidth: 0,
      barWidth: 2,
      barGap: 1,
      barRadius: 999,
      waveColor: tokenColor("--ok-text"),
      progressColor: tokenColor("--ok"),
      plugins: [
        Hover.create({
          lineColor: tokenColor("--line-strong"),
          lineWidth: 1,
          labelBackground: tokenColor("--scrim"),
          labelColor: tokenColor("--knob"),
          labelSize: "11px",
          labelPreferLeft: false,
        }),
      ],
    });

    const wsRegions = wavesurfer.registerPlugin(Regions.create());
    const nonSilentRegions = computeNonSilentRegions(waveform, duration);
    nonSilentRegions.forEach((region) => {
      wsRegions.addRegion({
        start: region.start,
        end: region.end,
        color: `color-mix(in srgb, ${tokenColor("--ok")} 8%, transparent)`,
        drag: false,
        resize: false,
      });
    });

    wavesurfer.setTime(Math.max(0, Math.min(currentTime, duration)));
    wavesurferRef.current = wavesurfer;

    return () => {
      wavesurfer.destroy();
      wavesurferRef.current = null;
    };
  }, [duration, height, waveform, width]);

  useEffect(() => {
    if (!wavesurferRef.current || duration <= 0) return;
    wavesurferRef.current.setTime(Math.max(0, Math.min(currentTime, duration)));
  }, [currentTime, duration]);

  return (
    <div
      ref={containerRef}
      className="nle-waveform"
      style={{
        position: "absolute",
        top: "50%",
        left: 0,
        width: `${width}px`,
        height: `${height}px`,
        transform: "translateY(-50%)",
      }}
    />
  );
}
