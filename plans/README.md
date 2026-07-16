# Animation Improvement Plans

Generated from the `improve-animations` audit at commit `4dbbd99`.

## Execution Order

| Order | Plan | Title | Severity | Dependencies | Status |
|-------|------|-------|----------|--------------|--------|
| 1 | 001 | Replace `transition: all` on range/switch | HIGH | None | TODO |
| 2 | 002 | Make `prefers-reduced-motion` selective | MEDIUM | None | TODO |
| 3 | 003 | Add hover media query to CursorThemeGallery | MEDIUM | None | TODO |
| 4 | 004 | Convert toast keyframes to transitions | LOW | None | TODO |
| 5 | 005 | Add `useReducedMotion()` to key components | LOW | Plan 002 (reduced-motion strategy) | TODO |

## Notes

- **Plan 002** and **Plan 005** are complementary: 002 fixes the CSS-level reduced-motion strategy, 005 adds JS-level branching. They don't conflict but 002 should be done first to establish the CSS foundation.
- **Plan 003** is a targeted fix. After it, audit other `whileHover` usages across the codebase for similar issues.
- **Plan 004** is independent and can be done at any time.
- All plans were written for the weakest executor — every value is inlined and every step is explicit.

## Archived Plans

None.
