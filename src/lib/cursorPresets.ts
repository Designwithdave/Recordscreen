/**
 * Recording Cursor Presets
 *
 * Pre-configured recording profiles that combine a cursor theme
 * with specific cursor effect settings for different use cases.
 *
 * Each preset bundles: scale, spotlight, click animation, shadow,
 * and motion smoothing into a one-click selection.
 */

import type { CursorSettings } from "./cursorSettings";

export type CursorPreset = "normal" | "tutorial" | "presentation" | "accessibility";

export interface CursorPresetConfig {
  id: CursorPreset;
  name: string;
  description: string;
  icon: string;
  settings: CursorSettings;
  /** Recommended cursor pack ID (null = use user selection) */
  recommendedPackId: string | null;
  /** Recommended scale label for display */
  scaleLabel: string;
}

export const CURSOR_PRESETS: Record<CursorPreset, CursorPresetConfig> = {
  normal: {
    id: "normal",
    name: "Normal",
    description: "Standard cursor at 100% scale. No spotlight. Clean recording-ready output.",
    icon: "🖱️",
    settings: {
      visible: true,
      scale: 1.0,
      shadowEnabled: true,
      spotlightEnabled: false,
      clickAnimationEnabled: false,
      smoothMotionEnabled: true,
      // Literal, unembellished output — no effects, including this one.
      speedScaleEnabled: false,
    },
    recommendedPackId: null,
    scaleLabel: "100%",
  },

  tutorial: {
    id: "tutorial",
    name: "Tutorial",
    description: "Enlarged cursor with spotlight and click animation. Perfect for tutorials and how-to videos.",
    icon: "📚",
    settings: {
      visible: true,
      scale: 2.0,
      shadowEnabled: true,
      spotlightEnabled: true,
      clickAnimationEnabled: true,
      smoothMotionEnabled: true,
      speedScaleEnabled: true,
    },
    recommendedPackId: "presentation",
    scaleLabel: "200%",
  },

  presentation: {
    id: "presentation",
    name: "Presentation",
    description: "Extra-large cursor with spotlight, shadow, and smooth motion. Ideal for presentations and demos.",
    icon: "🎯",
    settings: {
      visible: true,
      scale: 2.5,
      shadowEnabled: true,
      spotlightEnabled: true,
      clickAnimationEnabled: true,
      smoothMotionEnabled: true,
      speedScaleEnabled: true,
    },
    recommendedPackId: "presentation",
    scaleLabel: "250%",
  },

  accessibility: {
    id: "accessibility",
    name: "Accessibility",
    description: "Maximum visibility with 300% scale, large click animation, and high contrast.",
    icon: "♿",
    settings: {
      visible: true,
      scale: 3.0,
      shadowEnabled: true,
      spotlightEnabled: true,
      clickAnimationEnabled: true,
      smoothMotionEnabled: true,
      speedScaleEnabled: true,
    },
    recommendedPackId: "accessibility",
    scaleLabel: "300%",
  },
};

export function getPresetConfig(preset: CursorPreset): CursorPresetConfig {
  return CURSOR_PRESETS[preset];
}

export function getPresetSettings(preset: CursorPreset): CursorSettings {
  return { ...CURSOR_PRESETS[preset].settings };
}

export function getPresetList(): CursorPresetConfig[] {
  return Object.values(CURSOR_PRESETS);
}

export function getPresetById(id: string): CursorPresetConfig | undefined {
  return Object.values(CURSOR_PRESETS).find((p) => p.id === id);
}
