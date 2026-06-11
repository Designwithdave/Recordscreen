import * as React from "react"

import { cn } from "@/lib/utils"

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  /** Label rendered above the input */
  label?: React.ReactNode
  /** Error message rendered below the input, triggers error styling */
  error?: React.ReactNode
  /** Description text rendered below the input */
  description?: React.ReactNode
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, label, error, description, id, ...props }, ref) => {
    const generatedId = React.useId()
    const inputId = id || generatedId
    const errorId = `${inputId}-error`
    const descriptionId = `${inputId}-description`
    const hasError = !!error

    const describedBy = [
      error && errorId,
      description && descriptionId,
    ]
      .filter(Boolean)
      .join(" ") || undefined

    return (
      <div className="w-full space-y-1.5">
        {label && (
          <label
            htmlFor={inputId}
            className={cn(
              "text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
              hasError && "text-destructive"
            )}
          >
            {label}
          </label>
        )}
        <input
          id={inputId}
          type={type}
          className={cn(
            "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-destructive",
            className
          )}
          ref={ref}
          aria-invalid={hasError || undefined}
          aria-describedby={describedBy}
          {...props}
        />
        {description && !hasError && (
          <p id={descriptionId} className="text-[0.8rem] text-muted-foreground">
            {description}
          </p>
        )}
        {error && (
          <p id={errorId} className="text-[0.8rem] text-destructive" role="alert">
            {error}
          </p>
        )}
      </div>
    )
  }
)
Input.displayName = "Input"

export { Input }

