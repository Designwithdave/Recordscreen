/**
 * Recent-projects store — shared reader for the home dashboard and the editor.
 *
 * The editor already persists recents under this key when a project is saved
 * (see Editor.tsx). This module exposes a read-only accessor so the landing
 * screen can surface real recent work instead of a mock list.
 */

export const PROJECT_RECENTS_KEY = "recordscreen.workspace.recents";

export interface RecentProjectFile {
  id: string;
  name: string;
  filePath: string;
  updatedAt: string;
}

export function readRecentProjects(): RecentProjectFile[] {
  if (typeof window === "undefined") return [];

  try {
    const raw = window.localStorage.getItem(PROJECT_RECENTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter((item): item is RecentProjectFile =>
        Boolean(
          item &&
            typeof item === "object" &&
            typeof item.id === "string" &&
            typeof item.name === "string" &&
            typeof item.filePath === "string"
        )
      )
      .slice(0, 8);
  } catch {
    return [];
  }
}

/** Short relative-time label ("just now", "3h ago", "2d ago") for an ISO string. */
export function formatRelativeTime(iso: string | undefined): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const diffMs = Date.now() - then;
  if (diffMs < 0) return "just now";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

/** Last two path segments, for a compact location label. */
export function projectPathLabel(filePath: string): string {
  const parts = filePath.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return filePath;
  return `…/${parts.slice(-2).join("/")}`;
}
