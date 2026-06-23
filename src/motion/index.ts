export { CursorSmoothingEngine } from "./CursorSmoothingEngine";
export { CameraTrackingEngine } from "./CameraTrackingEngine";
export { calculateSpeed, computeAdaptiveSmoothingFactor, timeWeightedInterpolation } from "./MotionInterpolation";
export { generateCatmullRomSpline, computeSegmentsPerSpan } from "./SplineGenerator";
export type {
  CursorPoint,
  CursorSmoothingConfig,
  SmoothedPathResult,
} from "./motionTypes";
export {
  DEFAULT_SMOOTHING_CONFIG,
} from "./motionTypes";
export type {
  CameraTrackingConfig,
  CameraTrackPoint,
  CameraTrackKeyframe,
} from "./CameraTrackingEngine";
export {
  DEFAULT_CAMERA_TRACKING_CONFIG,
} from "./CameraTrackingEngine";
