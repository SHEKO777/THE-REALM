import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GameShell } from "@/components/layout/GameShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";

type Cargo = { gold: number; resources: Record<string, number>; items: string[] };

type Caravan = {
  id: string;
  kind: string;
  status: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  departsAt: string;
  arrivesAt: string;
  progress: number;
  position: { x: number; y: number } | null;
  escorted: boolean;
  escortedBy: string | null;
  cargo?: Cargo;
  missionType: string | null;
  missionId: string | null;
  result: unknown;
};

type Marker = {
  id: string;
  kind: string;
  status: string;
  position: { x: number; y: number } | null;
  to: { x: number; y: number };
  progress: number;
  escorted: boolean;
  owner: string;
};

type Recipe = {
  id: string;
  name: string;
  description: string;
  smithName: string;
  craftMs: number;
  cost: Record<string, number>;
  power: number;
  slot: string;
  unlocked: boolean;
};

type Job = {
  id: string;
  recipeId: string;
  blacksmithId: string | null;
  status: string;
  materials: Record<string, number>;
  caravanId: string | null;
  completesAt: string | null;
};

type Lair = { id: string; name: string; kind: string; x: number; y: number; status: string };

function fmtMs(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 90 ? `${m}m` : `${(m / 60).toFixed(1)}h`;
}

function eta(arrivesAt: string, nowMs: number): string {
  return fmtMs(Date.parse(arrivesAt) - nowMs);
}

async function postJson<T>(url: string, payload: unknown): Promise<T> {
  const csrf = await (await fetch("/api/auth/csrf", { credentials: "include" })).json();
  const res = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json", "x-csrf-token": csrf.data.csrfToken },
    body: JSON.stringify(payload),
  });
  const body = (await res.json()) as { success: boolean; data: T; error?: { message: string } };
  if (!body.success) throw new Error(body.error?.message ?? "Failed.");
  return body.data;
}

function cargoLabel(c?: Cargo): string {
  if (!c) return "sealed orders";
  const parts: string[] = [];
  if (c.gold > 0) parts.push(`${c.gold}g`);
  for (const [k, v] of Object.entries(c.resources)) if (v > 0) parts.push(`${v} ${k}`);
  if (c.items.length > 0) parts.push(`${c.items.length} item${c.items.length > 1 ? "s" : ""}`);
  return parts.length ? parts.join(" · ") : "empty";
}

