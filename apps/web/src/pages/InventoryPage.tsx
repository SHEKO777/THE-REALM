import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { GameShell } from "@/components/layout/GameShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";

export type InvItem = { id: string; itemId: string; equipped: boolean; locked: boolean };

export type CatalogueItem = {
  itemId: string;
  name: string;
  description: string;
  slot: string;
  power: number;
  cost: { gold?: number; wood?: number; stone?: number; food?: number; gems?: number };
  /** Phase 16: material items are consumed as recruitment inputs, not equipped. */
  material: boolean;
  owned: number;
};

export type Catalogue = { counts: Record<string, number>; items: CatalogueItem[] };

async function csrfHeaders(): Promise<Record<string, string>> {
  const res = await fetch("/api/auth/csrf", { credentials: "include" });
  const body = (await res.json()) as { data: { csrfToken: string } };
  return { "x-csrf-token": body.data.csrfToken };
}

async function post(url: string, payload?: unknown): Promise<void> {
  const h = await csrfHeaders();
  const res = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json", ...h },
    body: JSON.stringify(payload ?? {}),
  });
  const body = (await res.json()) as { success: boolean; error?: { message: string } };
  if (!body.success) throw new Error(body.error?.message ?? "Failed.");
}

function costLabel(cost: CatalogueItem["cost"]): string {
  const parts: string[] = [];
  for (const k of ["gold", "wood", "stone", "food", "gems"] as const) {
    const v = cost[k];
    if (v) parts.push(`${v}${k === "gold" ? "g" : k === "wood" ? "w" : k === "stone" ? "s" : k === "food" ? "f" : "gem"}`);
  }
  return parts.length ? parts.join(" + ") : "free";
}

export function InventoryPage() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const invQuery = useQuery({
    queryKey: ["items"],
    queryFn: async (): Promise<InvItem[]> => {
      const res = await fetch("/api/items", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: InvItem[] };
      if (!body.success) throw new Error("Failed to load inventory.");
      return body.data;
    },
  });

  // Phase 16: the server is the source of truth for what is craftable, what is
  // owned, and which items are materials (recruitment inputs) vs gear.
  const catQuery = useQuery({
    queryKey: ["items-catalogue"],
    queryFn: async (): Promise<Catalogue> => {
      const res = await fetch("/api/items/catalogue", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: Catalogue };
      if (!body.success) throw new Error("Failed to load the item catalogue.");
      return body.data;
    },
  });

  const run = (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    fn()
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ["items"] });
        void queryClient.invalidateQueries({ queryKey: ["items-catalogue"] });
        void queryClient.invalidateQueries({ queryKey: ["army"] });
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed."))
      .finally(() => setBusy(null));
  };

  const items = catQuery.data?.items ?? [];
  const materials = items.filter((i) => i.material);

  return (
    <GameShell>
      <div className="grid max-w-2xl gap-4">
        <h1 className="font-display text-xl text-parchment-100">Inventory</h1>
        {error && (
          <p role="alert" className="text-sm text-blood-400">
            {error}
          </p>
        )}
        {invQuery.isLoading && <LoadingState label="Loading inventory…" />}
        {invQuery.isError && <ErrorState message="Failed to load inventory." onRetry={() => void invQuery.refetch()} />}
        {invQuery.data && (
          <Panel title="Equipment">
            {invQuery.data.length === 0 ? (
              <EmptyState title="No items" hint="Craft your first blade below." />
            ) : (
              <ul className="grid gap-2">
                {invQuery.data.map((it) => (
                  <li key={it.id} className="flex items-center justify-between gap-2 rounded-md border border-ink-700 bg-ink-900 px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-parchment-100">{it.itemId.replace(/_/g, " ")}</span>
                      {it.equipped && <Badge variant="success">Equipped</Badge>}
                      {it.locked && <Badge variant="warning">In escrow</Badge>}
                    </div>
                    {!it.equipped && !it.locked && (
                      <Button size="sm" variant="secondary" disabled={busy !== null} loading={busy === it.id} onClick={() => run(it.id, () => post(`/api/items/${it.id}/equip`))}>
                        Equip
                      </Button>
                    )}
                    {it.equipped && (
                      <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => run(`u:${it.id}`, () => post(`/api/items/${it.id}/unequip`))}>
                        Unequip
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        <Panel title="Materials (spent when recruiting)">
          {catQuery.isLoading ? (
            <LoadingState label="Loading catalogue…" />
          ) : materials.length === 0 ? (
            <EmptyState title="No materials yet" hint="Craft materials below — units cannot be recruited without them." />
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {materials.map((m) => (
                <li key={m.itemId} className="flex items-center justify-between gap-2 rounded-md border border-ink-700 bg-ink-900 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm text-parchment-100">{m.name}</p>
                    <p className="text-[11px] text-parchment-500">{m.description}</p>
                  </div>
                  <Badge variant={m.owned > 0 ? "success" : "warning"}>×{m.owned}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Craft">
          {catQuery.isError && (
            <ErrorState message="Failed to load the item catalogue." onRetry={() => void catQuery.refetch()} />
          )}
          <ul className="grid gap-2">
            {items.map((c) => (
              <li key={c.itemId} className="flex items-center justify-between gap-2 rounded-md border border-ink-700 bg-ink-900 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm text-parchment-100">
                    {c.name}
                    {c.material && <span className="ml-2 text-[10px] uppercase tracking-widest text-gold-300">material</span>}
                  </p>
                  <p className="text-xs text-parchment-500">
                    {costLabel(c.cost)}
                    {!c.material && <span className="ml-1">· {c.slot} · +{c.power} power</span>}
                    <span className="ml-1">· owned {c.owned}</span>
                  </p>
                </div>
                <Button size="sm" variant="secondary" disabled={busy !== null} loading={busy === `c:${c.itemId}`} onClick={() => run(`c:${c.itemId}`, () => post("/api/items/craft", { itemId: c.itemId }))}>
                  Craft
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </GameShell>
  );
}
