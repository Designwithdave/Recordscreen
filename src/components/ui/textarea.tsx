import * as React from "react"

import { cn } from "@/lib/utils"

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Label rendered above the textarea */
  label?: React.ReactNode
  /** Error message rendered below the textarea, triggers error styling */
  error?: React.ReactNode
  /** Description text rendered below the textarea */
  description?: React.ReactNode
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, label, error, description, id, ...props }, ref) => {
    const generatedId = React.useId()
    const textareaId = id || generatedId
    const errorId = `${textareaId}-error`
    const descriptionId = `${textareaId}-description`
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
            htmlFor={textareaId}
            className={cn(
              "text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
              hasError && "text-destructive"
            )}
          >
            {label}
          </label>
        )}
        <textarea
          id={textareaId}
          className={cn(
            "flex min-h-[60px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-destructive",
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
Textarea.displayName = "Textarea"

export { Textarea }

