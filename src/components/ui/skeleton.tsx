import { cn } from "@/lib/utils"

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {}

function Skeleton({
  className,
  ...props
}: SkeletonProps) {
  return (
    <div
      className={cn("animate-pulse rounded-md bg-primary/10", className)}
      role="status"
      aria-label="Loading"
      {...props}
    />
  )
}
Skeleton.displayName = "Skeleton"

export { Skeleton }

