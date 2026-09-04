# Editor UI Audit — ScreenStudio

## Design language
- **Audited surface:** Post-recording editor (`/editor/:id` route), composed by `src/components/recorder/Editor.tsx`.
- **Design sources:**
  - `src/index.css` — elevation palette (`--bg-primary`, `--panel-bg`, `--border-color`), typography, radii, shadows, animation tokens, shadcn HSL tokens, and timeline-specific tokens.
  - `tailwind.config.js` — globally zeroed border radii; color aliases map to HSL tokens.
  - Component conventions: Tailwind utility classes, CSS custom classes (`editor-panel`, `nle-*`, `timeline-*`), and inline `style={{...}}` objects are all used.
- **Documented decisions:**
  - The editor timeline is intentionally dark even when the app shell is in light mode, to keep footage, markers, and track accents legible (`src/index.css:4354-4355`).
- **Governing owners and consumers:**
  - `src/index.css` owns tokens.
  - `src/components/recorder/Editor.tsx` owns the editor chrome, preview, and timeline dock layout.
  - `src/components/recorder/inspector/InspectorPanel.tsx` owns the right inspector chrome.
  - `src/components/recorder/inspector/CursorTab.tsx` owns cursor inspector content.
- **Explicit exceptions:**
  - Editor timeline is intentionally locked to a dark palette regardless of app theme (`src/index.css:4354-4355`).

## Findings

| # | Problem | Evidence | Proposed change | Scope | Confidence |
| --- | --- | --- | --- | --- | --- |
| 1 | **Inspector search input and active tab bypass the token system.** The search field hardcodes dark-mode hex colors (`#334155`, `#1F2937`, `#F8FAFC`, `#94A3B8`) and uses arbitrary `bg-foreground/[0.035]` opacity utilities. The active tab icon uses a fixed `#0F172A` color instead of a semantic token. | `src/components/recorder/inspector/InspectorPanel.tsx:121-129` (search input), `InspectorPanel.tsx:160-163` (active tab icon). Existing semantic tokens: `--input`, `--border`, `--foreground`, `--primary`, `--ring`, `--segmented-active-bg`. | Replace hardcoded hex and arbitrary opacity utilities with semantic tokens: `bg-input`, `border-border`, `text-foreground`, `placeholder:text-muted-foreground`, `focus:border-primary`. For the active tab, derive text color from the segmented active background token or use `text-primary`. | Inspector panel chrome | High |
| 2 | **Cursor › Zoom inspector section is overloaded and lacks visual hierarchy.** A single `SidebarSection` packs a toggle, a switch, a profile button grid, three sliders, an algorithm dropdown, a numeric input, another slider, and a final switch with minimal grouping. | `src/components/recorder/inspector/CursorTab.tsx:200-303`. The section uses only one `border-t` separator between the first three controls and the rest. | Split the section into three grouped subsections with consistent subheadings: **Zoom Behavior** (Follow Cursor, Track During Zoom, Profile), **Zoom Amounts** (Click zoom, Idle zoom, Click hold), and **Motion Smoothing** (Algorithm, Max lag, Velocity awareness, Ghost trail). Use `SidebarSection` nesting or small labeled cards. | Cursor inspector panel | Medium |
| 3 | **Editor timeline hardcodes a dark palette instead of reusing its own CSS variables.** The stylesheet defines `--timeline-*` tokens for both light and dark modes (`src/index.css:121-132` and `:189-221`), but `.editor-timeline-zone` overrides every surface with literal hex values (`#18181b`, `#09090b`, `#27272a`, etc.) and ignores the token layer. | `src/index.css:4354-4404` (`.editor-timeline-zone` hardcoded palette). Dark timeline tokens already exist at `:189-221` (`--timeline-shell-bg`, `--timeline-toolbar-bg`, `--timeline-scroll-bg`, `--timeline-sidebar-bg`, `--timeline-track-bg`, etc.). | Map the hardcoded hex values in `.editor-timeline-zone` to the existing dark timeline tokens. Preserve the intentional dark behavior documented at `:4354-4355`, but make the implementation maintainable and consistent with the token system. | Editor timeline theming | High |

## Improve first

**Finding #1 — Inspector search input and active tab token drift.**

This is the highest-leverage fix because:
- It is self-contained (one component, ~15 lines).
- It is high-confidence: the contract violation is direct and the tokens already exist.
- It removes hardcoded light/dark branches, which is the most common source of future theme regressions in this codebase.
- It establishes a clean pattern for the rest of the inspector tabs.

After this, **Finding #3** (timeline token drift) would be the next best because it touches a large visible surface and has the same root cause: hardcoded values bypassing existing tokens.
