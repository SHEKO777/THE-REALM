import { X } from "lucide-react";
import { useUi, type ToastKind } from "@/stores/ui";
import { cn } from "@/lib/cn";

const KIND_STYLES: Record<ToastKind, string> = {
  info: "border-steel-400",
  success: "border-moss-500",
  warning: "border-amber-warn",
  error: "border-blood-500",
};

export function NotificationRail() {
  const railOpen = useUi((s) => s.railOpen);
  const setRailOpen = useUi((s) => s.setRailOpen);
  const toasts = useUi((s) => s.toasts);
  const dismissToast = useUi((s) => s.dismissToast);

  if (!railOpen) return null;
  return (
    <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Notifications">
      <div className="absolute inset-0 bg-black/70" onClick={() => setRailOpen(false)} />
      <aside className="absolute bottom-0 right-0 top-0 flex w-[min(360px,100vw)] flex-col gap-3 border-l border-ink-700 bg-ink-900 p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm tracking-wide text-gold-300">Notifications</h2>
          <button
            onClick={() => setRailOpen(false)}
            aria-label="Close notifications"
            className="rounded-md p-1 text-parchment-500 hover:bg-ink-800 hover:text-parchment-100"
          >
            <X size={20} aria-hidden />
          </button>
        </div>
        {toasts.length === 0 ? (
          <p className="rounded-lg border border-dashed border-ink-600 px-4 py-8 text-center text-sm text-parchment-500">
            No notifications. Battle alerts and quest updates will appear here.
          </p>
        ) : (
          <ul className="grid gap-2 overflow-y-auto">
            {toasts.map((t) => (
              <li
                key={t.id}
                className={cn("rounded-md border border-ink-700 border-l-4 bg-ink-850 p-3", KIND_STYLES[t.kind])}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-medium text-parchment-100">{t.title}</p>
                  <button
                    onClick={() => dismissToast(t.id)}
                    aria-label={`Dismiss ${t.title}`}
                    className="rounded p-0.5 text-parchment-500 hover:bg-ink-800 hover:text-parchment-100"
                  >
                    <X size={14} aria-hidden />
                  </button>
                </div>
                {t.message && <p className="mt-1 text-xs text-parchment-300">{t.message}</p>}
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}
