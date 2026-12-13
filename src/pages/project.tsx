import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import Editor from "@/components/recorder/Editor";
import { useOpenRecordingTab } from "@/hooks/useOpenRecordingTab";

const PENDING_PROJECT_OPEN_PATH_KEY = "recordscreen.pendingProjectOpenPath";

export default function ProjectPage() {
  const navigate = useNavigate();
  const openRecordingTab = useOpenRecordingTab();
  const initialProjectFilePath = useMemo(() => {
    const path = window.sessionStorage.getItem(PENDING_PROJECT_OPEN_PATH_KEY);
    window.sessionStorage.removeItem(PENDING_PROJECT_OPEN_PATH_KEY);
    return path;
  }, []);

  return (
    <Editor
      onBack={() => navigate("/")}
      onExport={() => undefined}
      initialProjectFilePath={initialProjectFilePath}
      onOpenRecordingTab={openRecordingTab}
    />
  );
}

