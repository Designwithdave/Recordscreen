import * as React from "react"
import { motion } from "framer-motion"

import { cn, getReducedMotion } from "@/lib/utils"

type SegmentedOption<T extends string> = {
  label: string
  value: T
  /** Disable this option */
  disabled?: boolean
  /** Optional explanatory tooltip shown on hover (falls back to the label). */
  tooltip?: string
}

export interface SegmentedControlProps<T extends string> {
  value: T
  onChange: (value: T) => void
  options: SegmentedOption<T>[]
  className?: string
  /** Disable the entire control */
  disabled?: boolean
  /**
   * Compact spacing for crowded bars (e.g. 6–7 tabs in a narrow panel).
   * Reduces horizontal padding and font size so labels like "Appearance"
   * fit without clipping to "Appear" / "Camer" / "Presen".
   */
  dense?: boolean
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  className,
  disabled = false,
  dense = false,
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
            title={option.tooltip ?? option.label}
            className={cn(
              "relative flex-1 rounded-xl font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
              dense
                ? "px-1.5 py-1 text-[11px]"
                : "px-3 py-1.5 text-xs",
              option.disabled && "opacity-40 cursor-not-allowed",
              active
                ? "text-[#0F172A] font-semibold"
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
            <span className="relative z-[1] block truncate text-center">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
