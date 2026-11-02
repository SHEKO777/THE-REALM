import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { GameShell } from "@/components/layout/GameShell";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { cn } from "@/lib/cn";

export type RankingEntry = {
  rank: number;
  displayName: string;
  classId: string;
  /** Phase 16: display label for the ruler archetype (server-provided). */
  archetype?: { id: string; name: string };
  level: number;
  power: number;
  territories: number;
};

type Metric = "power" | "territories" | "level";

const METRICS: { id: Metric; label: string }[] = [
  { id: "power", label: "Power" },
  { id: "territories", label: "Territory" },
  { id: "level", label: "Level" },
];

export function RankingsPage() {
  const [metric, setMetric] = useState<Metric>("power");
  const [page, setPage] = useState(1);
  const rankingsQuery = useQuery({
    queryKey: ["rankings", metric, page],
    queryFn: async (): Promise<{ entries: RankingEntry[]; total: number; page: number; pageSize: number }> => {
      const res = await fetch(`/api/rankings?by=${metric}&page=${page}`, { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: { entries: RankingEntry[]; total: number; page: number; pageSize: number } };
      if (!body.success) throw new Error("Failed to load rankings.");
      return body.data;
    },
  });
  const data = rankingsQuery.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <GameShell>
      <div className="grid max-w-2xl gap-4">
        <h1 className="font-display text-xl text-parchment-100">Rankings</h1>
        <div className="flex gap-2" role="tablist" aria-label="Ranking metric">
          {METRICS.map((m) => (
            <Button
              key={m.id}
              size="sm"
              variant={metric === m.id ? "primary" : "secondary"}
              onClick={() => {
                setMetric(m.id);
                setPage(1);
              }}
            >
              {m.label}
            </Button>
          ))}
        </div>
        {rankingsQuery.isLoading && <LoadingState label="Loading rankings…" />}
        {rankingsQuery.isError && <ErrorState message="Failed to load rankings." onRetry={() => void rankingsQuery.refetch()} />}
        {data && data.entries.length === 0 && <EmptyState title="No ranked players yet" hint="Be the first." />}
        {data && data.entries.length > 0 && (
          <Panel title={`${METRICS.find((m) => m.id === metric)?.label} leaders`}>
            <ol className="grid gap-1">
              {data.entries.map((e) => (
                <li
                  key={e.displayName}
                  className={cn(
                    "flex items-center gap-3 rounded-md border border-ink-700 bg-ink-900 px-3 py-2 text-sm",
                    e.rank <= 3 && "border-gold-700",
                  )}
                >
                  <span className="w-8 font-mono text-gold-300">#{e.rank}</span>
                  <span className="flex-1 truncate text-parchment-100">{e.displayName}</span>
                  <span className="hidden text-xs capitalize text-parchment-500 sm:inline">{e.archetype?.name ?? e.classId}</span>
                  <span className="font-mono text-xs text-parchment-300">Lv{e.level} · {e.power} power · {e.territories} tiles</span>
                </li>
              ))}
            </ol>
            <div className="mt-3 flex items-center justify-between">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <span className="text-xs text-parchment-500">
                Page {page} of {pages}
              </span>
              <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          </Panel>
        )}
      </div>
    </GameShell>
  );
}
