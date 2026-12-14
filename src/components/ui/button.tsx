import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { Loading01Icon } from "hugeicons-react"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center whitespace-nowrap rounded-lg text-sm font-medium transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "bg-btn text-on-btn shadow-sm hover:brightness-95 active:scale-[0.98]",
        default:
          "bg-btn text-on-btn shadow-sm hover:brightness-95 active:scale-[0.98]",
        destructive:
          "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90 active:scale-[0.98]",
        outline:
          "border border-line-strong bg-transparent text-studio-text shadow-none hover:bg-line-2 active:scale-[0.98]",
        secondary:
          "border border-line-strong bg-transparent text-studio-text shadow-none hover:bg-line-2 active:scale-[0.98]",
        ghost: "text-studio-text-2 hover:bg-line-2 hover:text-studio-text active:scale-[0.98]",
        link: "text-primary underline-offset-4 hover:underline active:scale-[0.98]",
      },
      size: {
        default: "h-9 px-3.5 py-2 has-[>svg]:gap-2",
        sm: "h-[30px] rounded-[8px] px-2.5 text-xs has-[>svg]:gap-1.5",
        md: "h-9 rounded-[10px] px-3.5 has-[>svg]:gap-2",
        lg: "h-11 rounded-[10px] px-5 has-[>svg]:gap-2",
        icon: "h-9 w-9 rounded-[8px]",
      },
      fullWidth: {
        true: "w-full",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** Render as a child element (e.g. a Link component) via Radix Slot */
  asChild?: boolean
  /** Show a loading spinner and disable the button */
  loading?: boolean
  /** Icon shown before the button text */
  leftIcon?: React.ReactNode
  /** Icon shown after the button text */
  rightIcon?: React.ReactNode
}

/**
 * A versatile button component with multiple variants, sizes, and states.
 *
 * Supports loading state with a spinner, left/right icons, full-width mode,
 * and composition via `asChild` from Radix Slot.
 */
const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      fullWidth,
      asChild = false,
      loading = false,
      leftIcon,
      rightIcon,
      children,
      disabled,
      ...props
    },
    ref
  ) => {
    const Comp = asChild ? Slot : "button"

    const iconLeft = loading ? (
      <Loading01Icon className="h-4 w-4 animate-spin" aria-hidden="true" />
    ) : (
      leftIcon
    )

    return (
      <Comp
        className={cn(buttonVariants({ variant, size, fullWidth, className }))}
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        aria-disabled={disabled || loading || undefined}
        {...props}
      >
        {iconLeft}
        {children}
        {!loading && rightIcon}
      </Comp>
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
