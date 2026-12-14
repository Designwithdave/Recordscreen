import { Suspense, lazy, useEffect } from "react";
import { Routes, Route, useNavigate } from "react-router-dom";
import Home from "./components/home";
import SourcePickerPage from "./components/SourcePickerPage";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AppModeProvider } from "./state/appMode";
import { ThemeProvider } from "./state/theme";
import { nativeBridge } from "@/lib/nativeBridge";
import { CursorManager } from "@/lib/cursorManager";
import { initializeUserPackLibrary } from "@/lib/cursorPackStore";
import "@/lib/sweezyPacks";
import InstantShareCard from "@/components/share/InstantShareCard";
import AgentHost from "@/agent/AgentHost";

const EditorPage = lazy(() => import("./pages/editor"));
const ProjectPage = lazy(() => import("./pages/project"));
const DesignSystemPage = lazy(() => import("./pages/design-system"));
const EditorDemoPage = import.meta.env.DEV
  ? lazy(() => import("./pages/editor-demo"))
  : null;
const PENDING_PROJECT_OPEN_PATH_KEY = "recordscreen.pendingProjectOpenPath";

function ProjectOpenRouter() {
  const navigate = useNavigate();

  useEffect(() => {
    const openProject = (filePath: string | null) => {
      if (!filePath) return;
      window.sessionStorage.setItem(PENDING_PROJECT_OPEN_PATH_KEY, filePath);
      navigate("/project", { replace: false });
    };

    void nativeBridge.getPendingProjectOpenPath()
      .then(openProject)
      .catch((error) => {
        console.warn("[Transition] Pending project IPC failed; continuing without it", error);
      });
    nativeBridge.onProjectOpenPath(openProject);

    return () => {
      nativeBridge.offProjectOpenPath(openProject);
    };
  }, [navigate]);

  return null;
}

function App() {
  useEffect(() => {
    void CursorManager.recoverFromCrash();
    initializeUserPackLibrary();
  }, []);

  return (
    <ErrorBoundary>
      <Suspense
        fallback={
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              height: "100vh",
              background: "var(--bg-primary)",
              color: "var(--text-secondary)",
              fontFamily: "sans-serif",
              fontSize: 14,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
              <div
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: "50%",
                  border: "2px solid var(--text-secondary)",
                  borderTopColor: "transparent",
                  animation: "spin 0.8s linear infinite",
                }}
              />
              <span>Loading editor...</span>
            </div>
            <style>{`
              @keyframes spin {
                to { transform: rotate(360deg); }
              }
            `}</style>
          </div>
        }
      >
        <ThemeProvider>
          <AppModeProvider>
            <ProjectOpenRouter />
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/source-picker" element={<SourcePickerPage />} />
              {import.meta.env.DEV && <Route path="/ui-gallery" element={<DesignSystemPage />} />}
              {import.meta.env.DEV && EditorDemoPage && (
                <Route path="/editor" element={<EditorDemoPage />} />
              )}
              <Route path="/editor/:videoId" element={<EditorPage />} />
              <Route path="/project" element={<ProjectPage />} />
            </Routes>
            <InstantShareCard />
            <AgentHost />
          </AppModeProvider>
        </ThemeProvider>
      </Suspense>
    </ErrorBoundary>
  );
}

export default App;

