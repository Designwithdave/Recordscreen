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
      <SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-black/[0.08] shadow-[inset_0_1px_1px_rgba(255,255,255,0.06)] dark:bg-white/10">
        {ticks.length > 0 && (
          <div className="pointer-events-none absolute inset-x-1 top-1/2 z-[1] flex -translate-y-1/2 justify-between">
            {ticks.map((_, index) => (
              <span
                key={index}
                className="h-2 w-px rounded-full bg-black/15 dark:bg-white/15"
              />
            ))}
          </div>
        )}
        <SliderPrimitive.Range
          className={cn(
            "absolute h-full rounded-full shadow-[0_0_14px_rgba(103,232,249,0.28)]",
            fillVariant === "warm"
              ? "bg-[linear-gradient(90deg,#fb923c_0%,#f472b6_100%)] shadow-[0_0_14px_rgba(251,146,60,0.28)]"
              : "bg-[linear-gradient(90deg,#60a5fa_0%,#67e8f9_100%)]"
          )}
        />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        className="block h-4 w-[18px] rounded-full border border-border/35 bg-white shadow-[0_6px_18px_rgba(15,23,42,0.35)] transition duration-150 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background active:scale-110 disabled:pointer-events-none disabled:opacity-50"
        aria-label="Slider thumb"
      />
    </SliderPrimitive.Root>
  )
})
Slider.displayName = SliderPrimitive.Root.displayName

export { Slider }

