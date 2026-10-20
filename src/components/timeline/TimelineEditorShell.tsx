import type { ReactNode } from "react";

export function TimelineEditorShell({
  toolbar,
  overview,
  tracks,
}: {
  toolbar: ReactNode;
  overview: ReactNode;
  tracks: ReactNode;
}) {
  return (
    <section
      className="timeline-shell overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 text-zinc-100 shadow-2xl shadow-black/20"
      aria-label="Timeline editor"
    >
      <div className="border-b border-zinc-800 bg-zinc-900/80 transition-all duration-200">
        {toolbar}
      </div>
      <div className="border-b border-zinc-800 bg-zinc-950/90 px-3 py-2 transition-all duration-200">
        {overview}
      </div>
      <div className="min-h-0 bg-zinc-950 transition-all duration-200">
        {tracks}
      </div>
    </section>
  );
}

export function TimelineEmptyState({
  title = "Your timeline is ready",
  description = "Drop a recording here to start shaping your story.",
}: {
  title?: string;
  description?: string;
}) {
  return (
    <div className="mx-3 my-4 flex min-h-28 flex-col items-center justify-center rounded-xl border border-dashed border-zinc-800 bg-zinc-900/40 px-6 py-5 text-center transition-all duration-200">
      <svg className="mb-2 h-7 w-7 text-zinc-600" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M4 7.5h16M4 12h10M4 16.5h7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M17 14v6m-3-3h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      <strong className="text-xs font-semibold text-zinc-300">{title}</strong>
      <span className="mt-1 max-w-xs text-[11px] leading-relaxed text-zinc-500">{description}</span>
    </div>
  );
}
