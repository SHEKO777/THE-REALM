import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { MOBILE_TABS, NAV_SECTIONS } from "@/app/navigation";
import { useSocketEvents } from "@/features/realtime/socket";
import { cn } from "@/lib/cn";
import { useUi } from "@/stores/ui";
import { NotificationRail } from "./NotificationRail";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

export function GameShell({ children, bleed }: { children: ReactNode; bleed?: boolean }) {
  const pushToast = useUi((s) => s.pushToast);
  useSocketEvents({
    onBattle: (p) => {
      pushToast({
        kind: p.attackerWins ? "warning" : "info",
        title: p.attackerWins ? "Battle lost a territory" : "Attack repelled",
        message: p.conquered ? "Ownership changed." : undefined,
      });
    },
  });
  return (
    <div className="flex h-full flex-col bg-ink-950 text-parchment-100">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main
          className={cn(
            "min-w-0 flex-1 overflow-y-auto",
            !bleed && "mx-auto w-full max-w-6xl p-4 sm:p-6",
          )}
        >
          {children}
        </main>
      </div>
      <MobileTabs />
      <NotificationRail />
    </div>
  );
}

// Same navigation model as the sidebar (amendment 5); bottom-bar presentation only.
function MobileTabs() {
  const entries = NAV_SECTIONS.flatMap((s) => s.entries).filter((e) => MOBILE_TABS.includes(e.to));
  return (
    <nav aria-label="Primary" className="grid shrink-0 grid-cols-4 border-t border-ink-700 bg-ink-900 lg:hidden">
      {entries.map((e) => {
        const Icon = e.icon;
        return (
          <NavLink
            key={e.to}
            to={e.to}
            end={e.to === "/"}
            className={({ isActive }) =>
              cn(
                "flex flex-col items-center gap-1 py-2 text-[11px]",
                isActive ? "text-gold-300" : "text-parchment-500",
              )
            }
          >
            <Icon size={20} aria-hidden />
            {e.label}
          </NavLink>
        );
      })}
    </nav>
  );
}
