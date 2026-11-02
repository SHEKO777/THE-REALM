import type { ReactNode } from "react";
import { Link } from "react-router-dom";

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-full place-items-center bg-ink-950 px-4 py-10">
      <div className="w-full max-w-md">
        <p className="mb-6 text-center font-display text-2xl tracking-wide text-gold-300">THE REALM</p>
        <div className="rounded-lg border border-ink-700 bg-ink-850 p-6 shadow-md sm:p-8">{children}</div>
        <p className="mt-4 text-center text-xs text-parchment-500">
          A dark medieval strategy realm. <Link to="/login" className="text-gold-400 hover:text-gold-300">Enter</Link>
        </p>
      </div>
    </div>
  );
}
