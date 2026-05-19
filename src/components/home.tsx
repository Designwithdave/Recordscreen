import ScreenRecorder from "./ScreenRecorder";
import { useAppMode } from "@/state/appMode";

function Home() {
  const { mode, setMode } = useAppMode();

  return (
    <div className={mode !== "studio" ? "h-screen w-screen bg-transparent" : "min-h-screen w-screen bg-background"}>
      <ScreenRecorder mode={mode} onModeChange={setMode} />
    </div>
  )
}

export default Home
