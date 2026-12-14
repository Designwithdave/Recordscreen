import { createContext, useContext, type ReactNode } from "react";

export interface TimelineContextValue {
  duration: number;
  currentTime: number;
  scale: number;
  frameRate: number;
}

const TimelineContext = createContext<TimelineContextValue | null>(null);

export function TimelineContextProvider({
  value,
  children,
}: {
  value: TimelineContextValue;
  children: ReactNode;
}) {
  return <TimelineContext.Provider value={value}>{children}</TimelineContext.Provider>;
}

export function useTimelineContext(): TimelineContextValue {
  const value = useContext(TimelineContext);
  if (!value) {
    throw new Error("useTimelineContext must be used inside TimelineContextProvider");
  }
  return value;
}
