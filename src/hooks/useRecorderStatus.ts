export type RecorderUiState = "preparing" | "recording" | "paused" | "stopping";

export type RecorderStatus = {
  label: string;
  tone: string;
  indicatorClass: string;
  gradientClass: string;
  badgeLabel: string;
  badgeClass: string;
  badgeIcon: "record" | "paused" | "preparing" | "session";
};

const STATUS_MAP: Record<RecorderUiState, RecorderStatus> = {
  preparing: {
    label: "Preparing",
    tone: "text-sky-300",
    indicatorClass: "bg-sky-400 shadow-[0_0_0_6px_rgba(56,189,248,0.12)]",
    gradientClass: "bg-gradient-to-r from-sky-500/10 via-transparent to-transparent",
    badgeLabel: "Preparing",
    badgeClass: "border-sky-500/20 bg-sky-500/10 text-sky-100",
    badgeIcon: "preparing",
  },
  recording: {
    label: "Recording",
    tone: "text-red-300",
    indicatorClass: "bg-red-500 animate-pulse shadow-[0_0_0_6px_rgba(239,68,68,0.12)]",
    gradientClass: "bg-gradient-to-r from-red-500/10 via-transparent to-transparent",
    badgeLabel: "REC",
    badgeClass: "border-red-500/20 bg-red-500/10 text-red-200",
    badgeIcon: "record",
  },
  paused: {
    label: "Paused",
    tone: "text-amber-300",
    indicatorClass: "bg-amber-400 shadow-[0_0_0_6px_rgba(251,191,36,0.12)]",
    gradientClass: "bg-gradient-to-r from-amber-500/10 via-transparent to-transparent",
    badgeLabel: "Paused",
    badgeClass: "border-amber-500/20 bg-amber-500/10 text-amber-100",
    badgeIcon: "paused",
  },
  stopping: {
    label: "Stopping",
    tone: "text-red-300",
    indicatorClass: "bg-white/40",
    gradientClass: "",
    badgeLabel: "Session",
    badgeClass: "border-border/10 bg-white/5 text-foreground/60",
    badgeIcon: "session",
  },
};

export function useRecorderStatus(state: RecorderUiState): RecorderStatus {
  return STATUS_MAP[state];
}
