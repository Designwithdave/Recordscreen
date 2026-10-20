import type { CursorClick, CursorSmoothingConfig, CursorSmoothingConfigInput, CursorSmoothingConfigNestedInput } from "./motionTypes";
import { normalizeConfig } from "./motionTypes";

/**
 * CursorConfigResolver
 *
 * Owns every normalization the smoothing pipeline applies to its input config:
 * collapsing partial/legacy configs into a complete, nested
 * `CursorSmoothingConfig` (delegating to `normalizeConfig`) and producing
 * click-aware overrides. Extracted from CursorSmoothingEngine so config logic
 * is testable without instantiating an engine and is shared by every code path
 * that touches smoothing options.
 *
 * All members are pure static functions.
 */
export class CursorConfigResolver {
  /**
   * Merge a partial config over the defaults, keep the legacy `strength`
   * alias in sync with `intensity`, and clamp numeric fields to valid ranges.
   */
  static normalize(config?: CursorSmoothingConfigInput): CursorSmoothingConfig {
    return normalizeConfig(config);
  }

  /**
   * Resolve the effective config around a click event. Clicks get a reduced
   * smoothing intensity and a smaller lag budget so the cursor snaps to the
   * click target instead of trailing behind it.
   */
  static getClickAwareConfig(
    config: CursorSmoothingConfigInput | undefined,
    click?: CursorClick,
  ): CursorSmoothingConfigNestedInput {
    if (!click) return {};
    const resolved = normalizeConfig(config);
    return {
      physics: {
        intensity: Math.min(0.28, resolved.physics.intensity),
        maxLagPixels: Math.min(8, resolved.physics.maxLagPixels),
      },
    };
  }
}