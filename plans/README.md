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
| 6 | 006 | Duration-aware zoom keyframe evaluation | HIGH | None | TODO |
| 7 | 007 | Drop superseded return keyframes when triggers stack | HIGH | None (benefits from 006) | TODO |
| 8 | 008 | Stronger easing curves for zoom transitions | MEDIUM | Plan 006 | TODO |
| 9 | 009 | Clamp zoom origins against the target scale | MEDIUM | Plan 006 | TODO |

## Notes

- **Plan 002** and **Plan 005** are complementary: 002 fixes the CSS-level reduced-motion strategy, 005 adds JS-level branching. They don't conflict but 002 should be done first to establish the CSS foundation.
- **Plan 003** is a targeted fix. After it, audit other `whileHover` usages across the codebase for similar issues.
- **Plan 004** is independent and can be done at any time.
- **Dynamic Zoom batch (006–009)** — apply strictly in order 006 → 007 → 008 → 009:
  - 006 fixes the timing model (transitions ignore `keyframe.duration`); it is the single highest-leverage fix and touches both evaluators (`shared/utils/interpolation.ts`, `src/lib/editorTimeline.ts`). 007 (generator merge pass) and 008 (curves) build on timing being correct; 009 edits 006's output directly.
  - 007 is generator-side (`src/lib/zoomKeyframes.ts` + its mirror `renderer/features/zoom/zoomEngine.ts`) and can be applied independently, but its effect is only fully visible once 006 lands.
  - The live zoom engine (`src/zoom-engine/AutoZoomController.ts`) has separate issues (rapid-movement toggle without hysteresis at lines 131–139; `detectElementType` hit-testing capture coordinates against app DOM at lines 48–74) — deferred because `ZoomProvider`/`useDynamicCamera` are not mounted in the product path.
- All plans were written for the weakest executor — every value is inlined and every step is explicit.

## Archived Plans

None.
