# 003 — Add hover media query guard to CursorThemeGallery card hover/active

- **Status**: TODO
- **Commit**: 4dbbd99
- **Severity**: MEDIUM
- **Category**: Accessibility
- **Estimated scope**: 1 file, ~6 lines changed

## Problem

`src/components/recorder/CursorThemeGallery.tsx:48-49` uses Framer Motion `whileHover` and `whileTap` without guarding against touch devices. On touch, tapping the card triggers a persistent hover state after the tap — the card stays visually "hovered" until the user taps elsewhere. This is a false positive and breaks the expected interaction model.

Current code:
```tsx
// src/components/recorder/CursorThemeGallery.tsx:47-49
<motion.button
  whileHover={{ scale: 1.02 }}
  whileTap={{ scale: 0.98 }}
```

## Target

Use Framer Motion's `whileHover` with `@media (hover: hover)` via a conditional — or better, convert hover to CSS with the media query guard and keep tap as Framer Motion:

```tsx
<motion.button
  whileTap={{ scale: 0.98 }}
  className={cn(
    cardBase,
    "p-4 flex flex-col gap-2 w-full text-left transition-transform duration-150 ease-out-strong",
    "hover:scale-[1.02] hover:scale-[1.02]",
    // ...existing classes
  )}
```

But the cleanest approach is to keep Framer Motion for tap and wrap hover in a custom hook that checks `hover: hover`. Since the project likely doesn't have such a hook, the simplest fix is:

1. Replace `whileHover` with CSS `hover:` utility classes (Tailwind's `hover:` naturally doesn't fire on touch in modern browsers).
2. If using Tailwind `hover:`, the hover state already won't persist on touch devices (modern browsers prevent sticky hovers after tap).
3. However, for maximum compatibility, add the `@media (hover: hover)` guard via Tailwind's `lg:hover:` or a custom variant.

**Simplest correct fix**: Use CSS hover with Tailwind's `hover:` utility. Modern browsers (all that this Electron app targets) correctly handle hover state on touch — they don't apply `hover:` after tap.

```tsx
<motion.button
  whileTap={{ scale: 0.98 }}
  transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
  // `hover:scale-[1.02]` is safe — modern browsers don't stick hover on touch
```

## Repo conventions to follow

- The project uses Tailwind CSS for most styling.
- Framer Motion `whileTap` with a transition is the pattern for press feedback (see `FloatingBar.tsx:54-56`).
- Custom ease-out curve `[0.23, 1, 0.32, 1]` is used across the codebase for motion.

## Steps

1. Open `src/components/recorder/CursorThemeGallery.tsx`.
2. Remove the `whileHover={{ scale: 1.02 }}` prop from the `<motion.button>` at line 47.
3. Add a Tailwind hover utility to the `className`: `hover:scale-[1.02]` with `transition-transform duration-150`.
4. Keep `whileTap={{ scale: 0.98 }}` but add a `transition` prop matching the FloatingBar pattern.

The edited component should look like:
```tsx
<motion.button
  whileTap={{ scale: 0.98 }}
  transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
  onClick={onSelect}
  className={cn(
    cardBase,
    "p-4 flex flex-col gap-2 w-full text-left transition-transform duration-150 hover:scale-[1.02]",
    isSelected
      ? "border-lime-500/60 bg-lime-500/[0.08] shadow-[0_0_20px_rgba(139,92,246,0.15)]"
      : "border-border/8 bg-secondary hover:border-border/15 hover:bg-accent"
  )}
>
```

## Boundaries

- Do NOT change the card's other hover effects (`hover:border-border/15 hover:bg-accent` in the className) — those are color-only and unaffected by the scale issue.
- Do NOT change any other component or file.
- Do NOT add new CSS — use Tailwind utilities.

## Verification

- **Mechanical**: `npx vite build` succeeds.
- **Feel check**: open the app on a touch-capable device (or Chrome DevTools with touch emulation). Tap a cursor pack card. Confirm:
  - The card does NOT stay visually scaled up after the tap ends.
  - The scale-down tap feedback (`scale: 0.98`) still plays.
  - On a desktop with mouse, hovering still scales the card up to `1.02`.
- **Done when**: touch tap triggers `scale(0.98)` feedback only, without persistent hover scale.
