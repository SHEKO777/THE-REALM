import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { GameShell } from "@/components/layout/GameShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";

export type QuestView = {
  id: string | null;
  questId: string;
  kind: "tutorial" | "daily";
  name: string;
  description: string;
  goal: number;
  xp: number;
  progress: number;
  completed: boolean;
  claimed: boolean;
};

export type AchievementView = {
  id: string;
  name: string;
  description: string;
  gems: number;
  unlocked: boolean;
};

async function csrfHeaders(): Promise<Record<string, string>> {
  const res = await fetch("/api/auth/csrf", { credentials: "include" });
  const body = (await res.json()) as { data: { csrfToken: string } };
  return { "x-csrf-token": body.data.csrfToken };
}

export function QuestsPage() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const questsQuery = useQuery({
    queryKey: ["quests"],
    queryFn: async (): Promise<{ quests: QuestView[]; achievements: AchievementView[] }> => {
      const res = await fetch("/api/quests", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: { quests: QuestView[]; achievements: AchievementView[] } };
      if (!body.success) throw new Error("Failed to load quests.");
      return body.data;
    },
  });
  const data = questsQuery.data;

  const claim = (id: string) => {
    setBusy(id);
    setError(null);
    csrfHeaders()
      .then((h) => fetch(`/api/quest-progress/${id}/claim`, { method: "POST", credentials: "include", headers: { "content-type": "application/json", ...h }, body: "{}" }))
      .then(async (res) => {
        const body = (await res.json()) as { success: boolean; error?: { message: string } };
        if (!body.success) throw new Error(body.error?.message ?? "Claim failed.");
        void queryClient.invalidateQueries({ queryKey: ["quests"] });
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Claim failed."))
      .finally(() => setBusy(null));
  };

  const renderQuest = (q: QuestView) => (
    <li key={`${q.kind}:${q.questId}`} className="rounded-md border border-ink-700 bg-ink-900 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-sm text-parchment-100">
            {q.name} <span className="font-mono text-xs text-parchment-500">{q.progress}/{q.goal}</span>
          </p>
          <p className="text-xs text-parchment-500">{q.description} · +{q.xp} XP</p>
        </div>
        {q.claimed ? (
          <Badge variant="success">Claimed</Badge>
        ) : q.completed && q.id ? (
          <Button size="sm" disabled={busy !== null} loading={busy === q.id} onClick={() => claim(q.id!)}>
            Claim
          </Button>
        ) : (
          <Badge variant="role">{Math.round((q.progress / q.goal) * 100)}%</Badge>
        )}
      </div>
    </li>
  );

  return (
    <GameShell>
      <div className="grid max-w-2xl gap-4">
        <h1 className="font-display text-xl text-parchment-100">Quests</h1>
        {questsQuery.isLoading && <LoadingState label="Loading quests…" />}
        {questsQuery.isError && <ErrorState message="Failed to load quests." onRetry={() => void questsQuery.refetch()} />}
        {data && (
          <>
            {error && (
              <p role="alert" className="text-sm text-blood-400">
                {error}
              </p>
            )}
            <Panel title="Tutorial">
              {data.quests.filter((q) => q.kind === "tutorial").length === 0 ? (
                <EmptyState title="No tutorial quests" hint="Begin your journey." />
              ) : (
                <ul className="grid gap-2">{data.quests.filter((q) => q.kind === "tutorial").map(renderQuest)}</ul>
              )}
            </Panel>
            <Panel title="Daily">
              <ul className="grid gap-2">{data.quests.filter((q) => q.kind === "daily").map(renderQuest)}</ul>
            </Panel>
            <Panel title="Achievements">
              <ul className="grid gap-2">
                {data.achievements.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 rounded-md border border-ink-700 bg-ink-900 px-3 py-2">
                    <div>
                      <p className="text-sm text-parchment-100">{a.name}</p>
                      <p className="text-xs text-parchment-500">{a.description} · +{a.gems} gems</p>
                    </div>
                    {a.unlocked ? <Badge variant="success">Unlocked</Badge> : <Badge variant="phase">Locked</Badge>}
                  </li>
                ))}
              </ul>
            </Panel>
          </>
        )}
      </div>
    </GameShell>
  );
}
