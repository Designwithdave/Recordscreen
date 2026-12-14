# Align Inspector Chrome With Semantic Theme Tokens

Written against: `a6c9097` (`Restructure timeline to pro-NLE multi-track layout with stacked track headers and color-coded edges`)

## Evidence chain

- Surface: `src/components/recorder/Editor.tsx` editor route, with the `InspectorPanel` shown through the editor's `activeLibraryTab === "inspector"` branch.
- Problem: The inspector search field uses hardcoded light and dark hex colors plus arbitrary foreground opacity utilities, while the active inspector tab uses a fixed `#0F172A` text color. These values bypass the semantic theme tokens used by the rest of the UI.
- Design evidence: `src/index.css:87-106` defines semantic HSL tokens including `--foreground`, `--input`, `--border`, `--primary`, and `--ring`; `src/components/ui/input.tsx:47` demonstrates the input token pattern; `src/components/ui/segmented-control.tsx:68-70` demonstrates the existing segmented active-state variables.
- Owner: `src/components/recorder/inspector/InspectorPanel.tsx` owns the inspector search and top-level tab chrome.
- Scope and affected surfaces: Inspector search input, clear button context, inspector top-level tab buttons, and both light and dark editor themes.
- Uncertainty: Validate the final active-tab foreground against both `--segmented-active-bg` values. The current tokens define a light gray active background in light mode and white in dark mode, so the plan preserves the existing dark-on-active treatment unless rendered verification shows insufficient contrast.

## Design decision

Make the inspector header use the existing semantic input, border, foreground, muted, primary, and focus-ring tokens instead of hardcoded color values. Keep the current dimensions, labels, tab animation, active background variables, and interaction behavior unchanged. The active tab should use a semantic foreground treatment that remains legible over `var(--segmented-active-bg)` in both themes.

## Reuse

- `border-input`, `bg-transparent` or `bg-input`, `text-foreground`, `placeholder:text-muted-foreground`, `focus-visible:ring-ring`, and `text-primary` from the existing shadcn token aliases.
- `var(--segmented-active-bg)`, `var(--segmented-active-border)`, and `var(--segmented-active-shadow)` already used by the inspector tab highlight.
- Exemplar: `src/components/ui/input.tsx:47` for semantic input styling and `src/components/ui/segmented-control.tsx:68-70` for active segmented-control styling.

## Changes

1. `src/components/recorder/inspector/InspectorPanel.tsx:120-129`
   - Change: Replace `border-black/10`, `bg-foreground/[0.035]`, `text-black/78`, `placeholder:text-foreground/34`, and the `dark:*` hex overrides with semantic token classes. Use the existing input, foreground, muted-foreground, and primary/ring tokens for the default, placeholder, hover/focus, and border states.
   - Preserve: Keep the input height, rounded shape, padding, search placeholder generation, clear-button placement, and focus behavior. Do not change search filtering or state handling.
   - Verify: The search field remains visually distinct and readable in light and dark themes without any `dark:[#...]` or `text-black/*` color classes in this block.

2. `src/components/recorder/inspector/InspectorPanel.tsx:160-163`
   - Change: Replace the fixed active-tab text class `text-[#0F172A]` with a semantic active-state class or token-backed style that is readable over `var(--segmented-active-bg)` in both themes. Keep inactive and hover states token-based.
   - Preserve: Keep the animated highlight element, tab sizing, icon-only presentation, ARIA attributes, and tab switching behavior unchanged.
   - Verify: Switch between light and dark themes and each inspector tab; the active icon remains clearly visible while inactive icons retain the existing muted treatment.

3. `src/components/recorder/inspector/InspectorPanel.tsx:127-128, 146, 170-172`
   - Change: During implementation, compare the inspector header's search field, tab-list background, and active highlight against the semantic token aliases already used elsewhere. Only replace additional hardcoded colors in this header when the replacement is deterministic and uses an existing token; do not introduce new theme variables.
   - Preserve: Keep the existing segmented-control active background, border, shadow, layout, and motion behavior. This change is limited to color ownership, not component redesign.
   - Verify: Search focus, tab selection, hover, and reduced-motion behavior remain unchanged in the editor route.

## Scope

- Inherit: The corrected semantic styling applies whenever `InspectorPanel` renders from the editor's inspector rail selection.
- Verify: Standard and developer recording modes, all visible inspector tabs, light theme, dark theme, search empty/non-empty states, and narrow inspector widths.
- Exclude: Inspector tab content, cursor zoom hierarchy, timeline theming, global token definitions, accessibility semantics, and unrelated dirty worktree changes.

## Validation

- Product: Open a project in the editor, select Inspector, focus the search field, type and clear a query, switch between inspector tabs, and change the theme preference. Expected result: identical behavior with token-consistent, readable chrome.
- Interface: Check light and dark themes; empty and populated search states; active and inactive tabs; keyboard focus; developer mode with the Events tab visible; reduced-motion preference.
- System: Confirm no new color tokens or parallel inspector primitives are introduced; confirm the implementation reuses existing input and segmented-control token conventions.
- Repository: `npm run typecheck` → no TypeScript errors. `npm run lint` → no lint errors. `npm run build` → successful Vite production build.

## Stop conditions

- Stop if the existing segmented active-background tokens do not provide a deterministic readable foreground in both themes; escalate the token decision instead of inventing a new color.
- Stop if the current branch has changed `InspectorPanel.tsx` or the referenced token owners since this plan was written; re-audit the evidence before editing.

## Design documentation

- After acceptance and validation: no design documentation destination currently exists. If the token ownership decision is accepted as a lasting editor rule, record it in a future surface-local design document rather than modifying unrelated documentation.
