import type { TimelineClip as TimelineClipModel } from "@/lib/timelineState";

export interface TimelineOverviewProps { clips?: TimelineClipModel[]; duration?: number; currentTime?: number; onSeek?: (time: number) => void; }

export function TimelineOverview({ clips = [], duration = 1, currentTime = 0, onSeek }: TimelineOverviewProps) {
  return <div className="relative h-8 overflow-hidden rounded border border-zinc-800/70 bg-zinc-900" onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); onSeek?.(((event.clientX - rect.left) / rect.width) * duration); }} aria-label="Timeline overview">
    {clips.map((clip) => <span key={clip.id} className="absolute inset-y-1 rounded-sm bg-cyan-500/40" style={{ left: `${(clip.start / duration) * 100}%`, width: `${((clip.end - clip.start) / duration) * 100}%` }} />)}
    <span className="absolute inset-y-0 w-px bg-cyan-300" style={{ left: `${(currentTime / duration) * 100}%` }} aria-hidden="true" />
  </div>;
}

export default TimelineOverview;
