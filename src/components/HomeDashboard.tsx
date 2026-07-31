import { useMemo } from "react";
import { motion } from "framer-motion";
import {
  RadioIcon,
  FolderOpenIcon,
  Film01Icon,
  Bug01Icon,
  UserMultiple02Icon,
  ArrowRight01Icon,
  Clock01Icon,
  FileVideoIcon,
} from "hugeicons-react";
import { cn } from "@/lib/utils";
import {
  readRecentProjects,
  formatRelativeTime,
  projectPathLabel,
  type RecentProjectFile,
} from "@/lib/recentProjects";

export interface QuickStartTemplate {
  id: string;
  label: string;
  description: string;
  icon: React.ElementType;
  accent: string;
  /** Which recording mode this template launches. */
  mode: "standard" | "developer";
}

const TEMPLATES: QuickStartTemplate[] = [
  {
    id: "youtube-tutorial",
    label: "YouTube Tutorial",
    description: "1080p screen + cursor zoom, tuned for teaching",
    icon: Film01Icon,
    accent: "text-red-400 border-red-500/25 bg-red-500/8 hover:border-red-400/40",
    mode: "standard",
  },
  {
    id: "bug-report",
    label: "Bug Report",
    description: "Capture repro steps, console, and network events",
    icon: Bug01Icon,
    accent: "text-lime-400 border-lime-500/25 bg-lime-500/8 hover:border-lime-400/40",
    mode: "developer",
  },
  {
    id: "meeting",
    label: "Meeting",
    description: "Screen + camera overlay for calls and standups",
    icon: UserMultiple02Icon,
    accent: "text-cyan-400 border-cyan-500/25 bg-cyan-500/8 hover:border-cyan-400/40",
    mode: "standard",
  },
];

interface HomeDashboardProps {
  onNewRecording: () => void;
  onOpenProject: () => void;
  onOpenRecentProject: (project: RecentProjectFile) => void;
  onSelectTemplate: (template: QuickStartTemplate) => void;
}

export default function HomeDashboard({
  onNewRecording,
  onOpenProject,
  onOpenRecentProject,
  onSelectTemplate,
}: HomeDashboardProps) {
  const recents = useMemo(() => readRecentProjects(), []);

  return (
    <div className="min-h-screen w-screen overflow-y-auto bg-background">
      <div className="mx-auto flex min-h-screen w-full max-w-4xl flex-col px-8 py-12">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="mb-10"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-lime-500 to-blue-600 shadow-lg shadow-lime-500/30">
              <RadioIcon className="h-6 w-6 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-foreground">Recordscreen</h1>
              <p className="text-sm text-foreground/50">Record, edit, and share polished screen captures.</p>
            </div>
          </div>
        </motion.div>

        {/* Primary CTAs */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.05 }}
          className="mb-10 grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <button
            onClick={onNewRecording}
            className="group flex items-center gap-4 rounded-2xl border border-lime-500/25 bg-gradient-to-br from-lime-500/12 to-blue-600/10 p-5 text-left transition-all hover:border-lime-400/45 hover:from-lime-500/18"
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-lime-500/15 text-lime-300">
              <RadioIcon className="h-6 w-6" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-base font-semibold text-foreground">New Recording</div>
              <div className="mt-0.5 text-xs text-foreground/50">Start a fresh screen capture</div>
            </div>
            <ArrowRight01Icon className="h-5 w-5 shrink-0 text-foreground/25 transition-transform group-hover:translate-x-0.5" />
          </button>

          <button
            onClick={onOpenProject}
            className="group flex items-center gap-4 rounded-2xl border border-border/12 bg-secondary p-5 text-left transition-all hover:border-border/25 hover:bg-secondary/80"
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-foreground/8 text-foreground/70">
              <FolderOpenIcon className="h-6 w-6" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-base font-semibold text-foreground">Open Project…</div>
              <div className="mt-0.5 text-xs text-foreground/50">Continue editing a saved .rec file</div>
            </div>
            <ArrowRight01Icon className="h-5 w-5 shrink-0 text-foreground/25 transition-transform group-hover:translate-x-0.5" />
          </button>
        </motion.div>

        {/* Quick-start templates */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.1 }}
          className="mb-10"
        >
          <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-foreground/40">
            Quick start
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {TEMPLATES.map((template) => (
              <button
                key={template.id}
                onClick={() => onSelectTemplate(template)}
                className={cn(
                  "group flex flex-col gap-2 rounded-2xl border p-4 text-left transition-all",
                  template.accent
                )}
              >
                <template.icon className="h-6 w-6" />
                <div className="text-sm font-semibold text-foreground">{template.label}</div>
                <div className="text-[11px] leading-relaxed text-foreground/50">{template.description}</div>
              </button>
            ))}
          </div>
        </motion.div>

        {/* Recent projects */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.15 }}
          className="flex-1"
        >
          <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-foreground/40">
            Recent projects
          </h2>
          {recents.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border/20 py-12 text-center">
              <FileVideoIcon className="h-7 w-7 text-foreground/25" />
              <p className="text-sm text-foreground/50">No recent projects yet</p>
              <p className="text-xs text-foreground/30">Your saved recordings will appear here.</p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-border/12">
              {recents.map((project, index) => (
                <button
                  key={project.filePath}
                  onClick={() => onOpenRecentProject(project)}
                  className={cn(
                    "group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-secondary/60",
                    index > 0 && "border-t border-border/8"
                  )}
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-foreground/6 text-foreground/50">
                    <FileVideoIcon className="h-4 w-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="truncate text-sm font-medium text-foreground">{project.name}</div>
                    <div className="truncate text-[11px] text-foreground/40">{projectPathLabel(project.filePath)}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 text-[11px] text-foreground/35">
                    <Clock01Icon className="h-3 w-3" />
                    {formatRelativeTime(project.updatedAt)}
                  </div>
                </button>
              ))}
            </div>
          )}
        </motion.div>
      </div>
    </div>
  );
}
