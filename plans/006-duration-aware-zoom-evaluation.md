# 006 — Duration-aware zoom keyframe evaluation

- **Status**: TODO
- **Commit**: fba716f
- **Severity**: HIGH
- **Category**: Easing & duration (motion timing model)
- **Estimated scope**: 2 source files, 1 new test file

## Problem

The Dynamic Zoom feature (editor preview + final export) evaluates zoom keyframes by interpolating across the **entire time gap between consecutive keyframes**, ignoring each keyframe's `duration` field. All consumers — `src/lib/renderEngine.ts:296`, `src/export-engine/frameRenderer.ts:343`, `src/lib/videoExportCompositor.ts:388`, `src/lib/timelineState.ts:465`, `renderer/features/zoom/zoomEngine.ts:143` — call the same evaluator, so the broken timing is identical everywhere.

Consequences with the generator's default output (initial anchor at t=0 scale 1, click keyframe at t=T scale 1.85 `duration 0.4`, return at t=T+2.0 scale 1 `duration 0.6`):

1. **Pre-click creep** — from t=0 the camera slowly zooms toward a click that hasn't happened yet (the transition to the click keyframe spans `[0, T]`).
2. **The push-in is mushy** — the intended 0.4s push-in actually lasts `T` seconds.
3. **No hold at peak** — the "hold" window `[T, T+2]` is actually the zoom-OUT (interpolating 1.85 → 1 across it).
4. **Snaps at the tail** — for the last keyframe the state jumps to its own values the frame its time is reached, because the gap-based span ends there.

Current code — `shared/utils/interpolation.ts:71-106`:

```ts
export function evaluateZoomAtTime(
  keyframes: ZoomKeyframe[],
  videoTime: number
): ZoomState {
  if (keyframes.length === 0) return { scale: 1, originX: 50, originY: 50 };

  let beforeIdx = 0;
  for (let i = 0; i < keyframes.length; i++) {
    if (keyframes[i].time <= videoTime) beforeIdx = i;
    else break;
  }

  const before = keyframes[beforeIdx];
  const afterIdx = beforeIdx + 1;

  if (afterIdx >= keyframes.length) {
    return normalizeZoomState(before.scale, before.originX, before.originY);
  }

  const after = keyframes[afterIdx];
  const span = after.time - before.time;

  if (span <= 0) {
    return normalizeZoomState(after.scale, after.originX, after.originY);
  }

  const t = (videoTime - before.time) / span;
  const et = applyEasing(t, after.easing);

  const scale = lerp(before.scale, after.scale, et);
  return normalizeZoomState(
    scale,
    lerp(before.originX, after.originX, et),
    lerp(before.originY, after.originY, et)
  );
}
```

The same gap-span bug exists in the editor timeline's parallel evaluator — `src/lib/editorTimeline.ts:519-554` (inside `evaluateTimelineTransform`):

```ts
  let before = zoomKeyframes[0];
  let after = zoomKeyframes[1];

  for (let index = 0; index < zoomKeyframes.length - 1; index += 1) {
    const current = zoomKeyframes[index];
    const next = zoomKeyframes[index + 1];
    if (time >= current.time && time <= next.time) {
      before = current;
      after = next;
      break;
    }
  }

  const span = after.time - before.time;
  if (span <= 0) {
    return {
      zoom: toFiniteNumber(after.zoom ?? after.scale, 1),
      x: toFiniteNumber(after.x, 50),
      y: toFiniteNumber(after.y, 50),
    };
  }

  const t = clamp((time - before.time) / span, 0, 1);
  const eased = applyEasing(t, after.easing);
```

## Target

Each keyframe owns its transition: **the transition toward a keyframe starts at that keyframe's `time` and lasts its `duration`**, eased with its `easing`. Before a transition starts, the previous keyframe's state is held. Between the end of a transition and the next keyframe, the target state holds (a real hold at peak zoom). If a later keyframe arrives before a duration completes, the transition compresses to the available gap so playback stays continuous.

Target for `shared/utils/interpolation.ts` (replaces the whole `evaluateZoomAtTime` body):

