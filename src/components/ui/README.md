# Recordscreen UI Component Library

A world-class React component library built on Radix UI, Tailwind CSS, and class-variance-authority.

## Installation

```bash
cd Recordscreen
npm install
```

## Setup

Import global styles: `import "@/index.css"`

### TooltipProvider
Wrap your app with `<TooltipProvider>` from `@/components/ui/tooltip`.

### Toaster
Add `<Toaster />` from `@/components/ui/toaster` to your root layout.

## Theming

All components use CSS custom properties in `src/index.css`. Override `:root` and `.dark` variables to customize. Dark mode is activated by adding the `dark` class to `<html>`.

### Reduced Motion
Components respect `prefers-reduced-motion: reduce` - all animations and transitions are disabled.

## Accessibility

WCAG 2.1 AA compliant:
- ARIA attributes on all interactive elements
- Keyboard navigation (Enter/Space, Arrow keys, Escape)
- Focus rings: `focus-visible:ring-2 focus-visible:ring-ring`
- Screen reader support with `sr-only` text
- Reduced motion support

## Performance

- `React.memo` on pure components (Badge, Card, Skeleton, TableRow)
- `asChild` pattern via Radix Slot
- `useCallback`/`useMemo` for derived data

## TypeScript

All components export prop types. Use `import type { ButtonProps } from "@/components/ui/button"`.

## Testing

```
npm run test
```

Uses Vitest + React Testing Library. Tests in `src/__tests__/`.

## Storybook

```
npm run storybook
```

Stories in `src/stories/` cover all variants, sizes, states, and dark mode.

## Migration Guide

### Button
- New `loading` prop (replaces manual spinner), `leftIcon`/`rightIcon`, `fullWidth`
- Focus ring: `ring-1` -> `ring-2`

### Input/Textarea
- New `label`, `error`, `description` props with auto-generated IDs

### Dialog
- New `showClose`, `onInteractOutside`, `onEscapeKeyDown` props

### Accordion
- `AccordionTrigger` has `hideIcon` and custom `icon` prop
- `AccordionItem` supports `disabled`

### Select
- `SelectTrigger` has `error` and `placeholder` props

### Badge
- New `size` variant: `sm`, `default`, `lg`

### Slider
- New `step` and `onValueCommit` props

### Form
- `FormMessage` supports `customError` prop
- `FormFieldContext` now exported

### Calendar
- `footer` slot and `onMonthChange` callback added
- Use DayPicker's `disabled`, `fromDate`, `toDate` directly

### Carousel
- New `autoplayInterval`, `pauseOnHover`, `loop`, `onSelect` props

### Toast
- Per-toast `duration` prop
- `actionAltText` for screen readers
- `pauseOnHover` for auto-dismiss

## Contribution

1. Place new components in `src/components/ui/`
2. Use Radix primitives when available
3. Export component, variants (cva), and prop types
4. Add story in `src/stories/` and tests in `src/__tests__/`
5. Run `npm run typecheck` and `npm run lint` before submitting
