import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

const badgeVariants = cva(
  "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium",
  {
    variants: {
      variant: {
        level: "border-gold-700 bg-ink-800 text-gold-300",
        role: "border-ink-600 bg-ink-800 text-parchment-300",
        phase: "border-dashed border-ink-600 bg-transparent text-parchment-500",
        success: "border-moss-500 bg-ink-800 text-moss-400",
        warning: "border-amber-warn bg-ink-800 text-amber-warn",
        error: "border-blood-500 bg-ink-800 text-blood-400",
        info: "border-steel-400 bg-ink-800 text-steel-400",
      },
    },
    defaultVariants: { variant: "role" },
  },
);

export function Badge({
  className,
  variant,
  ...rest
}: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...rest} />;
}
