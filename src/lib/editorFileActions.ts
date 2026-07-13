import type { RecentProject } from "@/components/AppMenuBar";

export interface EditorFileActions {
  save: () => void;
  saveAs: () => void;
  open: () => void;
  export: () => void;
  back: () => void;
  recentProjects: RecentProject[];
  projectFilePath: string | null;
}
