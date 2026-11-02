import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { GameShell } from "@/components/layout/GameShell";
import { Badge } from "@/components/ui/Badge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";

export type ScoutReport = {
  target: {
    x: number;
    y: number;
    terrain: string;
    isCapital: boolean;
    heldBy: string | null;
    landmark: { kind: string; name: string } | null;
    difficulty: { band: string; rewardMult: number; risk: number };
  };
  nearbyLandmarks: { x: number; y: number; kind: string; name: string; distance: number }[];
  armiesSighted: { displayName: string; mine: boolean; band: string; distance: number }[];
  nearbyBosses: { name: string; kind: string; x: number; y: number; distance: number }[];
  exploredTiles: number;
};

export type ScoutMission = {
  id: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  status: string;
  departsAt: string;
  arrivesAt: string;
  resolvedAt: string | null;
  result: ScoutReport | null;
};

function countdown(arrivesAt: string, nowMs: number): string {
  const ms = Math.max(0, Date.parse(arrivesAt) - nowMs);
  const s = Math.ceil(ms / 1000);
  if (s < 90) return `${s}s`;
  const m = Math.ceil(s / 60);
  return `${m}m`;
}

export function ScoutingPage() {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const query = useQuery({
    queryKey: ["scouts"],
    queryFn: async (): Promise<ScoutMission[]> => {
      const res = await fetch("/api/scout", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: ScoutMission[]; error?: { message: string } };
      if (!body.success) throw new Error(body.error?.message ?? "Failed to load scouting missions.");
      return body.data;
    },
    refetchInterval: 15_000,
  });

  const missions = query.data ?? [];
  const live = missions.some((m) => m.status === "SCOUTING" || m.status === "RESOLVING");
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [live]);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => void query.refetch(), 10_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);

  return (
    <GameShell>
      <div className="grid max-w-3xl gap-4">
        <div>
          <h1 className="font-display text-xl text-parchment-100">Scouting</h1>
          <p className="text-sm text-parchment-500">
            Riders leave your garrison, map distant ground, and return with what they saw. Only your own missions are listed here.
          </p>
        </div>
        {query.isLoading && <LoadingState label="Loading missions…" />}
        {query.isError && <ErrorState message="Failed to load scouting missions." onRetry={() => void query.refetch()} />}
        {query.data && missions.length === 0 && (
          <EmptyState title="No scouts abroad" hint="Select any tile on the World Map and send scouts." />
        )}
        {missions.map((m) => (
          <article key={m.id} className="grid gap-2 rounded-lg border border-ink-700 bg-ink-850 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm text-gold-300">
                ({m.from.x}, {m.from.y}) → ({m.to.x}, {m.to.y})
              </h2>
              {m.status === "COMPLETE" ? (
                <Badge variant="success">Report ready</Badge>
              ) : (
                <Badge variant="level">Out · {countdown(m.arrivesAt, nowMs)}</Badge>
              )}
            </div>
            {m.status === "COMPLETE" && m.result ? (
              <dl className="grid gap-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-parchment-500">Ground</dt>
                  <dd className="capitalize text-parchment-100">
                    {m.result.target.terrain}
                    {m.result.target.isCapital ? " · capital" : ""}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-parchment-500">Held by</dt>
                  <dd className="text-parchment-100">{m.result.target.heldBy ?? "No one"}</dd>
                </div>
                {m.result.target.landmark && (
                  <div className="flex justify-between">
                    <dt className="text-parchment-500">Site</dt>
                    <dd className="text-parchment-100">
                      {m.result.target.landmark.name} ({m.result.target.landmark.kind})
                    </dd>
                  </div>
                )}
                <div className="flex justify-between">
                  <dt className="text-parchment-500">Danger</dt>
                  <dd className="text-parchment-100">
                    {m.result.target.difficulty.band} · risk {Math.round(m.result.target.difficulty.risk * 100)}% · rewards ×
                    {m.result.target.difficulty.rewardMult}
                  </dd>
                </div>
                <div>
                  <dt className="text-parchment-500">Hosts sighted</dt>
                  {m.result.armiesSighted.length === 0 ? (
                    <dd className="text-xs text-parchment-500">None within sight.</dd>
                  ) : (
                    <ul className="mt-1 grid gap-1">
                      {m.result.armiesSighted.map((a, i) => (
                        <li key={i} className="text-xs text-parchment-300">
                          {a.displayName}
                          {a.mine ? " (yours)" : ""} — {a.band} · {a.distance} tiles away
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {m.result.nearbyBosses.length > 0 && (
                  <div>
                    <dt className="text-parchment-500">Lairs in sight</dt>
                    <ul className="mt-1 grid gap-1">
                      {m.result.nearbyBosses.map((l, i) => (
                        <li key={i} className="text-xs text-blood-400">
                          {l.name} ({l.kind === "BLACKSMITH" ? "blacksmith" : "boss"}) · ({l.x}, {l.y})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {m.result.nearbyLandmarks.length > 0 && (
                  <div>
                    <dt className="text-parchment-500">Nearby sites</dt>
                    <ul className="mt-1 grid gap-1">
                      {m.result.nearbyLandmarks.map((l, i) => (
                        <li key={i} className="text-xs text-parchment-300">
                          {l.name} ({l.kind}) · ({l.x}, {l.y})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="text-xs text-parchment-500">{m.result.exploredTiles} tiles charted and unveiled on your map.</p>
              </dl>
            ) : (
              <p className="text-xs text-parchment-500">Riders are still out. The report lands here when they return.</p>
            )}
          </article>
        ))}
      </div>
    </GameShell>
  );
}
