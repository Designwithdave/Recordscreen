export interface CursorPoint {
  x: number;
  y: number;
  timestamp: number;
}

export interface CursorSmoothingConfig {
  strength: number;
  adaptive: boolean;
  slowThreshold: number;
  fastThreshold: number;
  slowSmoothingFactor: number;
  fastSmoothingFactor: number;
}

export const DEFAULT_SMOOTHING_CONFIG: CursorSmoothingConfig = {
  strength: 50,
  adaptive: true,
  slowThreshold: 10,
  fastThreshold: 50,
  slowSmoothingFactor: 0.12,
  fastSmoothingFactor: 0.04,
};

export interface SmoothedPathResult {
  rawPath: CursorPoint[];
  smoothedPath: CursorPoint[];
  config: CursorSmoothingConfig;
  generatedAt: number;
}

export type CursorSmoothingStrength = number;
