import * as React from "react"
import { motion } from "framer-motion"

import { cn, getReducedMotion } from "@/lib/utils"

type SegmentedOption<T extends string> = {
  label: string
  value: T
  description?: string
  /** Disable this option */
  disabled?: boolean
}

export interface SegmentedControlProps<T extends string> {
  value: T
  onChange: (value: T) => void
  options: SegmentedOption<T>[]
  className?: string
  ariaLabel?: string
  /** Disable the entire control */
  disabled?: boolean
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  className,
  ariaLabel = "Segmented control",
  disabled = false,
}: SegmentedControlProps<T>) {
  const highlightId = React.useId()
  const prefersReducedMotion = getReducedMotion()
  const buttonRefs = React.useRef(new Map<string, HTMLButtonElement>())

  const focusEnabledOption = (currentValue: T, direction: -1 | 1) => {
    const enabledOptions = options.filter((option) => !option.disabled)
    if (enabledOptions.length === 0) return
    const currentIndex = enabledOptions.findIndex((option) => option.value === currentValue)
    const nextIndex = (currentIndex + direction + enabledOptions.length) % enabledOptions.length
    const nextOption = enabledOptions[nextIndex]
    onChange(nextOption.value)
    buttonRefs.current.get(nextOption.value)?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex w-full items-center gap-0.5 rounded-[10px] border border-line bg-field p-1",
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
            tabIndex={active ? 0 : -1}
            disabled={option.disabled}
            ref={(node) => {
              if (node) buttonRefs.current.set(option.value, node)
              else buttonRefs.current.delete(option.value)
            }}
            onClick={() => {
              if (!option.disabled) onChange(option.value)
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                event.preventDefault()
                focusEnabledOption(option.value, 1)
              } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                event.preventDefault()
                focusEnabledOption(option.value, -1)
              } else if (event.key === "Home" || event.key === "End") {
                event.preventDefault()
                const enabledOptions = options.filter((entry) => !entry.disabled)
                const nextOption = event.key === "Home" ? enabledOptions[0] : enabledOptions[enabledOptions.length - 1]
                if (nextOption) {
                  onChange(nextOption.value)
                  buttonRefs.current.get(nextOption.value)?.focus()
                }
              }
            }}
            className={cn(
              "relative flex min-h-9 flex-1 items-center justify-center overflow-hidden rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
              option.disabled && "opacity-40 cursor-not-allowed",
              active
                ? "font-semibold text-studio-text"
                : "text-studio-text-2 hover:text-studio-text"
            )}
          >
            {active && (
              <motion.span
                layoutId={highlightId}
                className="absolute inset-0 rounded-lg"
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--line-2)",
                  boxShadow: "var(--shadow)",
                }}
                transition={
                  prefersReducedMotion
                    ? { type: "tween", duration: 0 }
                    : { type: "spring", stiffness: 420, damping: 34 }
                }
              />
            )}
            <span className="relative z-[1] flex flex-col items-center leading-tight">
              <span>{option.label}</span>
              {option.description && <span className="mt-0.5 font-mono text-[10px] text-studio-text-3">{option.description}</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}
