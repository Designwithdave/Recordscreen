import ScreenRecorder from "./ScreenRecorder";
import FloatingRecorderWindow from "./FloatingRecorderWindow";
import { useAppMode } from "@/state/appMode";

function Home() {
  const { mode, setMode } = useAppMode();

  if (mode !== "studio") {
    return (
      <div className="h-screen w-screen bg-transparent overflow-hidden">
        <FloatingRecorderWindow />
      </div>
    );
  }

  return (
    <div className="min-h-screen w-screen bg-background">
      <ScreenRecorder mode={mode} onModeChange={setMode} />
    </div>
  );
}

export default Home;
