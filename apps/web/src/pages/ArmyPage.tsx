import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { GameShell } from "@/components/layout/GameShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Card";
import { ErrorState, LoadingState, WarningNote } from "@/components/ui/States";
import { postJson } from "@/lib/http";

type Cost = { gold: number; food: number; wood: number };

type RosterRequirement = {
  itemId: string;
  per: number;
  neededForOne: number;
  owned: number;
  missing: number;
};

export type ArmyView = {
  units: { type: string; count: number }[];
  mercenaryUnits: { type: string; count: number; expiresAt: string | null }[];
  contracts: { id: string; unitType: string; count: number; hireCost: number; hiredAt: string; expiresAt: string }[];
  capacity: number;
  used: number;
  attack: number;
  defense: number;
  upkeepFoodPerHour: number;
  upkeepGoldPerHour: number;
  marchSpeed: number;
  powerMult: number;
  status: "OK" | "WARNING" | "STARVING";
  archetype: {
    id: string;
    name: string;
    armyAttackMult: number;
    armyDefenseMult: number;
    armyCapacityBonus: number;
    upkeepMult: number;
    marchSpeedMult: number;
  };
  mercenaryPolicy: { contractHours: number; hireFeeMultiplier: number; capacityShare: number };
  raised: Record<string, number>;
  roster: {
    type: string;
    name: string;
    description: string;
    role: string;
    attack: number;
    defense: number;
    speed: number;
    cost: Cost;
    upkeepFoodPerHour: number;
    upkeepGoldPerHour: number;
    requirements: RosterRequirement[];
    canRecruit: boolean;
  }[];
};

const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

function costLabel(c: Cost): string {
  const parts: string[] = [];
  if (c.gold) parts.push(`${c.gold}g`);
  if (c.food) parts.push(`${c.food}f`);
  if (c.wood) parts.push(`${c.wood}w`);
  return parts.length ? parts.join(" + ") : "free";
}

