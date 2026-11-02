import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { GameShell } from "@/components/layout/GameShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { useSocketEvents } from "@/features/realtime/socket";
import { useUi } from "@/stores/ui";

export type BossView = {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  status: string;
  myDamage: number;
  top: { displayName: string; damage: number }[];
};

async function csrfHeaders(): Promise<Record<string, string>> {
  const res = await fetch("/api/auth/csrf", { credentials: "include" });
  const body = (await res.json()) as { data: { csrfToken: string } };
  return { "x-csrf-token": body.data.csrfToken };
}

export function EventsPage() {
  const queryClient = useQueryClient();
  const pushToast = useUi((s) => s.pushToast);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const eventsQuery = useQuery({
    queryKey: ["events"],
    queryFn: async (): Promise<{ id: string; name: string; bosses: BossView[] }[]> => {
      const res = await fetch("/api/events", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: { id: string; name: string; bosses: BossView[] }[] };
      if (!body.success) throw new Error("Failed to load events.");
      return body.data;
    },
  });
  const bossId = eventsQuery.data?.flatMap((e) => e.bosses)[0]?.id ?? null;
  const bossQuery = useQuery({
    queryKey: ["boss", bossId],
    enabled: !!bossId,
    queryFn: async (): Promise<BossView> => {
      const res = await fetch(`/api/boss/${bossId}`, { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: BossView };
      if (!body.success) throw new Error("Failed to load boss.");
      return body.data;
    },
  });

  useSocketEvents({
    onBossUpdate: (p) => {
      void queryClient.invalidateQueries({ queryKey: ["boss"] });
      void queryClient.invalidateQueries({ queryKey: ["events"] });
      if (p.status === "SLAIN") pushToast({ kind: "success", title: "World Boss slain!", message: "Rewards distributed." });
    },
    onReconnect: () => {
      void queryClient.invalidateQueries({ queryKey: ["events"] });
      void queryClient.invalidateQueries({ queryKey: ["boss"] });
    },
  });

  const hit = () => {
    if (!bossId) return;
    setBusy(true);
    setError(null);
    csrfHeaders()
      .then((h) => fetch(`/api/boss/${bossId}/hit`, { method: "POST", credentials: "include", headers: { "content-type": "application/json", ...h }, body: "{}" }))
      .then(async (res) => {
        const body = (await res.json()) as { success: boolean; error?: { message: string } };
        if (!body.success) throw new Error(body.error?.message ?? "Attack failed.");
        void queryClient.invalidateQueries({ queryKey: ["boss"] });
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Attack failed."))
      .finally(() => setBusy(false));
  };

  const boss = bossQuery.data;
  const pct = boss ? Math.max(0, Math.round((boss.hp / boss.maxHp) * 100)) : 0;

  return (
    <GameShell>
      <div className="grid max-w-2xl gap-4">
        <h1 className="font-display text-xl text-parchment-100">Events</h1>
        {eventsQuery.isLoading && <LoadingState label="Loading events…" />}
        {eventsQuery.isError && <ErrorState message="Failed to load events." onRetry={() => void eventsQuery.refetch()} />}
        {eventsQuery.data && eventsQuery.data.length === 0 && (
          <EmptyState title="No active events" hint="The next World Boss invasion begins soon." />
        )}
        {boss && (
          <Panel title={boss.name} actions={<Badge variant={boss.status === "ACTIVE" ? "warning" : "success"}>{boss.status}</Badge>}>
            <div
              role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Boss health"
              className="h-3 overflow-hidden rounded-md bg-ink-800"
            >
              <div className="h-full bg-blood-500 transition-[width] duration-300" style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-1 font-mono text-xs text-parchment-300">
              {boss.hp} / {boss.maxHp} HP · your damage {boss.myDamage}
            </p>
            {error && (
              <p role="alert" className="mt-2 text-sm text-blood-400">
                {error}
              </p>
            )}
            {boss.status === "ACTIVE" && (
              <Button size="sm" loading={busy} onClick={hit} disabled={busy}>
                Strike the boss
              </Button>
            )}
            {boss.top.length > 0 && (
              <ul className="mt-3 grid gap-1">
                {boss.top.map((t) => (
                  <li key={t.displayName} className="flex justify-between text-sm">
                    <span className="text-parchment-100">{t.displayName}</span>
                    <span className="font-mono text-xs text-parchment-500">{t.damage} dmg</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}
      </div>
    </GameShell>
  );
}
