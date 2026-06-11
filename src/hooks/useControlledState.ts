import * as React from "react"

/**
 * Manages state that can be either controlled (externally) or uncontrolled (internally).
 * Useful for components like Select, Accordion, Tabs that accept both `value`/`onChange` and defaults.
 */
export function useControlledState<T>({
  prop,
  defaultProp,
  onChange,
}: {
  prop?: T
  defaultProp: T
  onChange?: (value: T) => void
}): [T, (value: T) => void] {
  const [uncontrolledState, setUncontrolledState] = React.useState(defaultProp)
  const isControlled = prop !== undefined
  const value = isControlled ? prop : uncontrolledState

  const setValue = React.useCallback(
    (nextValue: T) => {
      if (!isControlled) {
        setUncontrolledState(nextValue)
      }
      onChange?.(nextValue)
    },
    [isControlled, onChange]
  )

  return [value as T, setValue]
}
