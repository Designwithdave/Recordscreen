import { Maximize2, Minus, Plus, Magnet } from "lucide-react";

export interface TimelineToolbarProps { zoom?: number; snapLabel?: string; onZoomIn?: () => void; onZoomOut?: () => void; onFit?: () => void; onToggleSnap?: () => void; }

export function TimelineToolbar({ zoom = 100, snapLabel = "Snap", onZoomIn, onZoomOut, onFit, onToggleSnap }: TimelineToolbarProps) {
  return <div className="flex h-9 items-center justify-between gap-3">
    <div className="flex items-center gap-2"><button type="button" onClick={onToggleSnap} className="flex items-center gap-1.5 rounded border border-zinc-800 px-2 py-1 text-[10px] font-medium text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"><Magnet size={12} />{snapLabel}</button></div>
    <div className="flex items-center gap-1 text-zinc-500"><button type="button" onClick={onZoomOut} className="rounded p-1.5 hover:bg-zinc-800 hover:text-zinc-200" aria-label="Zoom out"><Minus size={13} /></button><span className="min-w-10 text-center font-mono text-[10px] tabular-nums">{Math.round(zoom)}%</span><button type="button" onClick={onZoomIn} className="rounded p-1.5 hover:bg-zinc-800 hover:text-zinc-200" aria-label="Zoom in"><Plus size={13} /></button><button type="button" onClick={onFit} className="ml-1 rounded p-1.5 hover:bg-zinc-800 hover:text-zinc-200" aria-label="Fit timeline"><Maximize2 size={13} /></button></div>
  </div>;
}

export default TimelineToolbar;
