/**
 * Semantic UI color tokens.
 *
 * The app uses a CSS-variable theme (`--foreground`, `--background`, ...) that
 * resolves differently under `.dark` / `[data-theme="dark"]`. This means a
 * single `text-foreground/60` class is theme-aware and runtime `isDark ? … : …`
 * branches are unnecessary.
 *
 * Prefer these tokens over raw `text-black/…` / `text-white/…` utilities. Opacity
 * tiers are standardized: primary text → /90, secondary text → /55, muted → /35.
 */

export const text = {
  /** Primary reading text. */
  primary: "text-foreground/90",
  /** Secondary / supporting text. */
  secondary: "text-foreground/55",
  /** Muted / tertiary text. */
  muted: "text-foreground/35",
  /** Text rendered on a solid foreground/primary surface. */
  inverse: "text-background",
} as const;

export const surface = {
  /** Default panel surface. */
  panel: "bg-card border-border/10",
  /** Raised / inset panel surface. */
  elevated: "bg-secondary border-border/8",
  /** Active / selected surface. */
  active: "bg-primary/10 border-primary/30",
} as const;

export const border = {
  strong: "border-border/15",
  default: "border-border/10",
  subtle: "border-border/8",
} as const;

export type TextTone = keyof typeof text;
export type SurfaceTone = keyof typeof surface;
