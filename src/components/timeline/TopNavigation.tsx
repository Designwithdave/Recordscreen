import { NextIcon, PauseIcon, PlayIcon, PreviousIcon } from "hugeicons-react";

export interface TopNavigationProps {
  isPlaying?: boolean;
  currentTime?: string;
  duration?: string;
  onTogglePlay?: () => void;
  onSeekStart?: () => void;
  onSeekEnd?: () => void;
}

export function TopNavigation({
  isPlaying = false,
  currentTime = "00:00:00",
  duration = "00:00:00",
  onTogglePlay,
  onSeekStart,
  onSeekEnd,
}: TopNavigationProps) {
  return (
    <header className="flex h-14 items-center justify-between border-b border-zinc-800 bg-zinc-950 px-4">
      <div className="flex items-center gap-3">
        <span className="h-2 w-2 rounded-full bg-cyan-400" aria-hidden="true" />
        <span className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-300">Timeline</span>
        <span className="text-xs text-zinc-600">/</span>
        <span className="text-xs text-zinc-500">Sequence</span>
      </div>
      <div className="flex items-center gap-2 font-mono text-xs tabular-nums text-zinc-400">
        <button type="button" className="rounded p-1.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200" onClick={onSeekStart} aria-label="Go to beginning"><PreviousIcon size={14} /></button>
        <button type="button" className="rounded-md bg-zinc-800 p-2 text-zinc-100 transition-colors hover:bg-zinc-700" onClick={onTogglePlay} aria-label={isPlaying ? "Pause" : "Play"}>{isPlaying ? <PauseIcon size={14} /> : <PlayIcon size={14} />}</button>
        <button type="button" className="rounded p-1.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200" onClick={onSeekEnd} aria-label="Go to end"><NextIcon size={14} /></button>
        <span className="ml-2 text-zinc-200">{currentTime}</span><span className="text-zinc-600">/</span><span>{duration}</span>
      </div>
    </header>
  );
}

export default TopNavigation;
