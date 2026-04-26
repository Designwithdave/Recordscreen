import ScreenRecorder from "./ScreenRecorder";
import { useAppMode } from "@/state/appMode";

function Home() {
  const { mode, setMode } = useAppMode();

  return (
    <div className="w-screen min-h-screen bg-background">
      <ScreenRecorder mode={mode} onModeChange={setMode} />
    </div>
  )
}

export default Home
