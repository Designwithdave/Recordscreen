import * as React from "react"
import { motion } from "framer-motion"

import { cn } from "@/lib/utils"

interface SplitRatioSliderProps {
  value: number
  onChange: (value: number) => void
  leftLabel: string
  rightLabel: string
  className?: string
  leftAccentClassName?: string
}

function clamp01(value: number) {
  if (!Number.isFinite(value)) return 0.5
  return Math.min(1, Math.max(0, value))
}

export function SplitRatioSlider({
  value,
  onChange,
  leftLabel,
  rightLabel,
  className,
  leftAccentClassName,
}: SplitRatioSliderProps) {
  const rootRef = React.useRef<HTMLDivElement>(null)
  const draggingRef = React.useRef(false)
  const normalizedValue = clamp01(value)

  const commit = React.useCallback(
    (clientX: number) => {
      const rect = rootRef.current?.getBoundingClientRect()
      if (!rect || rect.width <= 0) return
      onChange(clamp01((clientX - rect.left) / rect.width))
    },
    [onChange]
  )

  const handlePointerMove = React.useCallback(
    (event: PointerEvent) => {
      if (!draggingRef.current) return
      commit(event.clientX)
    },
    [commit]
  )

  const handlePointerUp = React.useCallback(() => {
    draggingRef.current = false
    window.removeEventListener("pointermove", handlePointerMove)
    window.removeEventListener("pointerup", handlePointerUp)
  }, [handlePointerMove])

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true
    commit(event.clientX)
    window.addEventListener("pointermove", handlePointerMove)
    window.addEventListener("pointerup", handlePointerUp)
  }

  React.useEffect(() => {
    return () => {
      window.removeEventListener("pointermove", handlePointerMove)
      window.removeEventListener("pointerup", handlePointerUp)
    }
  }, [handlePointerMove, handlePointerUp])

  return (
    <div
      ref={rootRef}
      role="slider"
      tabIndex={0}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(normalizedValue * 100)}
      onPointerDown={handlePointerDown}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") onChange(clamp01(normalizedValue - 0.02))
        if (event.key === "ArrowRight") onChange(clamp01(normalizedValue + 0.02))
      }}
      className={cn(
        "relative h-14 w-full cursor-ew-resize overflow-hidden rounded-2xl bg-[#1a1a1a] shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_14px_34px_rgba(0,0,0,0.28)] outline-none transition-[filter] hover:brightness-105 focus-visible:ring-2 focus-visible:ring-white/20",
        className
      )}
    >
      <motion.div
        className={cn(
          "absolute inset-y-0 left-0 bg-[linear-gradient(135deg,rgba(194,120,59,0.95),rgba(245,144,77,0.88))]",
          leftAccentClassName
        )}
        animate={{ width: `${normalizedValue * 100}%` }}
        transition={{ type: "spring", stiffness: 240, damping: 28, mass: 0.7 }}
      />
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(255,255,255,0.06),rgba(255,255,255,0))]" />
      <div className="relative z-[1] flex h-full items-center justify-between px-4 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/82">
        <span>
          {leftLabel} {Math.round(normalizedValue * 100)}%
        </span>
        <span>
          {Math.round((1 - normalizedValue) * 100)}% {rightLabel}
        </span>
      </div>
      <motion.div
        className="pointer-events-none absolute inset-y-2 w-px rounded-full bg-white/85 shadow-[0_0_14px_rgba(255,255,255,0.55)]"
        animate={{ left: `calc(${normalizedValue * 100}% - 0.5px)` }}
        transition={{ type: "spring", stiffness: 260, damping: 26, mass: 0.7 }}
      >
        <span className="absolute left-1/2 top-1/2 h-7 w-[10px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/20 bg-white/12 shadow-[0_0_12px_rgba(255,255,255,0.16)] backdrop-blur-sm" />
      </motion.div>
    </div>
  )
}
