import { Mic01Icon, SquareLock01Icon, VolumeHighIcon, VolumeMute01Icon } from "hugeicons-react";

export interface TrackSidebarItem { id: string; label: string; muted?: boolean; locked?: boolean; }
export function TrackSidebar({ tracks = [], onToggleMute }: { tracks?: TrackSidebarItem[]; onToggleMute?: (id: string) => void }) {
  return <div className="flex min-h-full flex-col bg-zinc-950">{tracks.map((track) => <div key={track.id} className="box-border flex h-[64px] shrink-0 items-center justify-between border-b border-zinc-800 px-4"><span className="min-w-0 truncate text-xs font-medium capitalize text-zinc-300">{track.label}</span><div className="ml-3 flex shrink-0 items-center gap-1 text-zinc-600"><button type="button" onClick={() => onToggleMute?.(track.id)} className="rounded p-1.5 hover:bg-zinc-800 hover:text-zinc-200" aria-label={`${track.muted ? "Unmute" : "Mute"} ${track.label}`}>{track.muted ? <VolumeMute01Icon size={13} /> : <VolumeHighIcon size={13} />}</button><button type="button" className="rounded p-1.5 hover:bg-zinc-800 hover:text-zinc-200" aria-label={`Lock ${track.label}`}><SquareLock01Icon size={13} /></button><Mic01Icon size={12} aria-hidden="true" /></div></div>)}</div>;
}
export default TrackSidebar;
