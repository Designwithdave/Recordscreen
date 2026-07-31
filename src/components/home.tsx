import { useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import ScreenRecorder from "./ScreenRecorder";
import FloatingRecorderWindow from "./FloatingRecorderWindow";
import HomeDashboard, { type QuickStartTemplate } from "./HomeDashboard";
import { useAppMode } from "@/state/appMode";
import { RecordingModeSelector } from "@/developer/ui/RecordingModeSelector";
import { DeveloperSetupScreen } from "@/developer/ui/DeveloperSetupScreen";
import { nativeBridge } from "@/lib/nativeBridge";
import type { RecentProjectFile } from "@/lib/recentProjects";
import type { DeveloperRecordingConfig } from "@/developer/types";

const PENDING_PROJECT_OPEN_PATH_KEY = "recordscreen.pendingProjectOpenPath";

type LandingView = "dashboard" | "mode-selector" | "recorder";

function Home() {
  const { mode, setMode } = useAppMode();
  const navigate = useNavigate();
  const [landingView, setLandingView] = useState<LandingView>("dashboard");
  const [showDevSetup, setShowDevSetup] = useState(false);
  const [developerConfig, setDeveloperConfig] = useState<DeveloperRecordingConfig | null>(null);
  const [recordingMode, setRecordingMode] = useState<"standard" | "developer" | null>(null);

  // ── Dashboard actions ────────────────────────────────────────────────────
  const handleNewRecording = useCallback(() => {
    setLandingView("mode-selector");
  }, []);

  const openProjectPath = useCallback(
    (filePath: string) => {
      window.sessionStorage.setItem(PENDING_PROJECT_OPEN_PATH_KEY, filePath);
      navigate("/project");
    },
    [navigate]
  );

  const handleOpenProject = useCallback(async () => {
    const result = await nativeBridge.selectProjectOpenPath();
    if (!result.canceled && result.filePath) {
      openProjectPath(result.filePath);
    }
  }, [openProjectPath]);

  const handleOpenRecentProject = useCallback(
    (project: RecentProjectFile) => {
      openProjectPath(project.filePath);
    },
    [openProjectPath]
  );

  const handleSelectTemplate = useCallback((template: QuickStartTemplate) => {
    if (template.mode === "developer") {
      setShowDevSetup(true);
    } else {
      setRecordingMode("standard");
      setLandingView("recorder");
    }
  }, []);

  // ── Mode-selector actions ────────────────────────────────────────────────
  const handleSelectStandard = useCallback(() => {
    setRecordingMode("standard");
    setLandingView("recorder");
  }, []);

  const handleSelectDeveloper = useCallback(() => {
    setShowDevSetup(true);
  }, []);

  const handleDevStart = useCallback((config: DeveloperRecordingConfig) => {
    setShowDevSetup(false);
    setDeveloperConfig(config);
    setRecordingMode("developer");
    setLandingView("recorder");
  }, []);

  const handleDevBack = useCallback(() => {
    setShowDevSetup(false);
  }, []);

  const handleModeSelectorClose = useCallback(() => {
    // Cancelling the mode selector returns to the dashboard.
    setLandingView("dashboard");
  }, []);

  // Floating recorder window (non-studio mode) is unchanged.
  if (mode !== "studio") {
    return (
      <div className="h-screen w-screen bg-transparent overflow-hidden">
        <FloatingRecorderWindow />
      </div>
    );
  }

  // Landing dashboard — the app now opens here instead of straight into recording.
  if (landingView === "dashboard") {
    return (
      <>
        <HomeDashboard
          onNewRecording={handleNewRecording}
          onOpenProject={handleOpenProject}
          onOpenRecentProject={handleOpenRecentProject}
          onSelectTemplate={handleSelectTemplate}
        />
        <DeveloperSetupScreen open={showDevSetup} onStart={handleDevStart} onBack={handleDevBack} />
      </>
    );
  }

  return (
    <div className="min-h-screen w-screen bg-background">
      <RecordingModeSelector
        open={landingView === "mode-selector" && recordingMode === null && !showDevSetup}
        onSelectStandard={handleSelectStandard}
        onSelectDeveloper={handleSelectDeveloper}
        onClose={handleModeSelectorClose}
      />
      <DeveloperSetupScreen open={showDevSetup} onStart={handleDevStart} onBack={handleDevBack} />
      <ScreenRecorder
        mode={mode}
        onModeChange={setMode}
        isDeveloperMode={recordingMode === "developer"}
        developerConfig={developerConfig}
      />
    </div>
  );
}

export default Home;
