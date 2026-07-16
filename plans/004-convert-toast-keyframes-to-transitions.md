# 004 — Convert toast enter/exit keyframes to CSS transitions

- **Status**: TODO
- **Commit**: 4dbbd99
- **Severity**: LOW
- **Category**: Interruptibility
- **Estimated scope**: 2 files, ~20 lines changed

## Problem

Toast enter and exit animations use CSS `@keyframes` (`toast-in`, `toast-out`) defined in `tailwind.config.js:87-90` and applied via Tailwind's `animate-in`/`animate-out` utilities in `src/components/ui/toast.tsx:26`. Keyframes restart from zero on interruption — if a toast is dismissed and immediately re-shown, the exit animation resets to the beginning instead of smoothly retargeting from the current state.

Additionally, `transition: all` on the toast's root (`toast.tsx:26` — `transition-all` in the class string) means every property change animates, not just opacity and transform.

Current toast entry/exit classes (from `toast.tsx:26`):
```
data-[state=open]:animate-in data-[state=closed]:animate-out
data-[swipe=end]:animate-out data-[state=closed]:fade-out-80
data-[state=closed]:slide-out-to-right-full
data-[state=open]:slide-in-from-top-full
data-[state=open]:sm:slide-in-from-bottom-full
```

Current keyframes in `tailwind.config.js:87-90`:
```js
"toast-in": {
  from: { transform: "translateY(100%)", opacity: "0" },
  to: { transform: "translateY(0)", opacity: "1" },
},
"toast-out": {
  from: { transform: "translateY(0)", opacity: "1" },
  to: { transform: "translateY(100%)", opacity: "0" },
},
```

## Target

Replace the keyframe-based approach with CSS transitions on the toast element. Remove the `animate-in`/`animate-out` utilities and replace them with explicit CSS transitions for `transform` and `opacity`.

## Repo conventions to follow

- The project's custom easing tokens: `--ease-out-strong: cubic-bezier(0.23, 1, 0.32, 1)` and `--ease-in-out-strong: cubic-bezier(0.77, 0, 0.175, 1)`.
- Transitions prefer `cubic-bezier(0.23, 1, 0.32, 1)` (ease-out) for entry and a faster variant for exit.
- The project uses Tailwind's `cn()` utility to merge classes.

## Steps

1. **Open `tailwind.config.js`** and remove the `toast-in`, `toast-out`, and `toast-swipe-out` keyframes from the `keyframes` object. Remove their corresponding `animation` entries too.

2. **Open `src/components/ui/toast.tsx`** and update the `toastVariants` className. Replace the animation utility classes with explicit transition behavior:

   Current (line 26):
   ```
   transition-all data-[swipe=cancel]:translate-x-0 data-[swipe=end]:translate-x-[var(--radix-toast-swipe-end-x)] data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] data-[swipe=move]:transition-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[swipe=end]:animate-out data-[state=closed]:fade-out-80 data-[state=closed]:slide-out-to-right-full data-[state=open]:slide-in-from-top-full data-[state=open]:sm:slide-in-from-bottom-full
   ```

   Replace with:
   ```
   transition-[transform,opacity] duration-250 ease-out-strong data-[swipe=cancel]:translate-x-0 data-[swipe=end]:translate-x-[var(--radix-toast-swipe-end-x)] data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] data-[swipe=move]:transition-none data-[state=open]:translate-x-0 data-[state=open]:opacity-1 data-[state=closed]:opacity-0 data-[state=closed]:translate-x-full
   ```

   > **Note**: This uses Tailwind's `transition-[transform,opacity]` arbitrary property syntax and `ease-out-strong` which is defined in the project's `tailwind.config.js`.

3. **Update `src/components/ui/toaster.tsx`** to ensure the `ToastViewport` has appropriate positioning for the animation. Add `class` for left-aligned bottom positioning (toast slides in from right side).

## Boundaries

- Do NOT change the toast's internal logic or the `use-toast.ts` hook.
- Do NOT change the toast's swipe (drag-to-dismiss) behavior — the `data-[swipe]` attributes should remain functional.
- Do NOT change the toast's variant styling (colors, borders) — only animation behavior.

## Verification

- **Mechanical**: `npx vite build` succeeds.
- **Feel check**: trigger a toast (`toast({ title: "Test", description: "Hello" })`). Confirm:
  - Toast smoothly slides in with ease-out curve.
  - Dismiss the toast — confirm it smoothly slides out and fades, with no jump or restart.
  - Rapidly trigger + dismiss toasts — confirm no animation glitches or restart-from-zero behavior.
  - In DevTools, set Animations panel to 10% speed and verify the easing curve matches `cubic-bezier(0.23, 1, 0.32, 1)`.
- **Done when**: toast animations use CSS transitions (not keyframes) and behave smoothly under rapid add/dismiss sequences.
