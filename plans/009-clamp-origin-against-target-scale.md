# 009 — Clamp zoom origins against the target scale, not the animating scale

- **Status**: DONE
- **Commit**: fba716f
- **Severity**: MEDIUM
- **Category**: Physicality & origin (path curvature)
- **Estimated scope**: 1 source file, ~30 lines
- **Depends on**: Plan 006 (rewrites `evaluateZoomAtTime`; this plan edits the result)

## Problem

`shared/utils/interpolation.ts:50-61` clamps the zoom origin with a padding margin computed from the **currently animating scale**:

```ts
/** Keep aggressive zooms focused on a useful region of the frame. */
export function clampZoomOrigin(origin: number, scale: number): number {
  const edgePadding = Math.min(22, Math.max(0, (scale - 1) * 11));
  return Math.max(edgePadding, Math.min(100 - edgePadding, origin));
}

function normalizeZoomState(scale: number, originX: number, originY: number): ZoomState {
  return {
    scale,
    originX: clampZoomOrigin(originX, scale),
    originY: clampZoomOrigin(originY, scale),
  };
}
```

`evaluateZoomAtTime` calls `normalizeZoomState` on the **interpolated** state every frame, so as the scale animates 1 → 1.85 the allowed padding grows from 0% to ~9.35%. A click near a screen edge therefore gets its focus point **dragged toward the frame center mid-zoom**: the origin the camera is heading toward changes while the camera is in flight, producing a curved, swooping path on exactly the most noticeable zooms (edge clicks), instead of a single straight eased line to a fixed target.

## Target

Resolve each keyframe's origin clamp **once, against that keyframe's own final scale**, then interpolate between the two fixed endpoint states. The animated path becomes a straight eased line; edge zooms head directly to their (pre-clamped) focus point.

In `shared/utils/interpolation.ts`, after plan 006's rewrite:

1. Add a per-keyframe state resolver (this is the correct pattern already used in `src/hooks/useEventDrivenCursor.ts:430-431`, which clamps with `clampZoomOrigin(x, clickScale)` — the *target* scale):

```ts
/** Resolve a keyframe's resting zoom state with origins clamped for its FINAL scale. */
function keyframeState(k: ZoomKeyframe): ZoomState {
  return {
    scale: k.scale,
    originX: clampZoomOrigin(k.originX, k.scale),
    originY: clampZoomOrigin(k.originY, k.scale),
  };
}
```

2. In `evaluateZoomAtTime` (plan 006's version), replace every `normalizeZoomState(...)` call and the per-frame lerp with endpoint resolution:

```ts
  if (beforeIdx === 0) {
    return keyframeState(keyframes[0]);
  }

  const current = keyframes[beforeIdx];
  const previous = keyframes[beforeIdx - 1];
  const next = keyframes[beforeIdx + 1];

  const rawDuration = Math.max(0, current.duration);
  const maxSpan = next ? Math.max(0, next.time - current.time) : rawDuration;
  const duration = Math.min(rawDuration, maxSpan);

  if (duration <= 0) {
    return keyframeState(current);
  }

  const t = Math.max(0, Math.min(1, (videoTime - current.time) / duration));
  const et = applyEasing(t, current.easing);

  const from = keyframeState(previous);
  const to = keyframeState(current);
  return {
    scale: lerp(from.scale, to.scale, et),
    originX: lerp(from.originX, to.originX, et),
    originY: lerp(from.originY, to.originY, et),
  };
```

3. Delete the now-unused `normalizeZoomState` helper. Keep `clampZoomOrigin` exported and unchanged — it has external consumers (`src/hooks/useEventDrivenCursor.ts:367-368, 430-431`).

4. Update the `evaluateZoomAtTime` doc comment to note: "Origins are clamped per keyframe against that keyframe's final scale, so transitions are straight eased lines between fixed endpoints."

## Repo conventions to follow

- Exemplar of the correct target-scale clamping pattern: `src/hooks/useEventDrivenCursor.ts:430-431` — `clampZoomOrigin(x, clickScale)`.
- `clampZoomOrigin`'s formula stays exactly `Math.min(22, Math.max(0, (scale - 1) * 11))` — this plan changes *when* it is applied, not what it computes.

## Steps

1. Add `keyframeState` next to `clampZoomOrigin` in `shared/utils/interpolation.ts`.
2. Rewire `evaluateZoomAtTime` per the target above.
3. Remove `normalizeZoomState`.
4. Extend `src/lib/zoomEvaluator.test.ts` (from plan 006) with an edge case: keyframes `[kf(0,1,0), {time: 1, originX: 2, originY: 50, scale: 1.85, duration: 0.4, easing: "easeOut", source: "click"}]` — the target origin for scale 1.85 clamps to `≈ 9.35` padding. Assert `evaluateZoomAtTime(kfs, 1.4).originX` is `> 9` and `< 9.4`, and that it is **constant** across the second half of the transition (e.g. equal at `t=1.3` and `t=1.4` to within `0.001` after easing saturates — use `t=1.4` and `t=1.5`).

## Boundaries

- Do NOT change `clampZoomOrigin`'s formula or signature.
- Do NOT touch `src/lib/editorTimeline.ts` (its evaluator never clamps origins — out of scope).
- Do NOT touch `src/hooks/useEventDrivenCursor.ts` beyond citing it as the exemplar.
- Do NOT retime keyframes or change easing curves (plans 006/008 own those).
- If plan 006 has not been applied, STOP — this plan edits its output.
- If the code at the cited lines no longer matches the excerpts (drift since commit `fba716f`), STOP and report instead of improvising.

## Verification

- **Mechanical**: `npm run typecheck` → clean (especially no unused-symbol error for the deleted `normalizeZoomState`); `npx vitest run` → all pass including the new edge-origin case; `npm run lint` → clean.
- **Feel check**: in the editor preview with Dynamic Zoom, click near a screen corner/edge and confirm:
  - The camera flies in a **straight line** to its landing point — no mid-zoom curve bending back toward center.
  - The landing point still respects the edge margin (focus isn't clipped off-frame).
  - Center-screen clicks are unaffected.
- **Done when**: mechanical checks pass and edge-click zooms show a single straight flight path.
