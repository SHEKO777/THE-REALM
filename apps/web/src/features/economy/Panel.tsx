import { useState } from "react";
import { Panel } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ErrorState, LoadingState } from "@/components/ui/States";
import { ResourceChip } from "@/components/ui/ResourceChip";
import { economyApi } from "./api";
import { useEconomy } from "./useEconomy";

const ORDER = ["gold", "wood", "stone", "food", "gems"] as const;

// Which building must exist for a resource to produce at all (Phase 16:
// there is no free passive production any more).
const PRODUCER: Record<string, string> = {
  gold: "Gold Mine",
  wood: "Sawmill",
  stone: "Quarry",
  food: "Farm",
  gems: "Gem Mine",
};

// Phase 16: rates are 100% building-driven. Each row shows the producing
// building level, so a zero rate always has an obvious cause and fix.
export function EconomySection() {
  const { view, error, loading, refresh } = useEconomy(true);
  const [busy, setBusy] = useState(false);
  const [collectError, setCollectError] = useState<string | null>(null);

  if (loading) return <LoadingState label="Loading economy…" />;
  if (error || !view) return <ErrorState message={error ?? "Failed to load economy."} onRetry={refresh} />;

  return (
    <Panel
      title="Resources"
      actions={
        <Button
          size="sm"
          disabled={busy}
          loading={busy}
          onClick={() => {
            setBusy(true);
            setCollectError(null);
            economyApi
              .collect()
              .then(() => refresh())
              .catch((e: unknown) => setCollectError(e instanceof Error ? e.message : "Collect failed."))
              .finally(() => setBusy(false));
          }}
        >
          Collect resources
        </Button>
      }
    >
      {collectError && (
        <p role="alert" className="mb-3 text-sm text-blood-400">
          {collectError}
        </p>
      )}
      {view.devInfiniteResources && (
        <p
          role="status"
          data-testid="dev-infinite-resources"
          className="mb-3 rounded-md border border-amber-warn/60 bg-amber-warn/10 px-3 py-2 text-xs text-amber-warn"
        >
          <span className="font-semibold">DEV — Infinite Resources.</span> Costs are bypassed on the server; the
          balances below are your real persisted amounts and are not changed by construction, upgrades or recruitment.
        </p>
      )}
      <ul className="grid gap-2 sm:grid-cols-2">
        {ORDER.map((r) => {
          const lvl = view.productionLevels?.[r] ?? 0;
          const rate = view.ratesPerHour[r] ?? 0;
          return (
            <li key={r} className="rounded-md border border-ink-700 bg-ink-900 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm capitalize text-parchment-300">{r}</span>
                <ResourceChip
                  resource={r}
                  amount={view.balances[r] ?? 0}
                  cap={view.caps[r]}
                  infinite={view.devInfiniteResources}
                />
              </div>
              <p className="mt-1 text-[11px] text-parchment-500">
                {rate > 0 ? (
                  <>
                    <span className="font-mono text-parchment-300">{rate.toFixed(2)}/h</span>
                    {" · "}
                    {PRODUCER[r]} Lv {lvl}
                  </>
                ) : (
                  <span className="text-amber-warn">
                    No income — build a {PRODUCER[r]} on land you hold.
                  </span>
                )}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-parchment-500">
        Every resource needs its building. Last collected: {new Date(view.lastCollectedAt).toLocaleString()}
      </p>
    </Panel>
  );
}

// Back-compat export for any lingering import.
export const EconomyPanel = EconomySection;
