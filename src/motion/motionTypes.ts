export interface CursorPoint {
  x: number;
  y: number;
  timestamp: number;
}

export type CursorAlgorithm = "catmull-rom" | "bezier" | "kalman" | "mass-spring";

/** Public smoothing options. Times are seconds in the motion layer. */
export interface CursorSmoothingConfig {
  enabled: boolean;
  mode: "realtime" | "postprocess";
  algorithm: CursorAlgorithm;
  intensity: number;
  bufferSize: number;
  mass: number;
  tension: number;
  friction: number;
  velocityAwareness: number;
  maxLagPixels: number;
  easeInDuration: number;
  easeOutDuration: number;
  cursorStyle: "default" | "dot" | "ring" | "custom-svg";
  cursorSize: number;
  cursorColor: string;
  accentColor: string;
  showTrail: boolean;
  trailLength: number;
  trailFade: number;
  clickHighlight: boolean;
  clickAnimation: "ripple" | "pulse" | "none";
  autoZoomOnClick: boolean;
  autoZoomScale: number;
  autoZoomDuration: number;

  /** Legacy editor aliases, kept for backwards-compatible project state. */
  strength: number;
  adaptive: boolean;
  slowThreshold: number;
  fastThreshold: number;
  slowSmoothingFactor: number;
  fastSmoothingFactor: number;
}

export const DEFAULT_SMOOTHING_CONFIG: CursorSmoothingConfig = {
  enabled: true,
  mode: "postprocess",
  algorithm: "catmull-rom",
  intensity: 0.5,
  bufferSize: 8,
  mass: 1,
  tension: 300,
  friction: 30,
  velocityAwareness: 0.8,
  maxLagPixels: 20,
  easeInDuration: 90,
  easeOutDuration: 140,
  cursorStyle: "default",
  cursorSize: 24,
  cursorColor: "#ffffff",
  accentColor: "#fbbf24",
  showTrail: false,
  trailLength: 4,
  trailFade: 0.18,
  clickHighlight: true,
  clickAnimation: "ripple",
  autoZoomOnClick: false,
  autoZoomScale: 1.85,
  autoZoomDuration: 400,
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

export interface CursorClick {
  timestamp: number;
  x: number;
  y: number;
  button?: "left" | "middle" | "right";
  phase?: "down" | "up";
}

export type CursorSmoothingStrength = number;
