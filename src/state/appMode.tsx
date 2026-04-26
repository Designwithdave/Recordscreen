import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { nativeBridge } from "@/lib/nativeBridge";

export type AppMode = "floating" | "studio";

type AppModeContextValue = {
  mode: AppMode;
  setMode: (mode: AppMode) => void;
};

const AppModeContext = createContext<AppModeContextValue | null>(null);

const HAS_OPENED_KEY = "hasOpenedBefore";
const LAST_MODE_KEY = "lastMode";

function readInitialMode(): AppMode {
  if (typeof window === "undefined") return "floating";

  const hasOpened = localStorage.getItem(HAS_OPENED_KEY);
  const storedMode = localStorage.getItem(LAST_MODE_KEY);
  const parsedMode: AppMode =
    storedMode === "studio" || storedMode === "floating" ? storedMode : "floating";

  return hasOpened ? parsedMode : "floating";
}

export function AppModeProvider({ children }: { children: React.ReactNode }) {
  const forcedWindowMode = nativeBridge.getWindowMode();
  const [mode, setModeState] = useState<AppMode>(() => forcedWindowMode ?? readInitialMode());

  const setMode = useCallback((nextMode: AppMode) => {
    localStorage.setItem(LAST_MODE_KEY, nextMode);
    if (!forcedWindowMode) {
      setModeState(nextMode);
    }
  }, [forcedWindowMode]);

  useEffect(() => {
    localStorage.setItem(HAS_OPENED_KEY, "true");
  }, []);

  const value = useMemo<AppModeContextValue>(
    () => ({
      mode,
      setMode,
    }),
    [mode, setMode]
  );

  return <AppModeContext.Provider value={value}>{children}</AppModeContext.Provider>;
}

export function useAppMode(): AppModeContextValue {
  const context = useContext(AppModeContext);
  if (!context) {
    throw new Error("useAppMode must be used within AppModeProvider");
  }
  return context;
}
