import { useEffect, useState } from "react";
import { GameShell } from "@/components/layout/GameShell";
import { PlayerHeader } from "@/components/layout/PlayerHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { playerApi } from "@/features/player/api";
import type { PlayerData } from "@/features/player/api";

export function CharacterPage() {
  const [data, setData] = useState<PlayerData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    playerApi
      .me()
      .then(setData)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to load character."));
  }, []);

  return (
    <GameShell>
      <div className="grid gap-4">
        <h1 className="font-display text-xl text-parchment-100">Character</h1>
        {error && <ErrorState message={error} onRetry={() => window.location.reload()} />}
        {!error && !data && <LoadingState label="Loading character…" />}
        {!error && !data && <EmptyState title="No character" hint="Create one to begin." />}
        {data && (
          <PlayerHeader
            displayName={data.player.displayName}
            classId={data.player.classId}
            archetype={data.archetype}
            level={data.player.level}
            xp={data.player.xp}
            xpNext={data.xpNext}
            power={data.stats?.power ?? 0}
            attack={data.stats?.attack ?? 0}
            defense={data.stats?.defense ?? 0}
            vitality={data.stats?.vitality ?? 0}
          />
        )}
      </div>
    </GameShell>
  );
}
