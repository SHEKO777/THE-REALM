import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { GameShell } from "@/components/layout/GameShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";

export type AttackView = {
  id: string;
  outgoing: boolean;
  attacker: string;
  defender: string | null;
  fromX: number; fromY: number; toX: number; toY: number;
  /** Map Phase 13B/13C: region-world rows carry server-owned region ids. */
  fromRegion?: string | null;
  toRegion?: string | null;
  /** ArmyComposition: type -> count (both grid and region rows). */
  units: Record<string, number>;
  status: string;
  departsAt: string;
  arrivesAt: string;
  resolvedAt: string | null;
  result: null | { attackerWins: boolean; conquered: boolean; attackerPower: number; defenderPower: number };
};

/**
 * Map Phase 13C: the march's endpoints as text. Region-world rows show ONLY
 * the server's region ids — the synthetic coordinates (100000+N) the server
 * stores internally must never reach a player. Grid rows keep coordinates.
 */
export function marchEndpoints(a: Pick<AttackView, "fromRegion" | "toRegion" | "fromX" | "fromY" | "toX" | "toY">): string {
  if (a.fromRegion && a.toRegion) return `${a.fromRegion} → ${a.toRegion}`;
  return `(${a.fromX},${a.fromY}) → (${a.toX},${a.toY})`;
}

async function csrfHeaders(): Promise<Record<string, string>> {
  const res = await fetch("/api/auth/csrf", { credentials: "include" });
  const body = (await res.json()) as { data: { csrfToken: string } };
  return { "x-csrf-token": body.data.csrfToken };
}

function eta(arrivesAt: string): string {
  const ms = Math.max(0, new Date(arrivesAt).getTime() - Date.now());
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function BattlesPage() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const attacksQuery = useQuery({
    queryKey: ["attacks"],
    queryFn: async (): Promise<AttackView[]> => {
      const res = await fetch("/api/attacks", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: AttackView[] };
      if (!body.success) throw new Error("Failed to load battles.");
      return body.data;
    },
  });

  const cancel = (id: string) => {
    setBusy(id);
    csrfHeaders()
      .then((h) => fetch(`/api/attacks/${id}/cancel`, { method: "POST", credentials: "include", headers: { "content-type": "application/json", ...h }, body: "{}" }))
      .then(async (res) => {
        const body = (await res.json()) as { success: boolean; error?: { message: string } };
        if (!body.success) throw new Error(body.error?.message ?? "Cancel failed.");
        void queryClient.invalidateQueries({ queryKey: ["attacks"] });
      })
      .catch(() => setBusy(null))
      .finally(() => setBusy(null));
  };

  return (
    <GameShell>
      <div className="grid max-w-2xl gap-4">
        <h1 className="font-display text-xl text-parchment-100">Battles</h1>
        {attacksQuery.isLoading && <LoadingState label="Loading battles…" />}
        {attacksQuery.isError && <ErrorState message="Failed to load battles." onRetry={() => void attacksQuery.refetch()} />}
        {attacksQuery.data && attacksQuery.data.length === 0 && (
          <EmptyState title="No battles" hint="Select an enemy tile on the World Map to attack." />
        )}
        {attacksQuery.data?.map((a) => (
          <Panel
            key={a.id}
            title={`${a.outgoing ? "Attacking" : "Defending"} ${marchEndpoints(a)}`}
            actions={
              <Badge variant={a.status === "MARCHING" ? "warning" : a.status === "RESOLVED" ? (a.result?.attackerWins === (a.outgoing) ? "success" : "error") : "role"}>
                {a.status}
              </Badge>
            }
          >
            <div className="grid gap-2 text-sm text-parchment-300">
              <p>
                {a.outgoing ? `Target: ${a.defender ?? "wilderness"}` : `Attacker: ${a.attacker}`} ·{" "}
                {Object.entries(a.units).map(([t, n]) => `${n}× ${t}`).join(", ")}
              </p>
              {a.status === "MARCHING" && <p className="font-mono">Arrives in {eta(a.arrivesAt)}</p>}
              {a.status === "RESOLVED" && a.result && (
                <p>
                  {a.result.attackerWins ? "Attacker victory" : "Defender held"} (power {a.result.attackerPower} vs{" "}
                  {a.result.defenderPower}){a.result.conquered ? " — territory conquered" : ""}
                </p>
              )}
              {a.outgoing && a.status === "MARCHING" && (
                <Button size="sm" variant="secondary" disabled={busy !== null} loading={busy === a.id} onClick={() => cancel(a.id)}>
                  Cancel march
                </Button>
              )}
            </div>
          </Panel>
        ))}
      </div>
    </GameShell>
  );
}
