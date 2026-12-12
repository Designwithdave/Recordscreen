import * as React from "react"
import * as SliderPrimitive from "@radix-ui/react-slider"

import { cn } from "@/lib/utils"

type SliderFillVariant = "cool" | "warm"

export interface SliderProps
  extends React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> {
  fillVariant?: SliderFillVariant
  tickCount?: number
  /** Step size for keyboard/pointer interactions (default 1) */
  step?: number
  /** Callback when dragging ends (committed value) */
  onValueCommit?: (value: number[]) => void
}

const Slider = React.forwardRef<
  React.ElementRef<typeof SliderPrimitive.Root>,
  SliderProps
>(({ className, fillVariant = "cool", tickCount = 0, step = 1, ...props }, ref) => {
  const ticks = tickCount > 1 ? Array.from({ length: tickCount }) : []

  return (
    <SliderPrimitive.Root
      ref={ref}
      className={cn(
        "group relative flex w-full touch-none select-none items-center py-1",
        className
      )}
      step={step}
      {...props}
    >
      <SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-[var(--track)]">
        {ticks.length > 0 && (
          <div className="pointer-events-none absolute inset-x-1 top-1/2 z-[1] flex -translate-y-1/2 justify-between">
            {ticks.map((_, index) => (
              <span
                key={index}
                className="h-2 w-px rounded-full bg-[var(--line-strong)]"
              />
            ))}
          </div>
        )}
        <SliderPrimitive.Range
          data-fill={fillVariant}
          className="absolute h-full rounded-full bg-[var(--accent)]"
        />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        className="block h-[18px] w-[18px] rounded-full border border-[var(--line-strong)] bg-white shadow-[0_1px_4px_rgba(0,0,0,0.24)] transition duration-150 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-110 disabled:pointer-events-none disabled:opacity-50"
        aria-label="Slider thumb"
      />
    </SliderPrimitive.Root>
  )
})
Slider.displayName = SliderPrimitive.Root.displayName

export { Slider }

