import { Coins, Gem, Ham, Mountain, TreePine, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";

const ICONS: Record<string, LucideIcon> = {
  gold: Coins,
  wood: TreePine,
  stone: Mountain,
  food: Ham,
  gems: Gem,
};

export function ResourceChip({
  resource,
  amount,
  cap,
  compact,
  infinite,
  className,
}: {
  resource: string;
  amount: number;
  cap?: number;
  compact?: boolean;
  /** Development-only presentation: the persisted balance is untouched. */
  infinite?: boolean;
  className?: string;
}) {
  const Icon = ICONS[resource] ?? Coins;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border border-ink-700 bg-ink-900 font-mono",
        compact ? "px-2 py-1 text-xs" : "px-3 py-1.5 text-sm",
        className,
      )}
      title={
        infinite
          ? `${resource}: ∞ — development mode (persisted balance preserved)`
          : cap !== undefined
            ? `${resource}: ${amount} / ${cap}`
            : `${resource}: ${amount}`
      }
    >
      <Icon size={compact ? 14 : 16} aria-hidden className="text-gold-400" />
      <span>{infinite ? "∞" : Math.floor(amount)}</span>
      {!infinite && cap !== undefined && !compact && <span className="text-parchment-500">/ {Math.round(cap)}</span>}
    </span>
  );
}
