# Animation Improvement Plans

Generated from the `improve-animations` audit at commit `4dbbd99` (plans 001–005, UI motion) and commit `fba716f` (plans 006–009, Dynamic Zoom camera motion).

## Execution Order

| Order | Plan | Title | Severity | Dependencies | Status |
|-------|------|-------|----------|--------------|--------|
| 1 | 001 | Replace `transition: all` on range/switch | HIGH | None | TODO |
| 2 | 002 | Make `prefers-reduced-motion` selective | MEDIUM | None | TODO |
| 3 | 003 | Add hover media query to CursorThemeGallery | MEDIUM | None | TODO |
| 4 | 004 | Convert toast keyframes to transitions | LOW | None | TODO |
| 5 | 005 | Add `useReducedMotion()` to key components | LOW | Plan 002 (reduced-motion strategy) | TODO |
| 6 | 006 | Duration-aware zoom keyframe evaluation | HIGH | None | **DONE** |
| 7 | 007 | Drop superseded return keyframes when triggers stack | HIGH | None (benefits from 006) | **DONE** |
| 8 | 008 | Stronger easing curves for zoom transitions | MEDIUM | Plan 006 | **DONE** |
| 9 | 009 | Clamp zoom origins against the target scale | MEDIUM | Plan 006 | **DONE** |

## Notes

- **Plan 002** and **Plan 005** are complementary: 002 fixes the CSS-level reduced-motion strategy, 005 adds JS-level branching. They don't conflict but 002 should be done first to establish the CSS foundation.
- **Plan 003** is a targeted fix. After it, audit other `whileHover` usages across the codebase for similar issues.
- **Plan 004** is independent and can be done at any time.

## Dynamic Zoom batch (006–009) — completed

All four plans were applied together, plus fixes the plans did not anticipate. Notes for future readers:

- **One evaluator, not three.** 006 was originally scoped to patch `shared/utils/interpolation.ts` *and* `src/lib/editorTimeline.ts`. Instead the `editorTimeline.ts` copy was deleted and `evaluateTimelineTransform` now delegates to the canonical `evaluateZoomAtTime`, so the two cannot drift. `evaluateCameraMotionAtTime` in `src/features/editor/camera/cameraMotionTypes.ts` still carries its own easing copy — it is a separate system (whole-canvas pan/zoom) and was left alone.
- **006's test expectations were superseded by 008.** The plan's ranges assumed quadratic easing; with the quintic curves from 008 the push-in reaches ~97% of its distance at the midpoint rather than 75%. `src/lib/zoomEvaluator.test.ts` asserts the actual intended property (decisive arrival) instead of the plan's stale numbers.
- **007's target had a residual hole.** Flushing a pending `return` immediately before the priority comparison let a `follow` frame on the same tick outrank it, and the fix in this repo was made at the source instead: `_buildFollowKeyframes` now treats `return` frames as occupied, so follow never enters a hold window in the first place.
- **Additional generator fixes not in any plan:**
  - `follow` keyframes were outranking `return` frames in the merge table and were *exempt* from the occupancy check, so ~60% of click returns were deleted outright and recordings opened and closed at 1.10×.
  - `_ensureTerminalRest` appends a closing return so a recording cannot end mid-zoom.
  - Hover and dwell fallbacks no longer treat "still since sample 0" as a pause — at t=0 there is no evidence of when the cursor arrived, and this was opening every recording already magnified.
  - Hover/dwell keyframes are emitted at *confirmation* time rather than span start, and dwell keeps a separate raw `startTime` so its own hover-suppression check matches.
  - `interpolateGaps` no longer synthesizes samples across gaps over 0.5s; a long stall used to become a fabricated straight-line glide that read as slow motion and produced phantom hover/dwell/follow triggers.
  - `enableFollow` now defaults to **false**. A permanent ~1.1× follow cropped the frame for the whole recording and was the single largest source of keyframes.

## Dead code removed

The following were deleted as unreachable (zero importers outside their own tests):

- `src/zoom-engine/` — a six-preset live-camera state machine that was never mounted. Its config was the target of the Zoom settings panel, which is why every control on that panel was inert.
- `src/hooks/useCursorEngine.ts`, `src/hooks/useCanvasCursorRecorder.ts` — the only consumers of the above.
- `src/lib/zoomSuggestionUtils.ts` — 446 lines ported from an unrelated project ("OpenScreen"); nothing referenced it.
- `src/zoom-engine/engine.test.ts` — tested only the deleted state machine.

`src/lib/cursorEngine.ts` looks related but is **not** dead: it exports cursor event types consumed by `cursorDataset.ts`, `useHybridRecorder.ts` and `Editor.tsx`.

## Archived Plans

None.