```ts
export function evaluateZoomAtTime(
  keyframes: ZoomKeyframe[],
  videoTime: number
): ZoomState {
  if (keyframes.length === 0) return { scale: 1, originX: 50, originY: 50 };

  let beforeIdx = 0;
  for (let i = 0; i < keyframes.length; i++) {
    if (keyframes[i].time <= videoTime) beforeIdx = i;
    else break;
  }

  // Before (or exactly at) the first keyframe: hold its state. The
  // generator's t=0 anchor makes this the full-screen rest state.
  if (beforeIdx === 0) {
    const first = keyframes[0];
    return normalizeZoomState(first.scale, first.originX, first.originY);
  }

  // `current` owns the transition that starts AT its own time and lasts
  // `current.duration`; `previous` supplies the from-state.
  const current = keyframes[beforeIdx];
  const previous = keyframes[beforeIdx - 1];
  const next = keyframes[beforeIdx + 1];

  // Compress the transition if a later keyframe interrupts it, so playback
  // stays continuous when triggers stack closely.
  const rawDuration = Math.max(0, current.duration);
  const maxSpan = next ? Math.max(0, next.time - current.time) : rawDuration;
  const duration = Math.min(rawDuration, maxSpan);

  if (duration <= 0) {
    return normalizeZoomState(current.scale, current.originX, current.originY);
  }

  const t = Math.max(0, Math.min(1, (videoTime - current.time) / duration));
  const et = applyEasing(t, current.easing);

  const scale = lerp(previous.scale, current.scale, et);
  return normalizeZoomState(
    scale,
    lerp(previous.originX, current.originX, et),
    lerp(previous.originY, current.originY, et)
  );
}
```

Continuity is guaranteed: at `videoTime === current.time`, `t = 0` returns exactly `previous`'s state (matching the hold before it), and after `duration` elapses `t` clamps to 1 and `current`'s state holds until the next keyframe.

Target for `src/lib/editorTimeline.ts` — replace the bracket-search + span block (the `let before = zoomKeyframes[0];` through the `const eased = applyEasing(t, after.easing);` line) with the same structure, adapted to that file's names. `TimelineKeyframe.duration` is optional (normalized to `0` in `normalizeKeyframe`, `src/lib/editorTimeline.ts:176,211`), so a missing duration falls back to the full gap (preserves today's behavior for hand-authored keyframes):

```ts
  const currentIdx = (() => {
    let idx = 0;
    for (let i = 0; i < zoomKeyframes.length; i++) {
      if (zoomKeyframes[i].time <= time) idx = i;
      else break;
    }
    return idx;
  })();

  if (currentIdx === 0) {
    const first = zoomKeyframes[0];
    return {
      zoom: toFiniteNumber(first.zoom ?? first.scale, 1),
      x: toFiniteNumber(first.x, 50),
      y: toFiniteNumber(first.y, 50),
    };
  }

  const current = zoomKeyframes[currentIdx];
  const previous = zoomKeyframes[currentIdx - 1];
  const next = zoomKeyframes[currentIdx + 1];

  const gap = next ? Math.max(0, next.time - current.time) : Infinity;
  const rawDuration = Math.max(0, toFiniteNumber(current.duration, 0));
  const duration = rawDuration > 0 ? Math.min(rawDuration, gap) : gap;

  if (duration <= 0) {
    return {
      zoom: toFiniteNumber(current.zoom ?? current.scale, 1),
      x: toFiniteNumber(current.x, 50),
      y: toFiniteNumber(current.y, 50),
    };
  }

  const t = clamp((time - current.time) / duration, 0, 1);
  const eased = applyEasing(t, current.easing);
  const beforeZoom = toFiniteNumber(previous.zoom ?? previous.scale, 1);
  const afterZoom = toFiniteNumber(current.zoom ?? current.scale, 1);
  const beforeX = toFiniteNumber(previous.x, 50);
  const afterX = toFiniteNumber(current.x, 50);
  const beforeY = toFiniteNumber(previous.y, 50);
  const afterY = toFiniteNumber(current.y, 50);

  return {
    zoom: beforeZoom + (afterZoom - beforeZoom) * eased,
    x: beforeX + (afterX - beforeX) * eased,
    y: beforeY + (afterY - beforeY) * eased,
  };
```

(Keep the function's existing empty-array and single-keyframe guards above this block; keep the final `return` shape identical to today's.)

## Repo conventions to follow

