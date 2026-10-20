import { useCallback, useRef, useMemo, useEffect } from "react";
import { CursorSmoothingEngine } from "@/motion/CursorSmoothingEngine";
import type {
  CursorSmoothingConfig,
  CursorSmoothingConfigInput,
  SmoothedPathResult,
} from "@/motion/motionTypes";
import { normalizeConfig } from "@/motion/motionTypes";
import type { CursorReplayEvent } from "@/lib/cursorReplay";
import type { NativeCursorSample } from "@/lib/nativeBridge";

type RawEventFormat = Array<{ t: number; x: number; y: number }>;

function toRawFormat(
  events: CursorReplayEvent[]
): RawEventFormat {
  return events.map((e) => ({ t: e.time, x: e.x, y: e.y }));
}

function toRawFormatFromSamples(
  samples: NativeCursorSample[]
): RawEventFormat {
  return samples.map((s) => ({ t: s.t, x: s.x, y: s.y }));
}

export interface UseCursorSmoothingOptions {
  events?: CursorReplayEvent[];
  samples?: NativeCursorSample[];
  config?: CursorSmoothingConfigInput;
}

export interface UseCursorSmoothingReturn {
  generateSmoothedEvents: (
    strength: number
  ) => CursorReplayEvent[];
  getSmoothedPath: () => SmoothedPathResult | null;
  invalidateCache: () => void;
}

export function useCursorSmoothing({
  events,
  samples,
  config,
}: UseCursorSmoothingOptions): UseCursorSmoothingReturn {
  const engineRef = useRef<CursorSmoothingEngine>(new CursorSmoothingEngine());
  const pathResultRef = useRef<SmoothedPathResult | null>(null);

  const rawData = useMemo((): RawEventFormat => {
    if (samples && samples.length > 0) return toRawFormatFromSamples(samples);
    if (events && events.length > 0) return toRawFormat(events);
    return [];
  }, [events, samples]);

  const mergedConfig = useMemo((): CursorSmoothingConfig => {
    return normalizeConfig(config);
  }, [config]);

  const generateSmoothedEvents = useCallback(
    (strength: number): CursorReplayEvent[] => {
      if (rawData.length === 0) return [];

      if (strength <= 0) {
        pathResultRef.current = null;
        if (events && events.length > 0) return events;
        return rawData.map((d) => ({
          time: d.t,
          x: d.x,
          y: d.y,
          type: "move" as const,
        }));
      }

      const result = engineRef.current.generateSmoothedPath(rawData, {
        ...mergedConfig,
        physics: { ...mergedConfig.physics, intensity: strength / 100 },
      });

      pathResultRef.current = result;

      return result.smoothedPath.map((p) => ({
        time: p.timestamp,
        x: p.x,
        y: p.y,
        type: "move" as const,
      }));
    },
    [rawData, mergedConfig, events]
  );

  const getSmoothedPath = useCallback((): SmoothedPathResult | null => {
    return pathResultRef.current;
  }, []);

  const invalidateCache = useCallback(() => {
    engineRef.current.invalidateCache();
    pathResultRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      engineRef.current.dispose();
      pathResultRef.current = null;
    };
  }, []);

  return {
    generateSmoothedEvents,
    getSmoothedPath,
    invalidateCache,
  };
}
