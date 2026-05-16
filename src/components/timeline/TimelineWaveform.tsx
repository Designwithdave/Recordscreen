import { useEffect, useRef } from "react";
import WaveSurfer from "wavesurfer.js";

interface TimelineWaveformProps {
  waveform: number[];
  duration: number;
  width: number;
  height: number;
  currentTime: number;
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

    const wavesurfer = WaveSurfer.create({
      container,
      peaks: [waveform],
      duration,
      width,
      height,
      fillParent: false,
      minPxPerSec: width / duration,
      normalize: false,
      interact: false,
      dragToSeek: false,
      autoScroll: false,
      hideScrollbar: true,
      cursorWidth: 0,
      barWidth: 2,
      barGap: 1,
      barRadius: 999,
      waveColor: "rgba(59, 130, 246, 0.7)",
      progressColor: "rgba(34, 197, 94, 0.95)",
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
        inset: 0,
        width: `${width}px`,
        height: `${height}px`,
        pointerEvents: "none",
      }}
    />
  );
}
