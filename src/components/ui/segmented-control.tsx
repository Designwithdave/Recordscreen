import * as React from "react"
import { motion } from "framer-motion"

import { cn } from "@/lib/utils"

type SegmentedOption<T extends string> = {
  label: string
  value: T
}

interface SegmentedControlProps<T extends string> {
  value: T
  onChange: (value: T) => void
  options: SegmentedOption<T>[]
  className?: string
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  className,
}: SegmentedControlProps<T>) {
  const highlightId = React.useId()

  return (
    <div
      className={cn(
        "inline-flex w-full items-center rounded-2xl bg-white/[0.06] p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_10px_24px_rgba(15,23,42,0.18)] backdrop-blur-xl",
        className
      )}
    >
      {options.map((option) => {
        const active = option.value === value

        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={cn(
              "relative flex-1 overflow-hidden rounded-xl px-3 py-1.5 text-xs font-medium transition-colors duration-200",
              active ? "text-slate-950" : "text-foreground/45 hover:text-foreground/72"
            )}
          >
            {active && (
              <motion.span
                layoutId={highlightId}
                className="absolute inset-0 rounded-xl bg-white shadow-[0_6px_20px_rgba(255,255,255,0.16)]"
                transition={{ type: "spring", stiffness: 420, damping: 34 }}
              />
            )}
            <span className="relative z-[1]">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
