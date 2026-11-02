import { NavLink } from "react-router-dom";
import { cn } from "@/lib/cn";
import type { NavEntry } from "@/app/navigation";

export function NavItem({ entry, onNavigate }: { entry: NavEntry; onNavigate?: () => void }) {
  const Icon = entry.icon;
  return (
    <NavLink
      to={entry.to}
      end={entry.to === "/"}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
          isActive
            ? "border border-gold-700 bg-ink-800 text-gold-300"
            : "text-parchment-300 hover:bg-ink-800 hover:text-parchment-100",
        )
      }
    >
      <Icon size={18} aria-hidden />
      <span className="flex-1">{entry.label}</span>
    </NavLink>
  );
}
