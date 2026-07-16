# 005 — Add `useReducedMotion()` branching to key animated components

- **Status**: TODO
- **Commit**: 4dbbd99
- **Severity**: LOW
- **Category**: Accessibility
- **Estimated scope**: 3-5 files, ~15 lines changed

## Problem

Framer Motion's `whileHover`, `whileTap`, and spring-based entry animations do not branch transform values when `prefers-reduced-motion: reduce` is active. While Framer Motion 11+ has built-in reduced-motion support that reduces spring stiffness, explicit branching via `useReducedMotion()` is the recommended pattern for:
- Zeroing out `y`/`x`/`scale` transforms in entry animations.
- Removing scale-on-hover effects.
- Replacing spring-based movement with simple opacity fades.

Key components affected:
- `FloatingBar.tsx:136-139` — spring entry with `y: -10` and `scale: 0.95`
- `RecordingHeader.tsx:23-24` — `y: -16` entry slide
- `RecordingSessionBar.tsx:51-53` — spring entry with `y: -8` and `scale: 0.985`
- `CursorThemeGallery.tsx:48` — `whileHover={{ scale: 1.02 }}`
- `ExportModal.tsx:1785-1787` — `scale: [0, 1.2, 1]` celebration entry

## Target

Add `useReducedMotion()` from `framer-motion` to each component and branch the `initial`/`animate` values so that when reduced motion is preferred, transform-based motion is zeroed out and only opacity changes remain.

## Repo conventions to follow

- Framer Motion `^11.18.0` — `useReducedMotion` is available from `framer-motion`.
- The existing animation patterns use `initial`, `animate`, and `transition` props consistently.
- FloatingBar already uses `ease: [0.23, 1, 0.32, 1]` for button transitions.

## Steps

### FloatingBar.tsx

1. Add `import { ..., useReducedMotion } from "framer-motion"` to the imports.
2. Add `const shouldReduceMotion = useReducedMotion();` inside the component.
3. Update the main `<motion.div>` entry animation (line 136-139):
   ```tsx
   initial={{ opacity: 0, y: shouldReduceMotion ? 0 : -10, scale: shouldReduceMotion ? 1 : 0.95 }}
   animate={{ opacity: 1, y: 0, scale: 1 }}
   exit={{ opacity: 0, y: shouldReduceMotion ? 0 : -10, scale: shouldReduceMotion ? 1 : 0.95 }}
   transition={{ type: "spring", stiffness: 400, damping: 30 }}
   ```
4. Add `shouldReduceMotion` to the IconButton's `whileHover` and `whileTap`:
   ```tsx
   whileHover={shouldReduceMotion ? {} : { scale: 1.05 }}
   whileTap={shouldReduceMotion ? {} : { scale: 0.95 }}
   ```

### RecordingHeader.tsx

1. Add `import { motion, useReducedMotion } from "framer-motion"`.
2. Add `const shouldReduceMotion = useReducedMotion();`.
3. Update the entry:
   ```tsx
   initial={{ opacity: 0, y: shouldReduceMotion ? 0 : -16 }}
   animate={{ opacity: 1, y: 0 }}
   ```

### RecordingSessionBar.tsx

1. Add `useReducedMotion` import.
2. Add `const shouldReduceMotion = useReducedMotion();`.
3. Update the entry:
   ```tsx
   initial={{ opacity: 0, y: shouldReduceMotion ? 0 : -8, scale: shouldReduceMotion ? 1 : 0.985 }}
   animate={{ opacity: 1, y: 0, scale: 1 }}
   ```

### CursorThemeGallery.tsx

1. Add `useReducedMotion` import.
2. Add `const shouldReduceMotion = useReducedMotion();`.
3. Update the card button:
   ```tsx
   whileHover={shouldReduceMotion ? {} : { scale: 1.02 }}
   whileTap={shouldReduceMotion ? {} : { scale: 0.98 }}
   ```

## Boundaries

- Do NOT change the overall structure or timings — only branch on `shouldReduceMotion`.
- Do NOT add `useReducedMotion()` to components that only have opacity transitions (opacity alone is fine for reduced motion).
- Do NOT modify `index.css` — the CSS `@media (prefers-reduced-motion)` rules are a separate concern (handled in Plan 002).

## Verification

- **Mechanical**: `npx vite build` succeeds.
- **Feel check**: enable `prefers-reduced-motion: reduce` in Chrome DevTools (Rendering panel → Emulate CSS media feature `prefers-reduced-motion: reduce`). Open the app and confirm:
  - The floating toolbar appears with just an opacity fade (no slide or scale).
  - Hovering cursor pack cards does NOT scale them.
  - The recording header appears with just an opacity fade.
  - Status dots still pulse (CSS `@media` handling) — wait, those should NOT pulse actually. The CSS plan handles this.
  - All interactions still work and provide feedback.
- **Done when**: with reduced motion enabled, no elements slide, scale, or bounce — only opacity and color feedback remains.
