import type { TimelineClip as TimelineClipModel } from "@/lib/timelineState";
import { TimelineClip } from "./TimelineClip";

export interface TrackCanvasRow { id: string; label: string; clips: TimelineClipModel[]; }
export interface TimelineMarkerTick { id: string; time: number; color?: string; label?: string; }
export function TrackCanvas({ rows = [], markers = [], duration = 1, scale = 80, selectedClipId, onSelectClip }: { rows?: TrackCanvasRow[]; markers?: TimelineMarkerTick[]; duration?: number; scale?: number; selectedClipId?: string | null; onSelectClip?: (id: string) => void }) {
  return <div className="min-h-full bg-zinc-900">{rows.map((row) => <div key={row.id} className="relative box-border h-[64px] min-h-[64px] min-w-full shrink-0 border-b border-zinc-800/50" style={{ width: duration * scale }}><div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,transparent_0,transparent_calc(100%_-_1px),rgba(63,63,70,0.5)_100%)] bg-[length:80px_100%]" />{row.clips.map((clip) => <TimelineClip key={clip.id} clip={clip} left={clip.start * scale} width={(clip.end - clip.start) * scale} selected={selectedClipId === clip.id} onPointerDown={() => onSelectClip?.(clip.id)} />)}{markers.map((marker, index) => <button key={`${row.id}-${marker.id}`} type="button" title={marker.label} aria-label={marker.label ?? `Marker at ${marker.time} seconds`} className="absolute top-1 h-2 w-px rounded-full opacity-80" style={{ left: marker.time * scale, backgroundColor: marker.color ?? "#f59e0b", top: `${6 + (index % 3) * 4}px` }} />)}</div>)}</div>;
}
export default TrackCanvas;
