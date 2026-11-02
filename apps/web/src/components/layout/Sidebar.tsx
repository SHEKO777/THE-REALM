import { X } from "lucide-react";
import { NAV_SECTIONS } from "@/app/navigation";
import { useUi } from "@/stores/ui";
import { NavItem } from "./NavItem";

export function Sidebar() {
  const sidebarOpen = useUi((s) => s.sidebarOpen);
  const setSidebarOpen = useUi((s) => s.setSidebarOpen);
  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col gap-4 overflow-y-auto border-r border-ink-700 bg-ink-900 p-4 lg:flex">
        <SidebarSections />
      </aside>
      {/* Mobile drawer: same model, overlay presentation */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-black/70" onClick={() => setSidebarOpen(false)} />
          <aside className="absolute bottom-0 left-0 top-0 flex w-72 flex-col gap-4 overflow-y-auto border-r border-ink-700 bg-ink-900 p-4">
            <button
              onClick={() => setSidebarOpen(false)}
              aria-label="Close navigation"
              className="self-end rounded-md p-1 text-parchment-500 hover:bg-ink-800 hover:text-parchment-100"
            >
              <X size={20} aria-hidden />
            </button>
            <SidebarSections onNavigate={() => setSidebarOpen(false)} />
          </aside>
        </div>
      )}
    </>
  );
}

function SidebarSections({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <>
      {NAV_SECTIONS.map((section) => (
        <nav key={section.title} aria-label={section.title} className="grid gap-0.5">
          <p className="px-3 pb-1 font-display text-[11px] uppercase tracking-widest text-parchment-500">
            {section.title}
          </p>
          {section.entries.map((entry) => (
            <NavItem key={entry.to} entry={entry} onNavigate={onNavigate} />
          ))}
        </nav>
      ))}
    </>
  );
}
