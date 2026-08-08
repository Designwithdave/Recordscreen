export { CursorSmoothingEngine } from "./CursorSmoothingEngine";
export { PathFilterEngine } from "./PathFilterEngine";
export { SplineInterpolator } from "./SplineInterpolator";
export { PathSampler } from "./PathSampler";
export { SmoothingCache } from "./SmoothingCache";
export { CursorConfigResolver } from "./CursorConfigResolver";
export { CameraTrackingEngine } from "./CameraTrackingEngine";
export { calculateSpeed, computeAdaptiveSmoothingFactor, timeWeightedInterpolation } from "./MotionInterpolation";
export { generateCatmullRomSpline, computeSegmentsPerSpan } from "./SplineGenerator";
export {
  clamp,
  lerp,
  smoothstep,
  hypot,
  catmullRom,
  binarySearchByTimestamp,
} from "./mathUtils";
export type {
  CursorPoint,
  CursorRawPoint,
  CursorAlgorithm,
  CursorPhysicsConfig,
  CursorVisualConfig,
  CursorZoomConfig,
  CursorLegacyConfig,
  CursorSmoothingConfig,
  LegacyCursorSmoothingConfig,
  CursorSmoothingConfigInput,
  SmoothedPathResult,
} from "./motionTypes";
export {
  DEFAULT_SMOOTHING_CONFIG,
  normalizeConfig,
} from "./motionTypes";
export type {
  CameraTrackingConfig,
  CameraTrackPoint,
  CameraTrackKeyframe,
} from "./CameraTrackingEngine";
export {
  DEFAULT_CAMERA_TRACKING_CONFIG,
} from "./CameraTrackingEngine";