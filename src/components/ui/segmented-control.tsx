import * as React from "react"
import { motion } from "framer-motion"

import { cn, getReducedMotion } from "@/lib/utils"

type SegmentedOption<T extends string> = {
  label: string
  value: T
  /** Disable this option */
  disabled?: boolean
}

export interface SegmentedControlProps<T extends string> {
  value: T
  onChange: (value: T) => void
  options: SegmentedOption<T>[]
  className?: string
  /** Disable the entire control */
  disabled?: boolean
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  className,
  disabled = false,
}: SegmentedControlProps<T>) {
  const highlightId = React.useId()
  const prefersReducedMotion = getReducedMotion()

  return (
    <div
      role="radiogroup"
      aria-label="Segmented control"
      className={cn(
        "inline-flex w-full items-center rounded-2xl bg-accent p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_10px_24px_rgba(15,23,42,0.18)] backdrop-blur-xl",
        disabled && "opacity-50 pointer-events-none",
        className
      )}
    >
      {options.map((option) => {
        const active = option.value === value

        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={option.disabled}
            onClick={() => {
              if (!option.disabled) onChange(option.value)
            }}
            className={cn(
              "relative flex-1 overflow-hidden rounded-xl px-3 py-1.5 text-xs font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
              option.disabled && "opacity-40 cursor-not-allowed",
              active
                ? "text-stone-900 font-semibold dark:text-stone-900"
                : "text-foreground/58 hover:text-foreground/88"
            )}
          >
            {active && (
              <motion.span
                layoutId={highlightId}
                className="absolute inset-0 rounded-xl"
                style={{
                  background: "var(--segmented-active-bg)",
                  border: "var(--segmented-active-border)",
                  boxShadow: "var(--segmented-active-shadow)",
                }}
                transition={
                  prefersReducedMotion
                    ? { type: "tween", duration: 0 }
                    : { type: "spring", stiffness: 420, damping: 34 }
                }
              />
            )}
            <span className="relative z-[1]">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
