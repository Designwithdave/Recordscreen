import { Suspense } from "react";
import { Routes, Route } from "react-router-dom";
import Home from "./components/home";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AppModeProvider } from "./state/appMode";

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
        <AppModeProvider>
          <Routes>
            <Route path="/" element={<Home />} />
          </Routes>
        </AppModeProvider>
      </Suspense>
    </ErrorBoundary>
  );
}

export default App;

