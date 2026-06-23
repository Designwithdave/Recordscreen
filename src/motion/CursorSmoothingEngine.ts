import type { CursorPoint, CursorSmoothingConfig, SmoothedPathResult } from "./motionTypes";
import { DEFAULT_SMOOTHING_CONFIG } from "./motionTypes";
import { generateCatmullRomSpline, computeSegmentsPerSpan } from "./SplineGenerator";
import { calculateSpeed, computeAdaptiveSmoothingFactor } from "./MotionInterpolation";

type RawDataFormat = Array<{ t: number; x: number; y: number }>;

export class CursorSmoothingEngine {
  private cache = new Map<string, SmoothedPathResult>();
  private lastConfig: CursorSmoothingConfig = { ...DEFAULT_SMOOTHING_CONFIG };
  private lastRawHash: string = "";

  private static formatData(
    data: RawDataFormat
  ): CursorPoint[] {
    return data.map((d) => ({
      x: d.x,
      y: d.y,
      timestamp: d.t,
    }));
  }

  private hashInput(data: RawDataFormat, config: CursorSmoothingConfig): string {
    const dataHash = data.length > 0
      ? `${data[0].t}:${data[0].x}:${data[0].y}:${data[data.length - 1].t}:${data.length}`
      : "empty";
    return `${dataHash}|s${config.strength}|a${config.adaptive}|st${config.slowThreshold}|ft${config.fastThreshold}`;
  }

  generateSmoothedPath(
    rawData: RawDataFormat,
    config?: Partial<CursorSmoothingConfig>
  ): SmoothedPathResult {
    const resolvedConfig: CursorSmoothingConfig = {
      ...DEFAULT_SMOOTHING_CONFIG,
      ...config,
    };

    const hash = this.hashInput(rawData, resolvedConfig);
    const cached = this.cache.get(hash);
    if (cached) return cached;

    const rawPath = CursorSmoothingEngine.formatData(rawData);
    const smoothedPath = this.computeSmoothedPath(rawPath, resolvedConfig);

    this.lastRawHash = hash;
    this.lastConfig = resolvedConfig;

    const result: SmoothedPathResult = {
      rawPath,
      smoothedPath,
      config: resolvedConfig,
      generatedAt: Date.now(),
    };

    if (this.cache.size > 50) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey) this.cache.delete(firstKey);
    }
    this.cache.set(hash, result);

    return result;
  }

  private computeSmoothedPath(
    rawPath: CursorPoint[],
    config: CursorSmoothingConfig
  ): CursorPoint[] {
    if (rawPath.length < 2) return [...rawPath];

    const segments = computeSegmentsPerSpan(config.strength);

    let splinePath = rawPath;

    if (config.strength > 0) {
      splinePath = generateCatmullRomSpline(rawPath, segments);
    }

    if (!config.adaptive || config.strength >= 100) {
      return splinePath;
    }

    return this.applyAdaptiveSmoothing(splinePath, rawPath, config);
  }

  private applyAdaptiveSmoothing(
    splinePath: CursorPoint[],
    rawPath: CursorPoint[],
    config: CursorSmoothingConfig
  ): CursorPoint[] {
    if (splinePath.length < 2) return splinePath;

    const controlPoints = new Set<number>();
    rawPath.forEach((_, i) => {
      const fraction = i / (rawPath.length - 1 || 1);
      const splineIndex = Math.round(fraction * (splinePath.length - 1));
      controlPoints.add(Math.max(0, Math.min(splineIndex, splinePath.length - 1)));
    });

    const result: CursorPoint[] = [];
    for (let i = 0; i < splinePath.length; i++) {
      if (controlPoints.has(i)) {
        const rawIdx = Math.round((i / (splinePath.length - 1)) * (rawPath.length - 1));
        const rawPoint = rawPath[Math.min(rawIdx, rawPath.length - 1)];
        result.push({ ...rawPoint, timestamp: splinePath[i].timestamp });
        continue;
      }

      const prevControlIdx = Math.max(...Array.from(controlPoints).filter((c) => c <= i));
      const nextControlIdx = Math.min(...Array.from(controlPoints).filter((c) => c >= i));

      const prevRawIdx = Math.round(
        (prevControlIdx / (splinePath.length - 1)) * (rawPath.length - 1)
      );
      const nextRawIdx = Math.round(
        (nextControlIdx / (splinePath.length - 1)) * (rawPath.length - 1)
      );

      const beforeRaw = rawPath[Math.min(prevRawIdx, rawPath.length - 1)];
      const afterRaw = rawPath[Math.min(nextRawIdx, rawPath.length - 1)];

      const dx = afterRaw.x - beforeRaw.x;
      const dy = afterRaw.y - beforeRaw.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const dt = Math.max(0.001, afterRaw.timestamp - beforeRaw.timestamp);
      const speed = dist / dt;

      const factor = computeAdaptiveSmoothingFactor(speed, config);
      const blend = Math.max(0, Math.min(1, factor));

      const interpolatedT =
        (i - prevControlIdx) / (nextControlIdx - prevControlIdx || 1);
      const rawInterpolatedX = beforeRaw.x + (afterRaw.x - beforeRaw.x) * interpolatedT;
      const rawInterpolatedY = beforeRaw.y + (afterRaw.y - beforeRaw.y) * interpolatedT;

      result.push({
        x: rawInterpolatedX * (1 - blend) + splinePath[i].x * blend,
        y: rawInterpolatedY * (1 - blend) + splinePath[i].y * blend,
        timestamp: splinePath[i].timestamp,
      });
    }

    return result;
  }

  toCursorReplayEvents(
    points: CursorPoint[]
  ): Array<{ time: number; x: number; y: number; type: "move" }> {
    return points.map((p) => ({
      time: p.timestamp,
      x: p.x,
      y: p.y,
      type: "move" as const,
    }));
  }

  toLegacyFormat(
    points: CursorPoint[]
  ): Array<{ t: number; x: number; y: number }> {
    return points.map((p) => ({
      t: p.timestamp,
      x: p.x,
      y: p.y,
    }));
  }

  invalidateCache(): void {
    this.cache.clear();
  }
}