export function CaravansPage() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Wall-clock for ETAs, ticking only (purity rule: no Date.now() in render).
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [toX, setToX] = useState("");
  const [toY, setToY] = useState("");
  const [gold, setGold] = useState("");
  const [escort, setEscort] = useState(false);
  const [smithId, setSmithId] = useState<string>("");

  const mineQuery = useQuery({
    queryKey: ["caravans"],
    queryFn: async (): Promise<Caravan[]> => {
      const res = await fetch("/api/caravans", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: Caravan[] };
      if (!body.success) throw new Error("Failed to load caravans.");
      return body.data;
    },
    refetchInterval: 10_000,
  });
  const roadQuery = useQuery({
    queryKey: ["world-caravans"],
    queryFn: async (): Promise<Marker[]> => {
      const res = await fetch("/api/world/caravans", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: Marker[] };
      if (!body.success) throw new Error("Failed to load the road.");
      return body.data;
    },
    refetchInterval: 10_000,
  });
  const recipesQuery = useQuery({
    queryKey: ["craft-recipes"],
    queryFn: async (): Promise<Recipe[]> => {
      const res = await fetch("/api/craft/recipes", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: Recipe[] };
      if (!body.success) throw new Error("Failed to load recipes.");
      return body.data;
    },
  });
  const jobsQuery = useQuery({
    queryKey: ["craft-jobs"],
    queryFn: async (): Promise<Job[]> => {
      const res = await fetch("/api/craft/jobs", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: Job[] };
      if (!body.success) throw new Error("Failed to load jobs.");
      return body.data;
    },
    refetchInterval: 15_000,
  });
  const lairsQuery = useQuery({
    queryKey: ["world-bosses"],
    queryFn: async (): Promise<Lair[]> => {
      const res = await fetch("/api/world/bosses", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: Lair[] };
      if (!body.success) throw new Error("Failed to load lairs.");
      return body.data;
    },
    refetchInterval: 30_000,
  });

  const run = <T,>(key: string, what: (d: T) => string, fn: () => Promise<T>) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    fn()
      .then((d) => {
        setNotice(what(d));
        for (const q of [["caravans"], ["world-caravans"], ["craft-jobs"], ["items"], ["economy"]]) {
          void queryClient.invalidateQueries({ queryKey: q });
        }
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed."))
      .finally(() => setBusy(null));
  };

  const smiths = (lairsQuery.data ?? []).filter((l) => l.kind === "BLACKSMITH" && l.status === "ACTIVE");
  const recipes = recipesQuery.data ?? [];
  const jobs = jobsQuery.data ?? [];
  const mine = mineQuery.data ?? [];
  const road = (roadQuery.data ?? []).filter((m) => m.status === "TRAVELING");
  const travelling = mine.some((c) => c.status === "TRAVELING") || jobs.some((j) => j.status === "IN_PROGRESS");
  useEffect(() => {
    if (!travelling) return;
    const id = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(id);
  }, [travelling]);

  return (
    <GameShell>
      <div className="grid max-w-3xl gap-4">
        <div>
          <h1 className="font-display text-xl text-parchment-100">Caravans & Crafting</h1>
          <p className="text-sm text-parchment-500">
            Wagons carry gold and goods across real ground in real time. Escorted trains fight off ambushes; lone
            trains risk interception — a won ambush captures the cargo a third of the time, burns it a third, and
            watches it limp on the rest.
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

        <Panel title="Dispatch wagons">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-xs text-parchment-500">
              Destination X
              <input value={toX} onChange={(e) => setToX(e.target.value)} inputMode="numeric" className="rounded border border-ink-600 bg-ink-800 px-2 py-1 text-sm text-parchment-100" />
            </label>
            <label className="grid gap-1 text-xs text-parchment-500">
              Destination Y
              <input value={toY} onChange={(e) => setToY(e.target.value)} inputMode="numeric" className="rounded border border-ink-600 bg-ink-800 px-2 py-1 text-sm text-parchment-100" />
            </label>
            <label className="grid gap-1 text-xs text-parchment-500">
              Gold aboard
              <input value={gold} onChange={(e) => setGold(e.target.value)} inputMode="numeric" placeholder="0" className="rounded border border-ink-600 bg-ink-800 px-2 py-1 text-sm text-parchment-100" />
            </label>
            <label className="flex items-center gap-2 text-xs text-parchment-300">
              <input type="checkbox" checked={escort} onChange={(e) => setEscort(e.target.checked)} className="accent-[#c9a227]" />
              Attach my host as escort
            </label>
          </div>
          <div className="mt-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={busy !== null || toX === "" || toY === ""}
              loading={busy === "dispatch"}
              onClick={() =>
                run("dispatch", () => "Wagons rolling.", () =>
                  postJson<unknown>("/api/caravans", {
                    toX: Number(toX),
                    toY: Number(toY),
                    cargo: { gold: Number(gold || 0), resources: {}, items: [] },
                    escort,
                  }),
                )
              }
            >
              Dispatch
            </Button>
          </div>
        </Panel>

        <Panel title="My caravans">
          {mineQuery.isLoading && <LoadingState label="Loading caravans…" />}
          {mineQuery.isError && <ErrorState message="Failed to load caravans." onRetry={() => void mineQuery.refetch()} />}
          {mineQuery.data && mine.length === 0 && <EmptyState title="No wagons abroad" hint="Dispatch your first caravan above." />}
          <ul className="grid gap-2">
            {mine.map((c) => (
              <li key={c.id} className="rounded-md border border-ink-700 bg-ink-900 px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-parchment-100">
                    ({c.from.x}, {c.from.y}) → ({c.to.x}, {c.to.y})
                  </span>
                  <span className="flex gap-1">
                    <Badge variant={c.status === "TRAVELING" ? "level" : c.status === "FAILED" ? "warning" : "success"}>{c.status}</Badge>
                    {c.escorted && <Badge variant="success">Escorted</Badge>}
                  </span>
                </div>
                <p className="mt-1 text-xs text-parchment-500">
                  {cargoLabel(c.cargo)}
                  {c.status === "TRAVELING" ? ` · arrives in ${eta(c.arrivesAt, nowMs)}` : ""}
                  {c.missionType ? ` · ${c.missionType}` : ""}
                </p>
                <div className="mt-1 h-1.5 overflow-hidden rounded bg-ink-800">
                  <div className="h-full rounded bg-gold-500" style={{ width: `${Math.round(c.progress * 100)}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Wagons on the road">
          {roadQuery.isLoading && <LoadingState label="Watching the road…" />}
          {road.length === 0 && !roadQuery.isLoading ? (
            <EmptyState title="The road is quiet" hint="No caravans are travelling right now." />
          ) : (
            <ul className="grid gap-2">
              {road.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-2 rounded-md border border-ink-700 bg-ink-900 px-3 py-2 text-sm">
                  <span className="text-parchment-300">
                    {m.owner} → ({m.to.x}, {m.to.y}) · {Math.round(m.progress * 100)}%
                    {m.escorted ? " · escorted" : " · lone"}
                  </span>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy !== null}
                    loading={busy === `x:${m.id}`}
                    onClick={() => run(`x:${m.id}`, (d: { outcome: string }) => `Ambush resolved: ${d.outcome}.`, () => postJson<{ outcome: string }>(`/api/caravans/${m.id}/intercept`, {}))}
                  >
                    Intercept
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Blacksmith crafting">
          {recipesQuery.isLoading && <LoadingState label="Reading the recipe book…" />}
          <ul className="grid gap-2">
            {recipes.map((r) => (
              <li key={r.id} className="rounded-md border border-ink-700 bg-ink-900 px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-parchment-100">
                    {r.name} <span className="text-xs text-parchment-500">+{r.power} power · {Object.entries(r.cost).map(([k, v]) => `${v} ${k}`).join(" + ")} · {fmtMs(r.craftMs)} at the anvil</span>
                  </span>
                  {r.unlocked ? <Badge variant="success">Known</Badge> : <Badge variant="warning">Locked — {r.smithName}</Badge>}
                </div>
                <p className="mt-1 text-xs text-parchment-500">{r.description}</p>
                {r.unlocked && (
                  <div className="mt-2 flex items-center gap-2">
                    <select
                      value={smithId}
                      onChange={(e) => setSmithId(e.target.value)}
                      className="rounded border border-ink-600 bg-ink-800 px-2 py-1 text-xs text-parchment-100"
                      aria-label={`Smith for ${r.name}`}
                    >
                      <option value="">Choose a smith…</option>
                      {smiths.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.x}, {s.y})
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy !== null || smithId === ""}
                      loading={busy === `craft:${r.id}`}
                      onClick={() => run(`craft:${r.id}`, () => `${r.name} commissioned — wagons carry the materials.`, () => postJson<unknown>("/api/craft/jobs", { recipeId: r.id, blacksmithId: smithId }))}
                    >
                      Commission
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {jobs.length > 0 && (
            <ul className="mt-2 grid gap-2">
              {jobs.map((j) => (
                <li key={j.id} className="flex items-center justify-between gap-2 rounded-md border border-ink-700 bg-ink-900 px-3 py-2 text-sm">
                  <span className="text-parchment-300">
                    {j.recipeId.replace(/_/g, " ")} · {j.status}
                    {j.status === "IN_PROGRESS" && j.completesAt ? ` · ready ${eta(j.completesAt, nowMs)}` : ""}
                  </span>
                  {j.status === "IN_PROGRESS" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy !== null}
                      loading={busy === `collect:${j.id}`}
                      onClick={() => run(`collect:${j.id}`, () => "Work collected.", () => postJson<unknown>(`/api/craft/jobs/${j.id}/collect`, {}))}
                    >
                      Collect
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </GameShell>
  );
}
