# 002 — Make `prefers-reduced-motion` selective (keep opacity/color, drop movement)

- **Status**: TODO
- **Commit**: 4dbbd99
- **Severity**: MEDIUM
- **Category**: Accessibility
- **Estimated scope**: 1 file, ~10 lines changed

## Problem

`src/index.css:5-14` sets ALL transitions and animations to 0.01ms when `prefers-reduced-motion: reduce` is active. This nukes opacity and color transitions too — feedback that aids comprehension. Per Emil Kowalski's philosophy: "Reduced motion means fewer and gentler animations, not zero — keep transitions that aid comprehension, remove position changes."

Current code:
```css
/* src/index.css:5-14 */
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

## Target

A two-layer approach:
1. Remove `transition-duration: 0.01ms` so that opacity/color transitions (which aid comprehension) still run.
2. Explicitly zero out transform-based motion and animations that move/scale elements — these are the ones that cause discomfort.
3. Keep `animation-iteration-count: 1` to prevent looping decorative animations.

```css
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    scroll-behavior: auto !important;
  }

  /* Keep opacity/color transitions but remove movement */
  .motion-div,
  [style*="transform"] {
    transition-duration: 0.01ms !important;
  }
}
```

A more precise approach: remove the blanket `transition-duration` nuke and instead selectively disable transform animations. Since the codebase uses Framer Motion for most entry animations, the cleanest fix is to:

1. Remove `transition-duration: 0.01ms !important` from the blanket rule.
2. Add a Framer Motion `useReducedMotion()`-aware wrapper (or use Motion's built-in support — Framer Motion v11 automatically respects `prefers-reduced-motion` and reduces motion).

**Recommended approach**: Framer Motion 11+ already respects `prefers-reduced-motion` natively — it reduces spring stiffness and removes transform-based animations. The minimal fix is to simply remove the `transition-duration: 0.01ms !important` line from the blanket rule, letting Framer Motion handle the reduction.

## Repo conventions to follow

- Framer Motion v11.18.0 is used — it has built-in `prefers-reduced-motion` support.
- The project already uses `@media (prefers-reduced-motion: reduce)` in `src/index.css:5-14`.

## Steps

1. Open `src/index.css`.
2. Remove the line `transition-duration: 0.01ms !important;` from the blanket rule.
3. Add a comment explaining that Framer Motion handles motion reduction, and the blanket rule only stops looping/purely-decorative CSS animations.
4. For purely-CSS animated elements (e.g. `.status-dot--live` pulse, `.timeline-clip.is-playing` breathe), keep the `animation-duration: 0.01ms` reduction so they don't loop.

Final code:
```css
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    scroll-behavior: auto !important;
  }
}
```

## Boundaries

- Do NOT modify any component files — Framer Motion's built-in reduction handles JS-driven animations.
- Do NOT add new CSS classes.
- Do NOT change the `animation-duration` or `animation-iteration-count` rules.

## Verification

- **Mechanical**: `npx vite build` succeeds.
- **Feel check**: enable `prefers-reduced-motion: reduce` in DevTools (Rendering panel). Open the app, trigger the floating toolbar, open dialogs/toasts. Confirm:
  - Opacity fades still play (dialog overlay fade, toast enter/exit fade).
  - No elements slide, scale, or bounce (toolbar entry, scene menus, dropdowns appear without movement).
  - Status dots do NOT pulse (looping CSS animation is stopped).
- **Done when**: reduced-motion users see fade-based feedback but no position-based motion.
