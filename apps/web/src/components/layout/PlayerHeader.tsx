import { Badge } from "@/components/ui/Badge";

export function PlayerHeader({
  displayName,
  classId,
  archetype,
  level,
  xp,
  xpNext,
  power,
  attack,
  defense,
  vitality,
}: {
  displayName: string;
  classId: string;
  /** Phase D: nation details (title + trade-offs + heraldry). */
  archetype?: {
    name: string;
    title: string;
    advantages: string[];
    disadvantages: string[];
    colors?: { primary: string; secondary: string };
    nationName?: string;
  };
  level: number;
  xp: number;
  xpNext: number;
  power: number;
  attack: number;
  defense: number;
  vitality: number;
}) {
  const pct = Math.min(100, Math.round((xp / xpNext) * 100));
  const rulerName = archetype?.name ?? classId;
  return (
    <section aria-label="Character" className="rounded-lg border border-ink-700 bg-ink-850 p-5 shadow-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span
          aria-hidden
          className="flex h-12 w-12 items-center justify-center rounded-full border border-gold-700 bg-ink-800 font-display text-lg text-gold-300"
        >
          {displayName.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-display text-lg text-parchment-100">{displayName}</h2>
          <p className="text-sm text-parchment-500">
            {archetype?.colors && (
              <span
                aria-hidden
                className="mr-1 inline-block h-3 w-3 rounded-full border border-ink-600 align-[-1px]"
                style={{
                  background: `linear-gradient(135deg, ${archetype.colors.primary} 50%, ${archetype.colors.secondary} 50%)`,
                }}
              />
            )}
            <span className="capitalize text-parchment-300">{rulerName}</span>
            {archetype?.title ? <span className="text-parchment-700"> — {archetype.title}</span> : null}
          </p>
        </div>
        <Badge variant="level">Level {level}</Badge>
        <Badge variant="role">Power {power}</Badge>
      </div>
      {archetype && (archetype.advantages.length > 0 || archetype.disadvantages.length > 0) && (
        <dl className="mt-3 grid gap-1 text-xs sm:grid-cols-2">
          <div>
            <dt className="uppercase tracking-widest text-parchment-700">Advantages</dt>
            {archetype.advantages.map((a) => (
              <dd key={a} className="text-moss-400">
                + {a}
              </dd>
            ))}
          </div>
          <div>
            <dt className="uppercase tracking-widest text-parchment-700">Costs</dt>
            {archetype.disadvantages.map((d) => (
              <dd key={d} className="text-blood-400">
                − {d}
              </dd>
            ))}
          </div>
        </dl>
      )}
      <div className="mt-4">
        <div className="flex justify-between text-xs text-parchment-500">
          <span>
            XP {xp}/{xpNext}
          </span>
          <span>{pct}%</span>
        </div>
        <div
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Experience progress"
          className="mt-1 h-2 overflow-hidden rounded-md bg-ink-800"
        >
          <div className="h-full bg-gold-500 transition-[width] duration-150" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
        {[
          ["Atk", attack],
          ["Def", defense],
          ["Vit", vitality],
        ].map(([label, value]) => (
          <div key={label} className="rounded-md border border-ink-700 bg-ink-900 px-2 py-1.5">
            <dt className="text-[11px] uppercase tracking-widest text-parchment-500">{label}</dt>
            <dd className="font-mono text-sm text-parchment-100">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