- The evaluator must stay **pure and side-effect free** — its doc comment (`shared/utils/interpolation.ts:64-70`) guarantees identical output for preview and export; preserve that comment.
- Tests live under `src/**/*.test.ts` and run with `npx vitest run` (vitest only includes `src/**` — `vitest.config.ts:14`), so the new test file goes in `src/lib/`, importing `"../../shared/utils/interpolation"`.
- Exemplar of a duration/time-driven unit test style: `src/motion/mathUtils.test.ts`.

## Steps

1. Rewrite `evaluateZoomAtTime` in `shared/utils/interpolation.ts:71-106` to the target above. Do not change `applyEasing`, `lerp`, `clampZoomOrigin`, or `normalizeZoomState` in this plan.
2. Rewrite the interpolation block of `evaluateTimelineTransform` in `src/lib/editorTimeline.ts:519-554` to the target above, keeping the existing guards and return shape.
3. Add `src/lib/zoomEvaluator.test.ts` with these cases (import `evaluateZoomAtTime` and `type ZoomKeyframe` from `"../../shared/utils/interpolation"` re-exported via `"./zoomKeyframes"` — use `import { evaluateZoomAtTime, type ZoomKeyframe } from "../../shared/utils/interpolation";` plus `import type { ZoomEasing } from "../../shared/types";` if needed; check the `ZoomKeyframe` type import path — it is exported from `src/lib/zoomKeyframes.ts:42`):
   - Helper `kf(time, scale, duration, easing = "easeOut"): ZoomKeyframe` with `originX: 50, originY: 50, source: "click"`.
   - **Hold before trigger**: kfs `[kf(0,1,0), kf(5,1.85,0.4), kf(7,1,0.6)]` → `evaluateZoomAtTime(kfs, 2).scale === 1` and `evaluateZoomAtTime(kfs, 4.99).scale === 1`.
   - **Push-in window**: same kfs → at `t=5.2` scale is between 1.3 and 1.8; at `t=5.4` scale `=== 1.85` (approx; assert `> 1.84`); at `t=6.9` scale still `> 1.84` (hold at peak).
   - **Return window + tail**: at `t=7.3` scale between 1.0 and 1.85; at `t=7.6` and `t=30` scale `=== 1`.
   - **Compression**: kfs `[kf(0,1,0), kf(1,2,5), kf(2,1.5,0.4)]` → the second keyframe's effective duration is `1s` (gap), so `evaluateZoomAtTime(kfs, 2).scale` is `≈1.5` (assert `> 1.45`) and `evaluateZoomAtTime(kfs, 1).scale === 1` (transition starts at the keyframe's own time).
   - **Zero duration snaps**: kfs `[kf(0,1,0), kf(3,1.6,0)]` → `evaluateZoomAtTime(kfs, 2.99).scale === 1`, `evaluateZoomAtTime(kfs, 3).scale === 1.6`.

## Boundaries

- Do NOT touch `src/lib/zoomKeyframes.ts` (generator) — that is plan 007.
- Do NOT change `applyEasing` curves — that is plan 008.
- Do NOT change origin clamping (`clampZoomOrigin` / `normalizeZoomState`) — that is plan 009.
- Do NOT touch the live zoom engine under `src/zoom-engine/`.
- No new dependencies. No changes to the `ZoomKeyframe` interface.
- If the code at the cited lines no longer matches the excerpts (drift since commit `fba716f`), STOP and report instead of improvising.

## Verification

- **Mechanical**: `npm run typecheck` → clean; `npx vitest run` → all pass including the new `src/lib/zoomEvaluator.test.ts`; `npm run lint` → clean.
- **Feel check**: open the editor with a recording that contains clicks and Dynamic Zoom enabled. Play at normal speed and confirm:
  - The frame is completely still (1×) in the seconds *before* a click — no anticipatory creep toward the click point.
  - On each click the zoom pushes in decisively (~0.4s) and then **holds** rock-steady at peak instead of immediately starting to drift back out.
  - After the hold (~2s) the zoom eases back out over ~0.6s centered on the click point.
  - The final zoom of the recording eases out smoothly; no single-frame jump.
  - Scrub the timeline just before / after a click keyframe marker: the state right before the click is the resting state, not a partially-zoomed one.
- **Done when**: all mechanical checks pass and every feel-check bullet is observed.
