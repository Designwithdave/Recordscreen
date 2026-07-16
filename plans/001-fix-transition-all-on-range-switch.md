# 001 — Replace `transition: all` on range inputs and switches

- **Status**: TODO
- **Commit**: 4dbbd99
- **Severity**: HIGH
- **Category**: Performance
- **Estimated scope**: 1 file, 3 lines changed

## Problem

`transition: all` at `src/index.css:1823` animates every CSS property (including off-GPU layout properties) on range inputs and switches. This wastes GPU memory and can cause jank during repeated interactions. Bare `ease` timing also lacks the snappy response expected of form controls.

Current code:
```css
/* src/index.css:1821-1824 */
input[type="range"],
[role="switch"] {
  transition: all 0.2s ease;
}
```

## Target

Animate only the visible properties that change on interaction — `background-color` and `border-color` — using the project's custom `ease-out-strong` curve for responsive feel:

```css
/* target */
input[type="range"],
[role="switch"] {
  transition: background-color 200ms ease-out-strong, border-color 200ms ease-out-strong;
}
```

## Repo conventions to follow

- Custom easing curves live in `tailwind.config.js:70-73` as `transitionTimingFunction` entries:
  - `ease-out-strong`: `cubic-bezier(0.23, 1, 0.32, 1)`
  - `ease-in-out-strong`: `cubic-bezier(0.77, 0, 0.175, 1)`
- To reference a Tailwind easing token in raw CSS, use `cubic-bezier(...)` directly (Tailwind utilities only work in class strings). Use the `ease-out-strong` value: `cubic-bezier(0.23, 1, 0.32, 1)`.

## Steps

1. Open `src/index.css`.
2. Replace line 1823 (`transition: all 0.2s ease;`) with:
   ```css
   transition: background-color 200ms cubic-bezier(0.23, 1, 0.32, 1), border-color 200ms cubic-bezier(0.23, 1, 0.32, 1);
   ```

## Boundaries

- Do NOT change any markup or other CSS rules.
- Do NOT add new CSS variables — inline the cubic-bezier value directly.
- Do NOT touch the `.floating-toolbar` or `.control-btn` transitions (those are already correct).

## Verification

- **Mechanical**: `npx vite build` must succeed with no errors.
- **Feel check**: open the app, toggle a switch and drag a range slider. Confirm the control responds immediately (the `ease-out-strong` curve starts fast) and no unexpected properties animate (open DevTools → Computed → check only `background-color` and `border-color` transition).
- **Done when**: the `transition` property on `input[type="range"], [role="switch"]` shows only `background-color` and `border-color` with the custom cubic-bezier.
