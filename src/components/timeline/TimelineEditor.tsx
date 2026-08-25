import type { TimelineClip as TimelineClipModel } from "@/lib/timelineState";
import { TopNavigation } from "./TopNavigation";
import { TimelineToolbar } from "./TimelineToolbar";
import { TimelineOverview } from "./TimelineOverview";
import { TrackSidebar, type TrackSidebarItem } from "./TrackSidebar";
import { TrackCanvas, type TrackCanvasRow, type TimelineMarkerTick } from "./TrackCanvas";

export interface TimelineEditorProps { tracks?: TrackSidebarItem[]; rows?: TrackCanvasRow[]; clips?: TimelineClipModel[]; markers?: TimelineMarkerTick[]; duration?: number; currentTime?: number; zoom?: number; isPlaying?: boolean; }
export function TimelineEditor({ tracks = [], rows = [], clips = [], markers = [], duration = 1, currentTime = 0, zoom = 100, isPlaying = false }: TimelineEditorProps) {
  const canvasRows = rows.length ? rows : tracks.map((track) => ({ id: track.id, label: track.label, clips: [] }));
  return <div className="flex h-full w-full flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900 font-sans text-zinc-300"><TopNavigation isPlaying={isPlaying} /><div className="border-b border-zinc-800 bg-zinc-950 px-4 py-2"><TimelineToolbar zoom={zoom} /><TimelineOverview clips={clips} duration={duration} currentTime={currentTime} /></div><div className="flex flex-1 overflow-hidden"><div className="z-10 w-64 flex-shrink-0 border-r border-zinc-800 bg-zinc-950 shadow-[2px_0_10px_rgba(0,0,0,0.5)]"><TrackSidebar tracks={tracks} /></div><div className="relative flex-1 overflow-x-auto"><TrackCanvas rows={canvasRows} markers={markers} duration={duration} scale={80 * (zoom / 100)} /></div></div></div>;
}
export default TimelineEditor;
