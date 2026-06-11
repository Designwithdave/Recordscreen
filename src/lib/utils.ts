import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Clamp a number between min and max bounds */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

/** Check if code is running in a browser environment */
export function isBrowser(): boolean {
  return typeof window !== "undefined"
}

/** Detect if the user prefers reduced motion */
export function getReducedMotion(): boolean {
  if (!isBrowser()) return false
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}
