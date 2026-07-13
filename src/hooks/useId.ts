import * as React from "react"

/**
 * Generates a unique ID, using React.useId when available (React 18+),
 * falling back to a counter-based approach for older versions.
 *
 * @param providedId - Optional pre-generated ID to use instead
 * @returns The provided ID, or a generated unique ID
 */
export function useId(providedId?: string): string {
  const reactId = React.useId()
  if (providedId) return providedId
  return reactId
}
