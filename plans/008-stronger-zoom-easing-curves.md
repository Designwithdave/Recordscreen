# 008 — Stronger easing curves for zoom transitions

- **Status**: TODO
- **Commit**: fba716f
- **Severity**: MEDIUM
- **Category**: Easing & duration
- **Estimated scope**: 2 source files, ~10 lines each
- **Depends on**: Plan 006 (do it first — with gap-span timing the curve barely matters; with 0.4s push-ins it defines the feel)

## Problem

Both zoom easing implementations use weak polynomial curves.

`shared/utils/interpolation.ts:14-26`:

```ts
export function applyEasing(t: number, easing: ZoomEasing): number {
  switch (easing) {
    case "easeInOut":
      return t * t * (3 - 2 * t);
    case "easeOut":
      return 1 - (1 - t) * (1 - t);
    case "easeIn":
      return t * t;
    case "linear":
    default:
      return t;
  }
}
```

`src/lib/editorTimeline.ts:85-97` (duplicate):

```ts
function applyEasing(t: number, easing: ZoomEasing | undefined): number {
  switch (easing) {
    case "easeInOut":
      return t * t * (3 - 2 * t);
    case "easeOut":
      return 1 - (1 - t) * (1 - t);
    case "easeIn":
      return t * t;
    case "linear":
    default:
      return t;
  }
}
```

- `easeOut` is **quadratic** (`1-(1-t)²`): it sheds nearly all its speed by mid-transition and has almost no glide left in the second half. Click push-ins (`easing: "easeOut"`, 0.4s) decelerate too early — they read as hesitant instead of decisive.
- `easeInOut` is **smoothstep** (`3t²-2t³`): a fine general-purpose curve but too shallow for cinematic camera moves; returns (`easing: "easeInOut"`, 0.6s) lack the slow tail that makes a dolly-out feel settled.

## Target

Quintic curves — fast attack with a long, smooth deceleration tail, the JS-interpolation equivalent of the strong `cubic-bezier(0.23, 1, 0.32, 1)` ease-out used for UI motion. Symmetric quintic in-out for camera-style moves.

`shared/utils/interpolation.ts` — replace the two cases (leave `easeIn` and `linear` untouched):

```ts
export function applyEasing(t: number, easing: ZoomEasing): number {
  switch (easing) {
    case "easeInOut":
      // Quintic in-out — long symmetric tails, cinematic dolly feel.
      return t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2;
    case "easeOut":
      // Quintic out — fast attack, long glide (≈ cubic-bezier(0.23, 1, 0.32, 1)).
      return 1 - Math.pow(1 - t, 5);
    case "easeIn":
      return t * t;
    case "linear":
    default:
      return t;
  }
}
```

`src/lib/editorTimeline.ts:85-97` — identical change to its two cases (keep the `ZoomEasing | undefined` parameter and the default branch).

At `t = 0.5`: old easeOut = 0.75, new easeOut ≈ 0.969 — the zoom covers almost the whole distance in the first half of the transition and spends the second half settling. That asymmetry is what makes a push-in feel immediate yet smooth.

## Repo conventions to follow

- Keep the two implementations character-identical in their case bodies (they are deliberate mirrors; see plan 007 for the same duplication pattern).
- Callers already clamp `t` to `[0, 1]` before calling (`shared/utils/interpolation.ts` in plan 006's target code; `src/lib/editorTimeline.ts:541` uses `clamp(...)`), so the curves don't need internal clamping.

## Steps

1. Replace the `easeInOut` and `easeOut` cases in `shared/utils/interpolation.ts:17-20` with the quintic versions above.
2. Replace the same two cases in `src/lib/editorTimeline.ts:87-90` with the identical bodies.

## Boundaries

- Do NOT touch `easeIn` or `linear`.
- Do NOT touch `src/motion/mathUtils.ts` `smoothstep` (used by cursor path smoothing and `CameraTrackingEngine` — different system, not camera zoom).
- Do NOT retime any keyframes or durations — curves only.
- If the code at the cited lines no longer matches the excerpts (drift since commit `fba716f`), STOP and report instead of improvising.

## Verification

- **Mechanical**: `npm run typecheck` → clean; `npx vitest run` → all pass (plan 006's tests assert ranges, not exact eased values, so they stay green); `npm run lint` → clean.
- **Feel check**: in the editor preview with Dynamic Zoom, click-triggered zooms should:
  - Reach ~90%+ of their target scale within the first half of the 0.4s push-in (decisive arrival), then visibly settle during the second half instead of crawling.
  - Zoom-outs should accelerate gently, peak in speed around the middle, and land with a soft tail — no visible "thunk" at the end.
  - Scrub frame-by-frame across a click keyframe: the first animated frames should move noticeably, the last few should barely move.
- **Done when**: mechanical checks pass and both bullets are observed in preview and in an exported file (export must match preview).
