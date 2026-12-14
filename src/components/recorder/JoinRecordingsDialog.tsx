import { useEffect, useState } from "react";
import { ArrowDown01Icon, ArrowUp01Icon, FolderOpenIcon, GitMergeIcon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export interface JoinCandidate {
  id: string;
  name: string;
  duration: number;
  /** False when the recording's files aren't known (can't be joined). */
  available: boolean;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Pick recordings (this project's tabs, plus any added from other projects),
 * put them in order, and join them end to end into one new recording.
 */
export default function JoinRecordingsDialog({
  open,
  onOpenChange,
  candidates,
  initialSelection,
  busy,
  progress,
  error,
  onAddFromProject,
  onJoin,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidates: JoinCandidate[];
  initialSelection: string[];
  busy: boolean;
  progress: number;
  error: string | null;
  onAddFromProject: () => Promise<string[]>;
  onJoin: (orderedIds: string[]) => void;
}) {
  const [order, setOrder] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Keep the list in sync with the project, preserving the user's order.
  useEffect(() => {
    setOrder((prev) => {
      const ids = candidates.map((c) => c.id);
      const kept = prev.filter((id) => ids.includes(id));
      return [...kept, ...ids.filter((id) => !kept.includes(id))];
    });
  }, [candidates]);

  useEffect(() => {
    if (open) setSelected(new Set(initialSelection));
    // Reset the selection each time the dialog opens.
  }, [open]);

  const byId = new Map(candidates.map((c) => [c.id, c]));
  const move = (id: string, delta: number) =>
    setOrder((prev) => {
      const i = prev.indexOf(id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const chosen = order.filter((id) => selected.has(id));
  const total = chosen.reduce((sum, id) => sum + (byId.get(id)?.duration ?? 0), 0);

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent
        className="max-w-lg"
        style={{ background: "var(--panel-bg)", borderColor: "var(--border-color)" }}
      >
        <DialogHeader>
          <DialogTitle>Join recordings</DialogTitle>
          <DialogDescription>
            Plays the selected recordings one after another as a new recording. Each keeps its
            own trims, zooms and cursor. The originals aren’t changed.
          </DialogDescription>
        </DialogHeader>

        <ol className="max-h-80 space-y-1 overflow-y-auto" aria-label="Recordings to join, in order">
          {order.map((id, index) => {
            const c = byId.get(id);
            if (!c) return null;
            const isOn = selected.has(id);
            return (
              <li
                key={id}
                className={cn(
                  "flex items-center gap-2 rounded-lg border px-2.5 py-2 text-sm",
                  isOn ? "border-primary/30 bg-primary/[0.06]" : "border-border/40",
                  !c.available && "opacity-50"
                )}
              >
                <input
                  type="checkbox"
                  aria-label={`Include ${c.name}`}
                  checked={isOn}
                  disabled={!c.available || busy}
                  onChange={(e) =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.add(id);
                      else next.delete(id);
                      return next;
                    })
                  }
                />
                <span className="w-5 text-right font-mono text-xs text-text-3">
                  {isOn ? chosen.indexOf(id) + 1 : ""}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {c.name}
                  {!c.available && <span className="ml-1 text-xs text-text-3">(files not found)</span>}
                </span>
                <span className="font-mono text-xs text-text-3">{formatDuration(c.duration)}</span>
                <button
                  type="button"
                  aria-label={`Move ${c.name} up`}
                  className="rounded p-1 text-text-2 hover:bg-foreground/[0.06] disabled:opacity-30"
                  disabled={index === 0 || busy}
                  onClick={() => move(id, -1)}
                >
                  <ArrowUp01Icon className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${c.name} down`}
                  className="rounded p-1 text-text-2 hover:bg-foreground/[0.06] disabled:opacity-30"
                  disabled={index === order.length - 1 || busy}
                  onClick={() => move(id, 1)}
                >
                  <ArrowDown01Icon className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ol>

        <button
          type="button"
          className="inline-flex items-center gap-1.5 self-start text-xs text-text-2 hover:text-text disabled:opacity-50"
          disabled={busy}
          onClick={async () => {
            const added = await onAddFromProject();
            if (added.length) setSelected((prev) => new Set([...prev, ...added]));
          }}
        >
          <FolderOpenIcon className="h-3.5 w-3.5" />
          Add recordings from another project…
        </button>

        {busy && (
          <div className="space-y-1">
            <div className="h-1.5 overflow-hidden rounded-full bg-foreground/[0.08]">
              <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <p className="text-xs text-text-3">Joining… {Math.round(progress * 100)}%</p>
          </div>
        )}
        {error && <p className="text-xs text-red-500">{error}</p>}

        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy || chosen.length < 2} onClick={() => onJoin(chosen)}>
            <GitMergeIcon className="mr-1.5 h-4 w-4" />
            {chosen.length < 2 ? "Pick 2 or more" : `Join ${chosen.length} · ${formatDuration(total)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
