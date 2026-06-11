/**
 * Screenrec Theme Registry
 *
 * Loads cursor themes from the bundled assets/cursor-themes/ directory.
 * No user imports. No ZIP uploads. No Koso marketplace.
 * Just a clean, curated library of professional cursor themes.
 */

export interface ThemeColors {
  fill: string;
  stroke: string;
}

export interface ThemeDefinition {
  id: string;
  name: string;
  category: string;
  author: string;
  description: string;
  tags: string[];
  colors: Record<string, ThemeColors>;
}

export interface ThemeListItem {
  id: string;
  name: string;
  category: string;
  author: string;
  description: string;
  tags: string[];
  /** Preview color — used for gallery card accent */
  previewFill: string;
  previewStroke: string;
}

import { default as midnightBlue } from "../../assets/cursor-themes/midnight-blue.json";
import { default as warmAmber } from "../../assets/cursor-themes/warm-amber.json";
import { default as cyberNeon } from "../../assets/cursor-themes/cyber-neon.json";
import { default as roseGold } from "../../assets/cursor-themes/rose-gold.json";
import { default as forestGreen } from "../../assets/cursor-themes/forest-green.json";
import { default as sunsetCoral } from "../../assets/cursor-themes/sunset-coral.json";
import { default as arcticIce } from "../../assets/cursor-themes/arctic-ice.json";

const BUILT_IN_THEMES: ThemeDefinition[] = [
  midnightBlue,
  warmAmber,
  cyberNeon,
  roseGold,
  forestGreen,
  sunsetCoral,
  arcticIce,
] as ThemeDefinition[];

export function getThemeById(id: string): ThemeDefinition | undefined {
  return BUILT_IN_THEMES.find((t) => t.id === id);
}

export function getAllThemes(): ThemeDefinition[] {
  return BUILT_IN_THEMES;
}

export function getThemesByCategory(category: string): ThemeDefinition[] {
  return BUILT_IN_THEMES.filter((t) => t.category === category);
}

export function getCategories(): string[] {
  return [...new Set(BUILT_IN_THEMES.map((t) => t.category))];
}

export function getThemeList(): ThemeListItem[] {
  return BUILT_IN_THEMES.map((t) => ({
    id: t.id,
    name: t.name,
    category: t.category,
    author: t.author,
    description: t.description,
    tags: t.tags,
    previewFill: t.colors.default?.fill ?? "#FFFFFF",
    previewStroke: t.colors.default?.stroke ?? "#000000",
  }));
}

/**
 * Convert theme colors to SVG strings compatible with the existing
 * cursor-theme.ts renderer. This keeps backward compatibility with
 * the CursorAsset format expected by the main process.
 */
export function themeToSvgAssets(
  theme: ThemeDefinition
): Record<string, { svg: string; width: number; height: number; hotspotX: number; hotspotY: number }> {
  const assets: Record<string, { svg: string; width: number; height: number; hotspotX: number; hotspotY: number }> = {};

  for (const [cursorType, colors] of Object.entries(theme.colors)) {
    // Build minimal SVG with correct fill/stroke — the rasterizer extracts these
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="1.2"/></svg>`;

    const isPointHotspot = cursorType === "default" || cursorType === "pointer";
    assets[cursorType] = {
      svg,
      width: 24,
      height: 24,
      hotspotX: isPointHotspot ? 0 : 0.5,
      hotspotY: isPointHotspot ? 0 : 0.5,
    };
  }

  return assets;
}
