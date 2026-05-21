import { Suspense, lazy } from "react";
import { Routes, Route } from "react-router-dom";
import Home from "./components/home";
import SourcePickerPage from "./components/SourcePickerPage";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AppModeProvider } from "./state/appMode";
import { ThemeProvider } from "./state/theme";

const EditorPage = lazy(() => import("./pages/editor"));

function App() {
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
            Loading…
          </div>
        }
      >
        <ThemeProvider>
          <AppModeProvider>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/source-picker" element={<SourcePickerPage />} />
              <Route path="/editor/:videoId" element={<EditorPage />} />
            </Routes>
          </AppModeProvider>
        </ThemeProvider>
      </Suspense>
    </ErrorBoundary>
  );
}

export default App;

