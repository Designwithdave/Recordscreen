import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { nativeBridge } from "@/lib/nativeBridge";

export type AppMode = "studio" | "floating" | "top_docked";

type AppModeContextValue = {
  mode: AppMode;
  setMode: (mode: AppMode) => void;
};

const AppModeContext = createContext<AppModeContextValue | null>(null);

const HAS_OPENED_KEY = "hasOpenedBefore";
const LAST_MODE_KEY = "lastMode";

function readInitialMode(): AppMode {
  if (typeof window === "undefined") return "studio";

  const hasOpened = localStorage.getItem(HAS_OPENED_KEY);
  const storedMode = localStorage.getItem(LAST_MODE_KEY);
  const parsedMode: AppMode =
    storedMode === "studio" || storedMode === "floating" || storedMode === "top_docked"
      ? storedMode
      : "studio";

  return hasOpened ? parsedMode : "studio";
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

  useEffect(() => {
    document.documentElement.dataset.windowMode = mode;
    return () => {
      delete document.documentElement.dataset.windowMode;
    };
  }, [mode]);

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
