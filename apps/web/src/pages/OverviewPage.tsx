import { useEffect, useState } from "react";
import { GameShell } from "@/components/layout/GameShell";
import { PlayerHeader } from "@/components/layout/PlayerHeader";
import { ErrorState, LoadingState } from "@/components/ui/States";
import { EconomySection } from "@/features/economy/Panel";
import { playerApi, type PlayerData } from "@/features/player/api";

export function OverviewPage() {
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
        <h1 className="font-display text-xl text-parchment-100">Overview</h1>
        {error && <ErrorState message={error} onRetry={() => window.location.reload()} />}
        {!error && !data && <LoadingState label="Loading overview…" />}
        {data && (
          <>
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
            <EconomySection />
          </>
        )}
      </div>
    </GameShell>
  );
}
