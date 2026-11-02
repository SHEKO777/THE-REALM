import { Bell, Menu } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "@/features/auth/context";
import { useEconomy } from "@/features/economy/useEconomy";
import { useUi } from "@/stores/ui";
import { ResourceChip } from "../ui/ResourceChip";

const ORDER = ["gold", "wood", "stone", "food", "gems"] as const;

export function TopBar() {
  const { user } = useAuth();
  const { view } = useEconomy(true);
  const setSidebarOpen = useUi((s) => s.setSidebarOpen);
  const railOpen = useUi((s) => s.railOpen);
  const setRailOpen = useUi((s) => s.setRailOpen);
  const toasts = useUi((s) => s.toasts);

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-ink-700 bg-ink-900 px-3 sm:px-4">
      <button
        className="rounded-md p-2 text-parchment-300 hover:bg-ink-800 lg:hidden"
        aria-label="Open navigation"
        onClick={() => setSidebarOpen(true)}
      >
        <Menu size={20} aria-hidden />
      </button>
      <Link to="/" className="font-display text-sm tracking-wide text-gold-300 sm:text-base">
        THE REALM
      </Link>
      {view?.devInfiniteResources && (
        <span
          data-testid="dev-infinite-resources"
          title="Development only: resource costs are bypassed server-side; persisted balances are unchanged."
          className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-warn/60 bg-amber-warn/10 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-amber-warn"
        >
          <span aria-hidden>∞</span>
          <span className="hidden sm:inline">DEV — Infinite Resources</span>
          <span className="sm:hidden">DEV</span>
        </span>
      )}
      <div className="hidden flex-1 items-center justify-center gap-1.5 md:flex" aria-label="Resources">
        {view
          ? ORDER.map((r) => (
              <ResourceChip
                key={r}
                resource={r}
                amount={view.balances[r] ?? 0}
                cap={view.caps[r]}
                compact
                infinite={view.devInfiniteResources}
              />
            ))
          : ORDER.map((r) => (
              <span key={r} className="h-7 w-20 animate-pulse rounded-md bg-ink-700" aria-hidden />
            ))}
      </div>
      <div className="flex-1 md:hidden" />
      <button
        className="relative rounded-md p-2 text-parchment-300 hover:bg-ink-800"
        aria-label={`Notifications${toasts.length ? `, ${toasts.length} unread` : ""}`}
        aria-expanded={railOpen}
        onClick={() => setRailOpen(!railOpen)}
      >
        <Bell size={20} aria-hidden />
        {toasts.length > 0 && (
          <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-blood-500 px-1 text-[10px] font-bold text-parchment-100">
            {toasts.length}
          </span>
        )}
      </button>
      {user && (
        <span className="hidden items-center gap-2 text-sm text-parchment-300 sm:flex">
          <span
            aria-hidden
            className="flex h-8 w-8 items-center justify-center rounded-full border border-gold-700 bg-ink-800 font-display text-xs text-gold-300"
          >
            {user.email.slice(0, 1).toUpperCase()}
          </span>
          <span className="max-w-40 truncate">{user.email}</span>
        </span>
      )}
    </header>
  );
}
