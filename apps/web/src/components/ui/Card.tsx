import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("rounded-lg border border-ink-700 bg-ink-850 shadow-sm", className)}
      {...rest}
    />
  );
}

export function CardHeader({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("border-b border-ink-700 px-5 py-3 font-display text-sm tracking-wide text-gold-300", className)}
      {...rest}
    />
  );
}

export function Panel({
  title,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <div className="flex items-center justify-between gap-3 border-b border-ink-700 px-5 py-3">
        <h2 className="font-display text-sm tracking-wide text-gold-300">{title}</h2>
        {actions}
      </div>
      <div className="p-5">{children}</div>
    </Card>
  );
}
