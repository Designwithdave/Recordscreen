import type { CursorReplayEvent } from "../lib/cursorReplay";
import type { ZoomKeyframe } from "../lib/zoomKeyframes";
import type { CameraKeyframe } from "../lib/cameraKeyframes";
import type { CameraMotionKeyframe } from "../features/editor/camera/cameraMotionTypes";
import type { SceneBackgroundFill, ShaderConfig, BackgroundMode } from "../lib/editorScene";
import type { CursorSettings } from "../lib/cursorSettings";
import {
  renderCompositeFrame,
  buildStaticBackdropLayer,
  type RenderContext,
  type RenderFrameImageSource,
  type RenderEngineState,
  type RenderFrameArgs as UnifiedRenderFrameArgs,
} from "../lib/renderEngine";

export type { RenderFrameImageSource } from "../lib/renderEngine";

/**
 * Re-export unified rendering state and function.
 * This module is now a thin compatibility layer over the shared RenderEngine.
 * Both preview and export use the same engine — pixel-identical output.
 */
export type ExportFrameRenderState = RenderEngineState;
export type RenderFrameArgs = UnifiedRenderFrameArgs;

export { renderCompositeFrame as renderFrame, buildStaticBackdropLayer };
