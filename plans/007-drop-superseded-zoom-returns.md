# 007 — Drop superseded return keyframes when triggers stack

- **Status**: DONE
- **Commit**: fba716f
- **Severity**: HIGH
- **Category**: Interruptibility (mid-motion retargeting / zoom pumping)
- **Estimated scope**: 2 source files (same function duplicated), ~40 lines each

## Problem

The zoom keyframe generator emits an independent `return` keyframe (scale 1) for every trigger: each click gets a push-in at `click.t` and a return at `click.t + clickHoldSecs` (`src/lib/zoomKeyframes.ts:222-244`). The merge pass only collapses keyframes that land within **0.3s** of each other, so when a second click fires *inside* the first click's 2s hold, both returns survive.

Resulting keyframe sequence for clicks at t=1 and t=2 (default options):

```
in(1.85) @ 1,  in(1.85) @ 2,  return(1) @ 3,  return(1) @ 4
```

The evaluator interpolates through all four: the camera pushes in at 1, re-peaks at 2, then **dips back toward 1× at 3** (the first click's return) before the second return at 4 — visible in→out→in pumping whenever the user clicks more often than once per 2 seconds. This affects both the preview and the export, and it applies identically to stacked scroll/hover/dwell triggers.

There are TWO copies of the merge routine; both must be fixed:

- `src/lib/zoomKeyframes.ts:622-663` (`ZoomKeyframeGenerator._sortAndMerge`)
- `renderer/features/zoom/zoomEngine.ts:248-265` (module-level `_sortAndMerge`)

Current code — `src/lib/zoomKeyframes.ts:622-663`:

```ts
  private _sortAndMerge(frames: ZoomKeyframe[], duration: number): ZoomKeyframe[] {
    const sorted = [...frames].sort((a, b) => a.time - b.time);
    const merged: ZoomKeyframe[] = [];
    const MERGE_WINDOW = 0.3;

    // Priority ordering for conflict resolution (higher = wins)
    const priority: Record<ZoomKeyframe["source"], number> = {
      initial: 0,
      return: 1,
      follow: 2,
      motionIntent: 3,
      dwell: 4,
      scroll: 4,
      hover: 5,
      click: 6,
    };

    for (const frame of sorted) {
      const clampedTime = Math.max(0, Math.min(duration, frame.time));
      const f = { ...frame, time: clampedTime };

      if (merged.length > 0) {
        const last = merged[merged.length - 1];
        if (
          Math.abs(last.time - f.time) < MERGE_WINDOW &&
          last.source !== "initial" &&
          f.source !== "initial"
        ) {
          // Keep the higher-priority / higher-scale frame
          const lastPri = priority[last.source] ?? 0;
          const fPri = priority[f.source] ?? 0;
          if (fPri > lastPri || (fPri === lastPri && f.scale > last.scale)) {
            merged[merged.length - 1] = f;
          }
          continue;
        }
      }

      merged.push(f);
    }

    return merged;
  }
```

Also: the JSDoc for `clickHoldSecs` says `@default 3.0` but the constructor uses `2.0` (`src/lib/zoomKeyframes.ts:95-98` vs `:183`). Behavior stays 2.0; fix the doc.

## Target

A `return` keyframe is only committed once the merge pass knows that **no stronger trigger lands before it would start**. While scanning the sorted frames, hold each `return` back as `pendingReturn`:

- A later `return` replaces (and thereby drops) an older pending one — the older one belonged to a trigger that has been superseded.
- A trigger keyframe (`scale > 1`, source ≠ `"follow"`) whose time is **before** the pending return's time cancels the pending return entirely: that earlier zoom's exit has been superseded by a new push-in, so dropping the return removes the dip. The new trigger's own return (later in the sorted stream) will bring the zoom back down.
- Any frame arriving at or after the pending return's time flushes it into the output first, preserving order.

Target code for `src/lib/zoomKeyframes.ts` (replace the loop inside `_sortAndMerge`; keep the sort, the `MERGE_WINDOW`, and the `priority` map exactly as they are):

```ts
    let pendingReturn: ZoomKeyframe | null = null;

    for (const frame of sorted) {
      const clampedTime = Math.max(0, Math.min(duration, frame.time));
      const f = { ...frame, time: clampedTime };

      // Hold returns back until we know no newer trigger lands inside
      // their hold window (a newer return supersedes an older pending one).
      if (f.source === "return") {
        pendingReturn = f;
        continue;
      }

      if (
        pendingReturn !== null &&
        f.scale > 1 &&
        f.source !== "follow" &&
        f.time < pendingReturn.time
      ) {
        // A stronger trigger fired before this return would start — the
        // earlier zoom's exit is superseded, so drop the return to avoid
        // an in→out→in dip.
        pendingReturn = null;
      }

      if (pendingReturn !== null && f.time >= pendingReturn.time) {
        merged.push(pendingReturn);
        pendingReturn = null;
      }

      if (merged.length > 0) {
        const last = merged[merged.length - 1];
        if (
          Math.abs(last.time - f.time) < MERGE_WINDOW &&
          last.source !== "initial" &&
          f.source !== "initial"
        ) {
          const lastPri = priority[last.source] ?? 0;
          const fPri = priority[f.source] ?? 0;
          if (fPri > lastPri || (fPri === lastPri && f.scale > last.scale)) {
            merged[merged.length - 1] = f;
          }
          continue;
        }
      }

      merged.push(f);
    }

    if (pendingReturn !== null) merged.push(pendingReturn);

    return merged;
```

For clicks at t=1 and t=2 this now yields `in @ 1, in @ 2, return @ 4` — a sustained zoom through both clicks and a single clean exit.

Apply the same change to `renderer/features/zoom/zoomEngine.ts:248-265`, keeping that file's local style (inline `0.3` literal, `Record<string, number>` priority map, no `MERGE_WINDOW` constant, `for (const frame of sorted)` with `const f = { ...frame, time: ... }`):

```ts
function _sortAndMerge(frames: ZoomKeyframe[], duration: number): ZoomKeyframe[] {
  const priority: Record<string, number> = { initial: 0, return: 1, follow: 2, motionIntent: 3, dwell: 4, scroll: 4, hover: 5, click: 6 };
  const sorted = [...frames].sort((a, b) => a.time - b.time);
  const merged: ZoomKeyframe[] = [];
  let pendingReturn: ZoomKeyframe | null = null;
  for (const frame of sorted) {
    const f = { ...frame, time: Math.max(0, Math.min(duration, frame.time)) };
    if (f.source === "return") { pendingReturn = f; continue; }
    if (pendingReturn !== null && f.scale > 1 && f.source !== "follow" && f.time < pendingReturn.time) {
      pendingReturn = null;
    }
    if (pendingReturn !== null && f.time >= pendingReturn.time) {
      merged.push(pendingReturn);
      pendingReturn = null;
    }
    if (merged.length > 0) {
      const last = merged[merged.length - 1];
      if (Math.abs(last.time - f.time) < 0.3 && last.source !== "initial" && f.source !== "initial") {
        const lp = priority[last.source] ?? 0;
        const fp = priority[f.source] ?? 0;
        if (fp > lp || (fp === lp && f.scale > last.scale)) merged[merged.length - 1] = f;
        continue;
      }
    }
    merged.push(f);
  }
  if (pendingReturn !== null) merged.push(pendingReturn);
  return merged;
}
```

Doc fix in `src/lib/zoomKeyframes.ts:95-98` — change `@default 3.0` to `@default 2.0` (matches the constructor at line 183; no behavior change):

```ts
  /**
   * Seconds after a click to hold the zoom at full scale.
   * After this, the session enters an idle grace period before fading out.
   * @default 2.0
   */
  clickHoldSecs?: number;
```

## Repo conventions to follow

- `renderer/features/zoom/zoomEngine.ts` is a deliberately compact mirror of the generator (same priority map, same 0.3s merge window) — keep the two in lockstep, differing only in formatting.
- The generator's options JSDoc `@default` values must always match the constructor fallbacks (all others currently do).

## Steps

1. In `src/lib/zoomKeyframes.ts`, replace the body of `_sortAndMerge`'s loop as shown, keeping the method private and its signature unchanged.
2. In `renderer/features/zoom/zoomEngine.ts`, replace `_sortAndMerge` with the compact version shown.
3. Fix the `clickHoldSecs` JSDoc default in `src/lib/zoomKeyframes.ts:98` from `3.0` to `2.0`.

## Boundaries

- Do NOT change the evaluator (`shared/utils/interpolation.ts`) — that is plan 006.
- Do NOT change trigger emission (clicks/scrolls/hover/dwell/motionIntent/follow keyframe creation) — only the merge pass.
- Do NOT change default option values (behavior stays identical for non-stacked triggers).
- Do NOT touch `src/zoom-engine/` or any UI component.
- If the code at the cited lines no longer matches the excerpts (drift since commit `fba716f`), STOP and report instead of improvising.

## Verification

- **Mechanical**: `npm run typecheck` → clean; `npm run lint` → clean; `npx vitest run` → all pass.
- **Unit check (quick, optional)**: in a scratch script or test, build a `CursorDataset`-shaped input is heavy; instead reason over `_sortAndMerge` directly if it were exported — it is private, so rely on the feel check.
- **Feel check**: record (or open a recording with) a sequence where you click the same spot 3 times about 1 second apart, then export with Dynamic Zoom on:
  - The camera pushes in on the first click and **stays zoomed** through the second and third clicks — no dip toward 1× between clicks.
  - A single zoom-out happens after the last click's hold (~2s later), not three separate outs.
  - With clicks spaced >2.5s apart, behavior is unchanged from before (in → hold → out per click).
- **Done when**: mechanical checks pass, the stacked-click recording shows one sustained zoom with a single exit, and spaced-click recordings behave as before.
