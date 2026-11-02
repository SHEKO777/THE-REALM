import type { ReactNode } from "react";
import { AlertTriangle, Inbox, TriangleAlert } from "lucide-react";
import { Button } from "./Button";

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="grid gap-3" aria-label={label}>
      <div className="h-5 w-2/3 animate-pulse rounded-md bg-ink-700" />
      <div className="h-5 w-1/2 animate-pulse rounded-md bg-ink-700" />
      <div className="h-5 w-3/5 animate-pulse rounded-md bg-ink-700" />
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div className="grid justify-items-center gap-2 rounded-lg border border-dashed border-ink-600 px-6 py-10 text-center">
      <Inbox size={28} aria-hidden className="text-parchment-500" />
      <p className="font-medium text-parchment-100">{title}</p>
      {hint && <div className="text-sm text-parchment-500">{hint}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="grid justify-items-center gap-3 rounded-lg border border-blood-500 px-6 py-10 text-center">
      <TriangleAlert size={28} aria-hidden className="text-blood-400" />
      <p className="text-sm text-parchment-100">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function WarningNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-md border border-amber-warn bg-ink-800 px-3 py-2 text-xs text-amber-warn">
      <AlertTriangle size={14} aria-hidden className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