function ArmyPanel({ view }: { view: ArmyView }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const push = (label: string, fn: Promise<unknown>) => {
    setBusy(label);
    setError(null);
    fn.then(() => {
      void qc.invalidateQueries({ queryKey: ["army"] });
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: ["items-catalogue"] });
      void qc.invalidateQueries({ queryKey: ["economy"] });
    })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Action failed."))
      .finally(() => setBusy(null));
  };

  const liveMercs = view.mercenaryUnits.filter((m) => m.count > 0);
  const raised = view.units.filter((u) => u.count > 0);

  return (
    <div className="grid gap-4">
      <Panel title="Roster">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Troops", `${view.used} / ${view.capacity}`],
            ["Food upkeep", `${fmt(view.upkeepFoodPerHour)} /h`],
            ["Gold upkeep", `${fmt(view.upkeepGoldPerHour)} /h`],
            ["March pace", `${fmt(view.marchSpeed)} tiles/h`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-md border border-ink-700 bg-ink-900 px-3 py-2">
              <dt className="text-[10px] uppercase tracking-widest text-parchment-700">{k}</dt>
              <dd className="font-mono text-sm text-parchment-100">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="level">ATK {view.attack}</Badge>
          <Badge variant="level">DEF {view.defense}</Badge>
          <Badge variant="role">
            {view.archetype.name} · ×{view.archetype.marchSpeedMult.toFixed(2)} march · ×
            {view.archetype.upkeepMult.toFixed(2)} upkeep
          </Badge>
        </div>
        {view.status !== "OK" && (
          <div className="mt-3">
            <WarningNote>
              {view.status === "STARVING"
                ? "Starving past the grace period — the weakest troops are deserting."
                : "Food is running short — upkeep may exceed production."}
            </WarningNote>
          </div>
        )}
        <ul className="mt-3 grid gap-1 sm:grid-cols-2">
          {raised.map((u) => {
            const def = view.roster.find((r) => r.type === u.type);
            return (
              <li key={u.type} className="flex items-center justify-between rounded border border-ink-700 bg-ink-900 px-2 py-1 text-xs">
                <span className="capitalize text-parchment-200">{u.type}</span>
                <span className="font-mono text-parchment-100">
                  {u.count}
                  {def ? (
                    <span className="text-parchment-500">
                      {" "}
                      · {def.upkeepFoodPerHour}f+{def.upkeepGoldPerHour}g/h
                    </span>
                  ) : null}
                </span>
              </li>
            );
          })}
          {raised.length === 0 && <li className="text-xs text-parchment-500">No raised troops.</li>}
        </ul>
        {liveMercs.length > 0 && (
          <div className="mt-3">
            <h4 className="text-xs uppercase tracking-widest text-parchment-700">Mercenaries under contract</h4>
            <ul className="grid gap-1">
              {liveMercs.map((m) => (
                <li key={m.type} className="flex items-center justify-between rounded border border-gold-700/50 bg-ink-900 px-2 py-1 text-xs">
                  <span className="capitalize text-gold-300">{m.type}</span>
                  <span className="font-mono text-parchment-100">
                    {m.count}
                    {m.expiresAt ? (
                      <span className="text-parchment-500"> · until {new Date(m.expiresAt).toLocaleString()}</span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Panel>

      <Panel title="Recruit (equipment is consumed)">
        <p className="mb-2 text-xs text-parchment-500">
          Every unit except Militia and Scout needs crafted gear. Craft it on the Inventory screen — recruiting
          spends one piece per <span className="font-mono">per</span> units.
        </p>
        <ul className="grid gap-2">
          {view.roster.map((r) => {
            const blocked = !r.canRecruit;
            const missing = r.requirements.filter((q) => q.missing > 0);
            return (
              <li key={r.type} className="rounded-md border border-ink-700 bg-ink-900 px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm text-parchment-100">
                      {r.name}{" "}
                      <span className="text-xs capitalize text-parchment-500">
                        ({r.role} · atk {r.attack} · def {r.defense} · spd {r.speed})
                      </span>
                    </p>
                    <p className="text-[11px] text-parchment-500">
                      {costLabel(r.cost)} · upkeep {r.upkeepFoodPerHour}f+{r.upkeepGoldPerHour}g/h
                      {r.requirements.length > 0 && (
                        <>
                          {" · "}
                          {r.requirements.map((q) => `${q.owned}/${q.neededForOne} ${q.itemId.replace(/_/g, " ")}`).join(", ")}
                        </>
                      )}
                    </p>
                    {blocked && missing.length > 0 && (
                      <p className="text-[11px] text-blood-400">
                        Craft {missing.map((m) => `${m.itemId.replace(/_/g, " ")} (×${m.missing})`).join(", ")} first.
                      </p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    disabled={blocked || busy !== null}
                    loading={busy === r.type}
                    onClick={() => push(r.type, postJson("/api/army/recruit", { type: r.type, count: 1 }))}
                  >
                    Recruit 1
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
        {error && (
          <p role="alert" className="mt-2 text-sm text-blood-400">
            {error}
          </p>
        )}
      </Panel>

      <Panel title={`Mercenaries (${view.mercenaryPolicy.contractHours}h contract, ×${view.mercenaryPolicy.hireFeeMultiplier} fee)`}>
        <p className="mb-2 text-xs text-parchment-500">
          No equipment needed — gold only. Each mercenary occupies {view.mercenaryPolicy.capacityShare} capacity
          slot and costs food + gold upkeep until the contract expires.
        </p>
        <ul className="grid gap-2">
          {view.roster.map((m) => {
            const feeEach = Math.ceil(m.cost.gold * view.mercenaryPolicy.hireFeeMultiplier);
            return (
              <li key={`merc-${m.type}`} className="flex items-center justify-between rounded-md border border-gold-700/50 bg-ink-900 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm text-parchment-100">{m.name}</p>
                  <p className="text-[11px] text-parchment-500">
                    {feeEach} gold · {m.upkeepFoodPerHour}f+{m.upkeepGoldPerHour}g/h upkeep
                  </p>
                </div>
                <Button
                  size="sm"
                  disabled={busy !== null}
                  loading={busy === `merc-${m.type}`}
                  onClick={() => push(`merc-${m.type}`, postJson("/api/army/mercenaries", { type: m.type, count: 1 }))}
                >
                  Hire 1
                </Button>
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}

export function ArmyPage() {
  const query = useQuery({
    queryKey: ["army"],
    queryFn: async (): Promise<ArmyView> => {
      const res = await fetch("/api/army", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: ArmyView };
      if (!body.success) throw new Error("Failed to load army.");
      return body.data;
    },
  });

  return (
    <GameShell>
      <div className="grid gap-4">
        <h1 className="font-display text-xl text-parchment-100">Army</h1>
        {query.isLoading && <LoadingState label="Mustering the troops…" />}
        {query.isError && <ErrorState message="Failed to load the army." onRetry={() => void query.refetch()} />}
        {query.data && <ArmyPanel view={query.data} />}
      </div>
    </GameShell>
  );
}
