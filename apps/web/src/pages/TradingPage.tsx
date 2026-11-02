import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { GameShell } from "@/components/layout/GameShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { Panel } from "@/components/ui/Card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";

export type TradeView = {
  id: string;
  proposer: string;
  partner: string;
  outgoing: boolean;
  offerItems: { inventoryItemId: string; itemId: string }[];
  offerGold: number;
  offerResources: Record<string, number>;
  requestItems: { inventoryItemId: string; itemId: string }[];
  requestGold: number;
  requestResources: Record<string, number>;
  status: string;
  castle: { id: string; name: string; x: number; y: number } | null;
  proposerConfirm: boolean;
  partnerConfirm: boolean;
  proposerCaravanId: string | null;
  partnerCaravanId: string | null;
  expiresAt: string | null;
  settledAt: string | null;
};

type Castle = { id: string; name: string; x: number; y: number };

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

function statusVariant(status: string): "warning" | "success" | "role" | "level" {
  if (status === "SETTLED") return "success";
  if (status === "PROPOSED" || status === "ACCEPTED") return "warning";
  if (status === "IN_TRANSIT" || status === "DELIVERED") return "level";
  return "role";
}

export function TradingPage() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [partner, setPartner] = useState("");
  const [gold, setGold] = useState("");
  const [castleId, setCastleId] = useState("");
  const tradesQuery = useQuery({
    queryKey: ["trades"],
    queryFn: async (): Promise<TradeView[]> => {
      const res = await fetch("/api/trades", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: TradeView[] };
      if (!body.success) throw new Error("Failed to load trades.");
      return body.data;
    },
    refetchInterval: 15_000,
  });
  const castlesQuery = useQuery({
    queryKey: ["trade-castles"],
    queryFn: async (): Promise<Castle[]> => {
      const res = await fetch("/api/world/castles", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: Castle[] };
      if (!body.success) throw new Error("Failed to load trade castles.");
      return body.data;
    },
  });

  const run = (key: string, what: string | null, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    fn()
      .then(() => {
        if (what) setNotice(what);
        void queryClient.invalidateQueries({ queryKey: ["trades"] });
        void queryClient.invalidateQueries({ queryKey: ["caravans"] });
        void queryClient.invalidateQueries({ queryKey: ["items"] });
        void queryClient.invalidateQueries({ queryKey: ["economy"] });
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed."))
      .finally(() => setBusy(null));
  };

  const castles = castlesQuery.data ?? [];

  return (
    <GameShell>
      <div className="grid max-w-2xl gap-4">
        <div>
          <h1 className="font-display text-xl text-parchment-100">Trading</h1>
          <p className="text-sm text-parchment-500">
            Both rulers wagon their goods to a protected trade castle. Settlement happens only after both deliveries
            land and both sides confirm the delivered goods — even gold rides a caravan.
          </p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-blood-400">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-sm text-moss-400">
            {notice}
          </p>
        )}
        {tradesQuery.isLoading && <LoadingState label="Loading trades…" />}
        {tradesQuery.isError && <ErrorState message="Failed to load trades." onRetry={() => void tradesQuery.refetch()} />}
        {tradesQuery.data && tradesQuery.data.length === 0 && (
          <EmptyState title="No trades" hint="Propose a gold offer below to begin." />
        )}
        {tradesQuery.data && tradesQuery.data.length > 0 && (
          <Panel title="Your trades">
            <ul className="grid gap-2">
              {tradesQuery.data.map((t) => {
                const myCaravan = t.outgoing ? t.proposerCaravanId : t.partnerCaravanId;
                const iConfirmed = t.outgoing ? t.proposerConfirm : t.partnerConfirm;
                const live = ["PROPOSED", "ACCEPTED", "IN_TRANSIT", "DELIVERED"].includes(t.status);
                return (
                  <li key={t.id} className="rounded-md border border-ink-700 bg-ink-900 px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm text-parchment-100">
                        {t.outgoing ? `To ${t.partner}` : `From ${t.proposer}`}
                      </p>
                      <Badge variant={statusVariant(t.status)}>{t.status}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-parchment-500">
                      Offer {t.offerGold}g{t.offerItems.length > 0 && ` + ${t.offerItems.length} item(s)`} · Ask {t.requestGold}g
                      {t.requestItems.length > 0 && ` + ${t.requestItems.length} item(s)`}
                      {t.castle ? ` · ${t.castle.name} (${t.castle.x}, ${t.castle.y})` : ""}
                    </p>
                    {t.expiresAt && live && (
                      <p className="text-xs text-parchment-500">Expires {new Date(t.expiresAt).toLocaleString()}</p>
                    )}
                    {(t.status === "ACCEPTED" || t.status === "IN_TRANSIT") && !myCaravan && (
                      <p className="text-xs text-gold-300">Waiting on your wagons — dispatch below.</p>
                    )}
                    {t.status === "DELIVERED" && (
                      <p className="text-xs text-gold-300">
                        Goods at the castle — inspect, then confirm. {iConfirmed ? "You confirmed." : ""}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {t.status === "PROPOSED" && !t.outgoing && (
                        <Button size="sm" disabled={busy !== null} loading={busy === `a:${t.id}`} onClick={() => run(`a:${t.id}`, "Offer accepted — dispatch your wagons.", () => post(`/api/trades/${t.id}/accept`))}>
                          Accept
                        </Button>
                      )}
                      {(t.status === "ACCEPTED" || t.status === "IN_TRANSIT") && !myCaravan && (
                        <Button size="sm" variant="secondary" disabled={busy !== null} loading={busy === `d:${t.id}`} onClick={() => run(`d:${t.id}`, "Wagons rolling to the castle.", () => post(`/api/trades/${t.id}/dispatch`))}>
                          Dispatch wagons
                        </Button>
                      )}
                      {t.status === "DELIVERED" && !iConfirmed && (
                        <Button size="sm" disabled={busy !== null} loading={busy === `f:${t.id}`} onClick={() => run(`f:${t.id}`, "Exchange confirmed.", () => post(`/api/trades/${t.id}/confirm`))}>
                          Confirm exchange
                        </Button>
                      )}
                      {(t.status === "PROPOSED" || (t.status === "ACCEPTED" && !t.proposerCaravanId && !t.partnerCaravanId)) && (
                        <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => run(`c:${t.id}`, "Trade cancelled — escrow refunded.", () => post(`/api/trades/${t.id}/cancel`))}>
                          Cancel
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Panel>
        )}
        <Panel title="Propose trade (gold offer)">
          <div className="grid gap-3">
            <FormField label="Partner display name">
              <Input value={partner} onChange={(e) => setPartner(e.target.value)} placeholder="TraderBen" />
            </FormField>
            <FormField label="Offer gold">
              <Input inputMode="numeric" value={gold} onChange={(e) => setGold(e.target.value)} placeholder="100" />
            </FormField>
            <FormField label="Trade castle">
              <select
                value={castleId}
                onChange={(e) => setCastleId(e.target.value)}
                className="rounded border border-ink-600 bg-ink-800 px-2 py-1 text-sm text-parchment-100"
              >
                <option value="">Choose a castle…</option>
                {castles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.x}, {c.y})
                  </option>
                ))}
              </select>
            </FormField>
            <Button
              disabled={busy !== null || !partner || !castleId}
              loading={busy === "new"}
              onClick={() =>
                run("new", null, () =>
                  post("/api/trades", {
                    partner,
                    castleId,
                    offer: { items: [], gold: Number(gold) || 0 },
                    request: { items: [], gold: 0 },
                  }).then(() => {
                    setPartner("");
                    setGold("");
                    setCastleId("");
                  }),
                )
              }
            >
              Propose
            </Button>
            <p className="text-xs text-parchment-500">Both caravans must reach the castle before anyone can confirm.</p>
          </div>
        </Panel>
      </div>
    </GameShell>
  );
}
