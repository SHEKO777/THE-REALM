import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { GameShell } from "@/components/layout/GameShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { Panel } from "@/components/ui/Card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";

export type Listing = { id: string; itemId: string; priceGold: number; seller: string; status: string };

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

export function MarketPage() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [itemId, setItemId] = useState("");
  const [price, setPrice] = useState("");
  const marketQuery = useQuery({
    queryKey: ["market"],
    queryFn: async (): Promise<Listing[]> => {
      const res = await fetch("/api/market", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: Listing[] };
      if (!body.success) throw new Error("Failed to load market.");
      return body.data;
    },
  });
  const itemsQuery = useQuery({
    queryKey: ["items"],
    queryFn: async (): Promise<{ id: string; itemId: string; equipped: boolean; locked: boolean }[]> => {
      const res = await fetch("/api/items", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: { id: string; itemId: string; equipped: boolean; locked: boolean }[] };
      if (!body.success) throw new Error("Failed to load inventory.");
      return body.data;
    },
  });

  const run = (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    fn()
      .then(() => {
      void queryClient.invalidateQueries({ queryKey: ["market"] });
      void queryClient.invalidateQueries({ queryKey: ["items"] });
    })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed."))
      .finally(() => setBusy(null));
  };

  const sellable = (itemsQuery.data ?? []).filter((i) => !i.equipped && !i.locked);

  return (
    <GameShell>
      <div className="grid max-w-2xl gap-4">
        <h1 className="font-display text-xl text-parchment-100">Market</h1>
        <p className="text-sm text-parchment-500">
          Player-to-player market. Prefer a direct swap? <Link to="/trading" className="text-gold-400 hover:text-gold-300">Open trading</Link>.
        </p>
        {error && (
          <p role="alert" className="text-sm text-blood-400">
            {error}
          </p>
        )}
        {marketQuery.isLoading && <LoadingState label="Loading market…" />}
        {marketQuery.isError && <ErrorState message="Failed to load market." onRetry={() => void marketQuery.refetch()} />}
        {marketQuery.data && marketQuery.data.length === 0 && (
          <EmptyState title="No listings" hint="List an item below to open the market." />
        )}
        {marketQuery.data && marketQuery.data.length > 0 && (
          <Panel title="Listings">
            <ul className="grid gap-2">
              {marketQuery.data.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-2 rounded-md border border-ink-700 bg-ink-900 px-3 py-2">
                  <div>
                    <p className="text-sm text-parchment-100">{l.itemId.replace(/_/g, " ")}</p>
                    <p className="text-xs text-parchment-500">Seller {l.seller}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="level">{l.priceGold}g</Badge>
                    <Button size="sm" disabled={busy !== null} loading={busy === l.id} onClick={() => run(l.id, () => post(`/api/market/${l.id}/buy`))}>
                      Buy
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        <Panel title="Sell an item">
          {sellable.length === 0 ? (
            <p className="text-sm text-parchment-500">Nothing available. Craft gear in your inventory first.</p>
          ) : (
            <div className="grid gap-3">
              <FormField label="Item">
                <select
                  className="h-10 w-full rounded-md border border-ink-600 bg-ink-900 px-3 text-sm text-parchment-100"
                  value={itemId}
                  onChange={(e) => setItemId(e.target.value)}
                >
                  <option value="">Select item…</option>
                  {sellable.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.itemId.replace(/_/g, " ")}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Price (gold)">
                <Input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="500" />
              </FormField>
              <Button
                disabled={busy !== null || !itemId || !price}
                loading={busy === "sell"}
                onClick={() => run("sell", () => post("/api/market", { inventoryItemId: itemId, priceGold: Number(price) }).then(() => {
                  setItemId("");
                  setPrice("");
                }))}
              >
                List for sale
              </Button>
            </div>
          )}
        </Panel>
      </div>
    </GameShell>
  );
}
