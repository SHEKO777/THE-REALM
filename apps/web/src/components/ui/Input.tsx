import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...rest }, ref) {
    return (
      <input
        ref={ref}
        className={cn(
          "h-10 w-full rounded-md border border-ink-600 bg-ink-900 px-3 text-sm text-parchment-100 placeholder:text-parchment-700",
          "hover:border-parchment-500 focus:border-gold-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...rest}
      />
    );
  },
);

export function FormField({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <label className="text-sm font-medium text-parchment-300">
        {label}
        <span className="mt-1 block">{children}</span>
      </label>
      {error && (
        <p role="alert" className="text-xs text-blood-400">
          {error}
        </p>
      )}
    </div>
  );
}
