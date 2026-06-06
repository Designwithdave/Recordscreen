import { useState, useCallback } from "react";
import ScreenRecorder from "./ScreenRecorder";
import FloatingRecorderWindow from "./FloatingRecorderWindow";
import { useAppMode } from "@/state/appMode";
import { RecordingModeSelector } from "@/developer/ui/RecordingModeSelector";
import { DeveloperSetupScreen } from "@/developer/ui/DeveloperSetupScreen";
import type { DeveloperRecordingConfig } from "@/developer/types";

function Home() {
  const { mode, setMode } = useAppMode();
  const [showModeSelector, setShowModeSelector] = useState(true);
  const [showDevSetup, setShowDevSetup] = useState(false);
  const [developerConfig, setDeveloperConfig] = useState<DeveloperRecordingConfig | null>(null);
  const [recordingMode, setRecordingMode] = useState<"standard" | "developer" | null>(null);

  const handleSelectStandard = useCallback(() => {
    setShowModeSelector(false);
    setRecordingMode("standard");
  }, []);

  const handleSelectDeveloper = useCallback(() => {
    setShowModeSelector(false);
    setShowDevSetup(true);
  }, []);

  const handleDevStart = useCallback((config: DeveloperRecordingConfig) => {
    setShowDevSetup(false);
    setDeveloperConfig(config);
    setRecordingMode("developer");
  }, []);

  const handleDevBack = useCallback(() => {
    setShowDevSetup(false);
    setShowModeSelector(true);
  }, []);

  const handleCloseModeSelector = useCallback(() => {
    setShowModeSelector(false);
    setRecordingMode("standard");
  }, []);

  if (mode !== "studio") {
    return (
      <div className="h-screen w-screen bg-transparent overflow-hidden">
        <FloatingRecorderWindow />
      </div>
    );
  }

  return (
    <div className="min-h-screen w-screen bg-background">
      <RecordingModeSelector
        open={showModeSelector && recordingMode === null}
        onSelectStandard={handleSelectStandard}
        onSelectDeveloper={handleSelectDeveloper}
        onClose={handleCloseModeSelector}
      />
      <DeveloperSetupScreen
        open={showDevSetup}
        onStart={handleDevStart}
        onBack={handleDevBack}
      />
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
