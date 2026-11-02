import type { RegionScoutRecallDestination, RegionScoutView } from "@the-realm/shared";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { LoadingState } from "@/components/ui/States";
import type { ApiError } from "./regionWorldApi";

/**
 * Phase 25 — the ONLY panel a fogged region can open.
 *
 * It deliberately renders no owner, colour, terrain, building, garrison or
 * capital data (the server never sends any for a hidden region). It shows the
 * public region id, the ruler's own scout state, and the real frontier
 * candidates the server derived from TileEdge adjacency.
 */
export function FrontierPanel({
  regionKey,
  scout,
  loading,
  error,
  launch,
  cancel,
  onClose,
}: {
  regionKey: string;
  scout: RegionScoutView | null;
  loading: boolean;
  error: ApiError | null;
  launch: { isPending: boolean; error: ApiError | null; mutate: (targetRegionKey: string) => void };
  cancel: {
    isPending: boolean;
    error: ApiError | null;
    mutate: (missionId: string, destination: RegionScoutRecallDestination) => void;
  };
  onClose: () => void;
}) {
  const candidate = scout?.candidates.find((c) => c.targetRegionKey === regionKey) ?? null;
  const mission = scout?.mission ?? null;
  const actionError = launch.error ?? cancel.error;
  const hq = scout?.hq ?? null;
  const returning = mission?.status === "RETURNING";
  const recall = scout?.recall ?? null;
  const returningTo = recall?.returningTo ?? null;
  const canPrevious = !returning && !!recall?.canReturnToPrevious && !cancel.isPending;
  const canCamp = !returning && !!recall?.canReturnToHq && !cancel.isPending;
  const previousReason =
    recall?.previousReason ??
    (recall?.previousRegionKey
      ? "No known land route back to the previous region."
      : "No previous region is recorded for this scout.");
  const campReason =
    recall?.hqReason ??
    (!hq ? "Build a Scout Headquarters first." : "No known land route to the Scout camp.");

  return (
    <Card
      className="flex max-h-full w-72 max-w-full flex-col overflow-hidden"
      data-testid="frontier-panel"
      data-region-key={regionKey}
    >
      <CardHeader className="flex items-start justify-between gap-1.5 px-3 py-2">
        <div className="grid min-w-0 gap-1">
          <span className="font-mono text-xs text-parchment-300" data-testid="frontier-region-key">
            {regionKey}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            <Badge variant="phase" data-testid="frontier-fog-badge">
              Unexplored
            </Badge>
            {hq && <Badge variant="info">Scout HQ · {hq.regionKey}</Badge>}
          </div>
        </div>
        <Button size="sm" variant="ghost" aria-label="Close frontier panel" onClick={onClose}>
          ✕
        </Button>
      </CardHeader>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
        <p className="text-xs leading-relaxed text-parchment-500" data-testid="frontier-fog-copy">
          This region is under fog. No ruler, buildings, capital or armies are visible until a scout
          completes its survey and the server confirms the discovery.
        </p>

        {loading && (
          <div className="pt-2">
            <LoadingState label="Checking your scout…" />
          </div>
        )}
        {!loading && error && <p className="pt-2 text-xs text-blood-400">{error.message}</p>}

        {!loading && !error && scout && (
          <div className="grid gap-2 pt-2">
            {!hq && (
              <p className="rounded-md border border-ink-700 bg-ink-850 px-2.5 py-2 text-xs leading-relaxed text-parchment-400" data-testid="frontier-no-hq">
                Build a <span className="text-parchment-100">Scout Headquarters</span> in a region you
                own to unlock scouting. Cost: 150 gold · 100 wood · 50 stone (one per ruler, level 1).
              </p>
            )}

            {mission && (
              <div className="grid gap-1.5 rounded-md border border-ink-700 bg-ink-850 px-2.5 py-2 text-xs" data-testid="frontier-mission" data-status={mission.status}>
                <p className="text-parchment-200">
                  Scout{" "}
                  {returning
                    ? returningTo === "previous"
                      ? "returning to its previous region"
                      : "returning to the Scout camp"
                    : mission.status === "MOVING"
                      ? "riding to"
                      : "surveying"}{" "}
                  <span className="font-mono text-parchment-100">{mission.targetRegionKey}</span>
                </p>
                <p className="text-parchment-500">
                  {mission.route.length - 1} region{mission.route.length - 1 === 1 ? "" : "s"} ·{" "}
                  {returning || mission.status === "MOVING" ? "arrives" : "survey ends"}{" "}
                  {new Date(
                    returning || mission.status === "MOVING" ? mission.arrivesAt : mission.discoveryEndsAt,
                  ).toLocaleTimeString()}
                </p>
                <div className="flex flex-wrap gap-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!canPrevious}
                    data-testid="frontier-return-previous"
                    title={!canPrevious ? previousReason : undefined}
                    onClick={() => cancel.mutate(mission.id, "previous")}
                  >
                    Return to Previous Region
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!canCamp}
                    data-testid="frontier-return-camp"
                    title={!canCamp ? campReason : undefined}
                    onClick={() => cancel.mutate(mission.id, "hq")}
                  >
                    Return to Scout Camp
                  </Button>
                </div>
                {!returning && !canPrevious && (
                  <p className="text-[10px] text-parchment-500" data-testid="frontier-previous-disabled-reason">
                    {previousReason}
                  </p>
                )}
                {!returning && !canCamp && (
                  <p className="text-[10px] text-parchment-500" data-testid="frontier-camp-disabled-reason">
                    {campReason}
                  </p>
                )}
                {returning && (
                  <p className="text-[10px] text-parchment-500">
                    The scout is riding along known land; arrival is server-owned. A different destination
                    is refused until this return finishes.
                  </p>
                )}
              </div>
            )}

            {!mission && hq && candidate && (
              <div className="grid gap-1.5" data-testid="frontier-candidate">
                <p className="text-xs text-parchment-400">
                  Known frontier · {candidate.steps} region{candidate.steps === 1 ? "" : "s"} ·{" "}
                  {candidate.steps * 10}s ride + 5s survey
                </p>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={launch.isPending}
                  data-testid="frontier-launch"
                  onClick={() => launch.mutate(regionKey)}
                >
                  {launch.isPending ? "Sending scout…" : "Send scout here"}
                </Button>
              </div>
            )}

            {!mission && hq && !candidate && (
              <p className="text-xs leading-relaxed text-amber-warn" data-testid="frontier-not-candidate">
                This region is not on your known frontier. Scouts must ride through discovered land and
                stop at the first unexplored region; reveal an adjacent fogged region first.
              </p>
            )}

            {!mission && hq && scout.candidates.length > 0 && (
              <div className="grid gap-1" data-testid="frontier-candidates">
                <p className="text-[10px] uppercase tracking-wide text-parchment-500">Known frontier</p>
                <div className="flex flex-wrap gap-1">
                  {scout.candidates.slice(0, 12).map((c) => (
                    <button
                      key={c.targetRegionKey}
                      type="button"
                      className="rounded border border-ink-600 bg-ink-950/60 px-1.5 py-0.5 font-mono text-[10px] text-parchment-400 hover:border-gold-500 hover:text-gold-200"
                      data-testid="frontier-candidate-key"
                      onClick={() => launch.mutate(c.targetRegionKey)}
                    >
                      {c.targetRegionKey}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {actionError && (
              <p className="text-xs text-blood-400" data-testid="frontier-error">
                {actionError.message}
              </p>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
