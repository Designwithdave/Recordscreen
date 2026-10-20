# Clarify Cursor Zoom Inspector Hierarchy

Written against: `a6c9097` (`Restructure timeline to pro-NLE multi-track layout with stacked track headers and color-coded edges`)

## Evidence chain

- Surface: `src/components/recorder/Editor.tsx` editor route with the Inspector rail selected, then the Cursor tab and `cursor-zoom` section expanded.
- Problem: `CursorTab` places the Zoom enablement controls, presets, three zoom sliders, smoothing configuration, and trail toggle inside one collapsible section. The only internal grouping is a single top border before the profile/sliders block, so related controls are not visually separated.
- Design evidence: `src/components/recorder/SidebarSection.tsx:23-55` is the existing collapsible inspector section owner; `src/components/recorder/inspector/CameraTab.tsx:42-219` establishes separate titled `SidebarSection` groups for related camera behavior, zoom, and advanced settings; `CursorTab.tsx:194-302` is the affected Zoom section.
- Owner: `src/components/recorder/inspector/CursorTab.tsx` owns Cursor Zoom content; `SidebarSection` owns the outer collapsible section and expansion behavior.
- Scope and affected surfaces: The expanded `cursor-zoom` content in the Cursor inspector, including its search-filtered presentation and browser-fallback disabled state.
- Uncertainty: Validate the grouping at the actual inspector width. If the added labels cause clipping or excessive scroll depth, adjust only spacing and label treatment while retaining the three-group structure.

## Design decision

Retain one collapsible `SidebarSection` with `sectionId="cursor-zoom"`, but organize its contents into three clearly labeled internal groups: **Zoom Behavior**, **Zoom Amounts**, and **Motion Smoothing**. Use existing lightweight text and border treatments from the inspector rather than adding a new component. Keep all existing controls, values, handlers, disabled states, search keywords, and defaults unchanged.

## Reuse

- Existing `SidebarSection` for the outer Zoom section and persisted expansion state.
- Existing inspector spacing, `border-t border-border/20`, `text-[10px]`/`text-[11px]` labels, `Slider`, `Switch`, and native select/input controls.
- Exemplar: `src/components/recorder/inspector/CameraTab.tsx:44-219` for related settings separated into titled inspector sections.
- Exemplar: `src/components/recorder/SidebarSection.tsx:44-53` for the existing inner section spacing and divider convention.

## Changes

1. `src/components/recorder/inspector/CursorTab.tsx:194-302`
   - Change: Preserve the outer `SidebarSection` and split its children into three internal groups in this order: **Zoom Behavior**, **Zoom Amounts**, and **Motion Smoothing**. Add concise, visually subordinate group labels using the existing inspector typography; use dividers and spacing to distinguish groups without creating nested collapsible sections.
   - Preserve: Keep `sectionId="cursor-zoom"`, `shouldShowSection("zoom", ...)`, the section title/description, icon, expansion callbacks, and all existing control order within each group.
   - Verify: Expanding/collapsing Zoom still uses the same persisted section ID and the complete control set remains available.

2. `src/components/recorder/inspector/CursorTab.tsx:203-219`
   - Change: Place **Follow Cursor** and **Track During Zoom** under the **Zoom Behavior** label, keeping the current prominent rounded container for Follow Cursor and the existing disabled logic for browser fallback and disabled dependent controls.
   - Preserve: Keep the browser-fallback lock message, `autoZoom` and `followCursorZoom` handlers, switch scale, explanatory copy, and opacity treatment unchanged.
   - Verify: In browser fallback, both controls communicate their existing unavailable/disabled state; in native mode, toggles remain functional.

3. `src/components/recorder/inspector/CursorTab.tsx:220-263`
   - Change: Place the profile selector plus Click zoom, Idle zoom, and Click hold controls under **Zoom Amounts**. Keep the existing profile grid and value/slider layout, adding only the group heading and balanced vertical spacing.
   - Preserve: Keep all slider ranges, steps, fill variants, displayed units, profile labels, `onZoomProfileSelect`, and the existing divider before this group.
   - Verify: Selecting a profile and moving any zoom slider updates the same values and does not alter the section's search visibility.

4. `src/components/recorder/inspector/CursorTab.tsx:264-301`
   - Change: Place Algorithm, Max lag, Velocity awareness, and Ghost trail under **Motion Smoothing**. Use one consistent group wrapper so the two-column controls and the two full-width controls read as one related configuration area.
   - Preserve: Keep the native select and numeric input behavior, value clamping, velocity-awareness explanation, ghost-trail copy, and all existing callbacks unchanged.
   - Verify: The group remains readable at the supported inspector width and no control or helper text overflows horizontally.

5. `src/components/recorder/inspector/CursorTab.tsx:68-75, 194-202`
   - Change: Extend the Zoom section's existing searchable keyword list only if the new visible group labels are not already matched by the current terms; use the exact labels `Zoom Behavior`, `Zoom Amounts`, and `Motion Smoothing` if additions are needed.
   - Preserve: Keep all existing search terms (`zoom`, `follow cursor`, `track during zoom`, and the current description phrase) so existing queries continue to reveal the section.
   - Verify: Searching each new group label reveals the Zoom section, while unrelated searches continue to hide it.

## Scope

- Inherit: The hierarchy applies to every `CursorTab` render, including standard and developer editor modes.
- Verify: Native mode, browser fallback, expanded and collapsed Zoom states, inspector search, narrow inspector width, light and dark themes, and reduced-motion preference.
- Exclude: Cursor Pointer and Animation sections, zoom algorithm behavior, control values, state management, global typography, token definitions, and new reusable primitives.

## Validation

- Product: Open the editor Inspector, select Cursor, expand Zoom, and confirm the three labeled groups make the controls' relationships clear without changing any setting behavior.
- Interface: Check the expanded and collapsed section; search for `zoom`, `zoom behavior`, `zoom amounts`, and `motion smoothing`; test native and browser-fallback states; inspect at the supported narrow sidebar width; verify light/dark themes.
- System: Confirm the outer `SidebarSection` remains the sole collapsible owner, no duplicate control is introduced, and existing `Slider`, `Switch`, label, and input patterns are reused.
- Repository: `npm run typecheck` → no TypeScript errors. `npm run lint` → no lint errors. `npm run build` → successful Vite production build.

## Stop conditions

- Stop if the grouped labels require changes to the search architecture or section expansion model; keep this change presentation-only and re-audit the scope.
- Stop if the actual inspector width cannot display the groups without clipping; adjust the visual treatment or escalate a layout decision rather than removing controls.

## Design documentation

- After acceptance and validation: no design documentation destination currently exists. If accepted as a reusable inspector convention, record the grouping rule in a future surface-local design document.
