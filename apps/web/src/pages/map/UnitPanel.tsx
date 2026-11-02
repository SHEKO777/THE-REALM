import type {
  RegionAttackView,
  RegionMapView,
  RegionScoutRecallDestination,
  RegionScoutView,
} from "@the-realm/shared";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { LoadingState } from "@/components/ui/States";
import type { ApiError, ArmyDetailView } from "./regionWorldApi";
import { armyTierForTroops } from "./unitArt";

/**
 * Phase 28 — selection panel for the ruler's own field units.
 *
 * Every fact comes from a server view:
 *  - scout: GET /api/world/scout (persisted position + mission timestamps);
 *  - stationary army: GET /api/world/regionmap (id/owner/region/strength) and
 *    GET /api/army (composition/commander/upkeep status);
 *  - marching army: GET /api/attacks (id/destination/units/status/timing).
 *
 * Mutations are real server commands wired by the page: recall an idle scout,
 * cancel an active scout mission (both become timed RETURNING trips), return a
 * stationary host to the server-derived capital (`POST /api/attacks/return`),
 * or cancel a marching host. Buttons are disabled while a request is pending,
 * and an invalid action is explained in place instead of being faked.
 */

export type SelectedUnit =
  | { kind: "scout" }
  | { kind: "army"; id: string; mode: "stationary" | "marching" };

export type UnitAction = {
  isPending: boolean;
  error: ApiError | null;
  success?: boolean;
  mutate: () => void;
};

/** Recall fix: scout returns carry an explicit destination, never a default. */
export type ScoutUnitAction = {
  isPending: boolean;
  error: ApiError | null;
  success?: boolean;
  mutate: (destination: RegionScoutRecallDestination) => void;
};

export type UnitActions = {
  recallScout: ScoutUnitAction;
  cancelScout: ScoutUnitAction;
  returnArmy: UnitAction;
  cancelMarch: UnitAction;
};

function ActionError({ action, testId }: { action: { error: ApiError | null }; testId: string }) {
  if (!action.error) return null;
  return (
    <p className="text-xs text-blood-400" data-testid={testId}>
      {action.error.message}
    </p>
  );
}

function ActionSuccess({
  action,
  message,
  testId,
}: {
  action: { success?: boolean };
  message: string;
  testId: string;
}) {
  if (!action.success) return null;
  return (
    <p className="text-xs text-moss-400" data-testid={testId}>
      {message}
    </p>
  );
}

function Stale({ message }: { message: string }) {
  return (
    <p className="rounded-md border border-ink-700 bg-ink-850 px-2.5 py-2 text-xs leading-relaxed text-parchment-400" data-testid="unit-stale">
      {message}
    </p>
  );
}

function troopTotalOf(units: Record<string, number>): number {
  return Object.values(units).reduce((sum, n) => sum + (Number.isFinite(n) && n > 0 ? n : 0), 0);
}

function UnitId({ id }: { id: string }) {
  return (
    <p className="break-all font-mono text-[10px] text-parchment-500" data-testid="unit-id">
      id {id}
    </p>
  );
}

function ScoutBody({
  scout,
  loading,
  actions,
}: {
  scout: RegionScoutView | null;
  loading: boolean;
  actions: UnitActions;
}) {
  if (loading && !scout) return <LoadingState label="Loading scout…" />;
  if (!scout) return <Stale message="No scout state is available. Refresh the map or check the Scout HQ." />;
  const fieldScout = scout.scout;
  if (!fieldScout) {
    return <Stale message="No scout is stationed in this realm. Build a Scout Headquarters to unlock scouting." />;
  }
  const mission = scout.mission;
  const hq = scout.hq;
  const recall = scout.recall;
  const atHq = !!hq && hq.regionKey === fieldScout.regionKey;
  const returning = mission?.status === "RETURNING";
  const returningTo = recall?.returningTo ?? null;
  const previousRegionKey = recall?.previousRegionKey ?? null;
  const pending = actions.recallScout.isPending || actions.cancelScout.isPending;
  // While a return is running both destinations are locked server-side; the
  // buttons mirror that instead of offering a second, different trip.
  const canPrevious = !returning && !!recall?.canReturnToPrevious && !pending;
  const canCamp = !returning && !!recall?.canReturnToHq && !pending;
  const previousReason = returning
    ? returningTo === "previous"
      ? "The scout is already returning to its previous region."
      : "The scout is already returning to the Scout camp."
    : (recall?.previousReason ??
      (previousRegionKey
        ? "No known land route back to the previous region."
        : "No previous region is recorded for this scout."));
  const campReason = returning
    ? returningTo === "hq"
      ? "The scout is already returning to the Scout camp."
      : "The scout is already returning to its previous region."
    : (recall?.hqReason ??
      (!hq
        ? "Build a Scout Headquarters before recalling a scout."
        : atHq
          ? "This scout is already at the Scout camp."
          : "No known land route to the Scout camp."));
  const returningText =
    returningTo === "previous"
      ? "Returning to previous region"
      : returningTo === "hq"
        ? "Returning to Scout camp"
        : returning
          ? "Returning"
          : null;

  return (
    <div className="grid gap-2" data-testid="unit-scout-details">
      <div className="flex flex-wrap items-center gap-1">
        <Badge variant={mission ? "phase" : "success"} data-testid="unit-scout-status">
          {mission ? mission.status : fieldScout.status}
        </Badge>
        {hq && <Badge variant="info">Camp · {hq.regionKey}</Badge>}
        {previousRegionKey && (
          <Badge variant="info" data-testid="unit-scout-previous-region">
            Previous · {previousRegionKey}
          </Badge>
        )}
      </div>

      {mission ? (
        <div className="grid gap-1 rounded-md border border-ink-700 bg-ink-850 px-2.5 py-2 text-xs" data-testid="unit-scout-mission">
          <p className="text-parchment-200">
            {returningText ? `${returningText} ` : mission.status === "MOVING" ? "Riding to " : "Surveying "}
            <span className="font-mono text-parchment-100">{mission.targetRegionKey}</span>
          </p>
          <p className="text-parchment-500">
            Departure <span className="font-mono">{mission.route[0] ?? mission.originRegionKey}</span> ·{" "}
            {returning || mission.status === "MOVING" ? "arrives" : "survey ends"}{" "}
            {new Date(
              returning || mission.status === "MOVING" ? mission.arrivesAt : mission.discoveryEndsAt,
            ).toLocaleString()}
          </p>
          <p className="text-parchment-500">
            Route: <span className="font-mono">{mission.route.join(" → ")}</span>
          </p>
          <div className="flex flex-wrap gap-1">
            <Button
              size="sm"
              variant="secondary"
              disabled={!canPrevious}
              data-testid="unit-return-scout-previous"
              title={!canPrevious ? previousReason : undefined}
              onClick={() => actions.cancelScout.mutate("previous")}
            >
              Return to Previous Region
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!canCamp}
              data-testid="unit-return-scout-camp"
              title={!canCamp ? campReason : undefined}
              onClick={() => actions.cancelScout.mutate("hq")}
            >
              Return to Scout Camp
            </Button>
          </div>
          {returning ? (
            <p className="text-[10px] text-parchment-500" data-testid="unit-return-locked-reason">
              The scout is already returning to{" "}
              {returningTo === "previous" ? "its previous region" : "the Scout camp"}. A different
              destination is refused until this return finishes.
            </p>
          ) : (
            <>
              {!canPrevious && <p className="text-[10px] text-parchment-500" data-testid="unit-previous-disabled-reason">{previousReason}</p>}
              {!canCamp && <p className="text-[10px] text-parchment-500" data-testid="unit-camp-disabled-reason">{campReason}</p>}
            </>
          )}
          <p className="text-[10px] text-parchment-500">
            {returning
              ? "The scout is riding along known land. The server owns the route and arrival time."
              : "Return is a timed ride along known land to the chosen destination. No discovery is granted."}
          </p>
        </div>
      ) : (
        <div className="grid gap-1 rounded-md border border-ink-700 bg-ink-850 px-2.5 py-2 text-xs" data-testid="unit-scout-idle">
          <p className="text-parchment-200">
            Stationed at <span className="font-mono text-parchment-100">{fieldScout.regionKey}</span>
          </p>
          <p className="text-parchment-500">
            {atHq
              ? "Inside the Scout camp."
              : previousRegionKey
                ? `In the field. Last occupied region: ${previousRegionKey}.`
                : "In the field and available for return."}
          </p>
          <div className="flex flex-wrap gap-1">
            <Button
              size="sm"
              variant="secondary"
              disabled={!canPrevious}
              data-testid="unit-return-scout-previous"
              title={!canPrevious ? previousReason : undefined}
              onClick={() => actions.recallScout.mutate("previous")}
            >
              Return to Previous Region
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!canCamp}
              data-testid="unit-return-scout-camp"
              title={!canCamp ? campReason : undefined}
              onClick={() => actions.recallScout.mutate("hq")}
            >
              Return to Scout Camp
            </Button>
          </div>
          {returning ? (
            <p className="text-[10px] text-parchment-500" data-testid="unit-return-locked-reason">
              The scout is already returning to{" "}
              {returningTo === "previous" ? "its previous region" : "the Scout camp"}. A different
              destination is refused until this return finishes.
            </p>
          ) : (
            <>
              {!canPrevious && <p className="text-[10px] text-parchment-500" data-testid="unit-previous-disabled-reason">{previousReason}</p>}
              {!canCamp && <p className="text-[10px] text-parchment-500" data-testid="unit-camp-disabled-reason">{campReason}</p>}
            </>
          )}
          <p className="text-[10px] text-parchment-500">
            Previous means the region this scout actually occupied before its current one. The server
            validates the route; an unavailable previous region is explained, never replaced by the camp.
          </p>
        </div>
      )}
      <ActionError action={actions.recallScout} testId="unit-scout-error" />
      <ActionError action={actions.cancelScout} testId="unit-scout-cancel-error" />
      <ActionSuccess
        action={actions.recallScout}
        message="Return ordered — the scout is riding to the chosen destination."
        testId="unit-scout-success"
      />
      <ActionSuccess
        action={actions.cancelScout}
        message="Return ordered — the scout is riding to the chosen destination."
        testId="unit-scout-success"
      />
    </div>
  );
}

function StationaryArmyBody({
  row,
  detail,
  detailLoading,
  detailError,
  capitalRegionKey,
  actions,
}: {
  row: { id: string; regionKey: string; strength: number };
  detail: ArmyDetailView | null;
  detailLoading: boolean;
  detailError: ApiError | null;
  capitalRegionKey: string | null;
  actions: UnitActions;
}) {
  const tier = armyTierForTroops(row.strength);
  const atCapital = !!capitalRegionKey && capitalRegionKey === row.regionKey;
  const canReturn = !!capitalRegionKey && !atCapital;
  const commander = detail?.commander?.name ?? null;
  const units = [
    ...(detail?.units ?? []).map((u) => ({ ...u, mercenary: false })),
    ...(detail?.mercenaryUnits ?? []).map((u) => ({ type: u.type, count: u.count, mercenary: true })),
  ].filter((u) => u.count > 0);

  return (
    <div className="grid gap-2" data-testid="unit-army-details" data-mode="stationary">
      <div className="flex flex-wrap items-center gap-1">
        <Badge variant="success">Stationed</Badge>
        <Badge variant="role">{tier.label} · tier {tier.id}</Badge>
      </div>
      <p className="text-sm text-parchment-100" data-testid="unit-army-name">
        {commander ? `${commander}'s host` : "Your host"}
      </p>
      <UnitId id={row.id} />
      <div className="grid gap-1 text-xs text-parchment-300">
        <p>
          Position: <span className="font-mono text-parchment-100" data-testid="unit-position">{row.regionKey}</span>
        </p>
        <p>
          Destination: <span className="text-parchment-500">none (standing)</span>
        </p>
        <p>
          Status: <span className="text-parchment-100" data-testid="unit-status">{detail?.status ?? "STATIONED"}</span>
          {detailLoading ? " · loading details…" : ""}
        </p>
        <p>
          Troops: <span className="text-parchment-100" data-testid="unit-troops">{row.strength}</span> ·{" "}
          {tier.label.toLowerCase()}
          {detail?.attack != null && detail?.defense != null ? ` · ${detail.attack} atk / ${detail.defense} def` : ""}
        </p>
        {capitalRegionKey && (
          <p>
            Capital: <span className="font-mono text-parchment-100">{capitalRegionKey}</span>
          </p>
        )}
      </div>
      {units.length > 0 && (
        <ul className="grid gap-0.5 text-xs text-parchment-400" data-testid="unit-composition">
          {units.map((u) => (
            <li key={`${u.type}-${u.mercenary ? "m" : "r"}`}>
              {u.type}: <span className="text-parchment-100">{u.count}</span>
              {u.mercenary ? " (mercenary)" : ""}
            </li>
          ))}
        </ul>
      )}
      {detailError && <p className="text-xs text-blood-400">{detailError.message}</p>}
      <Button
        size="sm"
        variant="secondary"
        disabled={actions.returnArmy.isPending || !canReturn}
        data-testid="unit-return-army"
        onClick={() => actions.returnArmy.mutate()}
      >
        {actions.returnArmy.isPending ? "Ordering return…" : "Return to Kingdom"}
      </Button>
      {!canReturn && (
        <p className="text-[10px] text-parchment-500" data-testid="unit-disabled-reason">
          {!capitalRegionKey
            ? "No capital region is visible on this map, so there is nowhere to return to."
            : "This host is already standing at your capital."}
        </p>
      )}
      <p className="text-[10px] text-parchment-500">
        Return uses a real MOVE march: the server derives your capital and the route, and the whole
        garrison rides home over time.
      </p>
      <ActionError action={actions.returnArmy} testId="unit-army-error" />
      <ActionSuccess action={actions.returnArmy} message="Return ordered (server confirmed)." testId="unit-army-success" />
    </div>
  );
}

function MarchingArmyBody({ row, actions }: { row: RegionAttackView; actions: UnitActions }) {
  const strength = troopTotalOf(row.units);
  const tier = armyTierForTroops(strength);
  const active = row.status === "MARCHING";
  return (
    <div className="grid gap-2" data-testid="unit-army-details" data-mode="marching">
      <div className="flex flex-wrap items-center gap-1">
        <Badge variant="phase">{row.kind === "MOVE" ? "Relocating" : "Marching"}</Badge>
        <Badge variant="role">{tier.label} · tier {tier.id}</Badge>
      </div>
      <p className="text-sm text-parchment-100" data-testid="unit-army-name">
        Your host
      </p>
      <UnitId id={row.id} />
      <div className="grid gap-1 text-xs text-parchment-300">
        <p>
          Position: <span className="font-mono text-parchment-100" data-testid="unit-position">{row.fromRegion}</span>
        </p>
        <p>
          Destination: <span className="font-mono text-parchment-100" data-testid="unit-destination">{row.toRegion}</span>
        </p>
        <p>
          Status: <span className="text-parchment-100" data-testid="unit-status">{row.status}</span>
        </p>
        <p>
          Troops: <span className="text-parchment-100" data-testid="unit-troops">{strength}</span> ·{" "}
          {tier.label.toLowerCase()}
        </p>
        <p>
          Departs: {new Date(row.departsAt).toLocaleString()} · arrives: {new Date(row.arrivesAt).toLocaleString()}
        </p>
        {row.path && row.path.length > 1 && (
          <p className="break-all">
            Route: <span className="font-mono">{row.path.join(" → ")}</span>
          </p>
        )}
      </div>
      <Button
        size="sm"
        variant="secondary"
        disabled={actions.cancelMarch.isPending || !active || !row.outgoing}
        data-testid="unit-recall-army"
        onClick={() => actions.cancelMarch.mutate()}
      >
        {actions.cancelMarch.isPending ? "Recalling…" : "Recall army"}
      </Button>
      {(!active || !row.outgoing) && (
        <p className="text-[10px] text-parchment-500" data-testid="unit-disabled-reason">
          {!row.outgoing ? "Only your own march can be recalled." : "This march has already resolved."}
        </p>
      )}
      <p className="text-[10px] text-parchment-500">
        Recall cancels the march and returns any escrowed troops. The host does not advance.
      </p>
      <ActionError action={actions.cancelMarch} testId="unit-march-error" />
      <ActionSuccess action={actions.cancelMarch} message="Recall ordered (server confirmed)." testId="unit-march-success" />
    </div>
  );
}

export function UnitPanel({
  unit,
  scout,
  scoutLoading,
  regionmap,
  marches,
  armyDetail,
  armyDetailLoading,
  armyDetailError,
  capitalRegionKey,
  actions,
  onClose,
}: {
  unit: SelectedUnit;
  scout: RegionScoutView | null;
  scoutLoading: boolean;
  regionmap: RegionMapView | null;
  marches: RegionAttackView[];
  armyDetail: ArmyDetailView | null;
  armyDetailLoading: boolean;
  armyDetailError: ApiError | null;
  capitalRegionKey: string | null;
  actions: UnitActions;
  onClose: () => void;
}) {
  const title = unit.kind === "scout" ? "Frontier scout" : "Your army";
  return (
    <Card
      className="flex max-h-full w-72 max-w-full flex-col overflow-hidden"
      data-testid="unit-panel"
      data-unit-kind={unit.kind}
      data-unit-id={unit.kind === "army" ? unit.id : "scout"}
    >
      <CardHeader className="flex items-start justify-between gap-1.5 px-3 py-2">
        <div className="grid min-w-0 gap-0.5">
          <span className="font-display text-xs tracking-wide text-gold-300">{title}</span>
          <span className="text-[10px] text-parchment-500">Own unit · server-authoritative</span>
        </div>
        <Button size="sm" variant="ghost" aria-label="Close unit panel" data-testid="unit-panel-close" onClick={onClose}>
          ✕
        </Button>
      </CardHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
        {unit.kind === "scout" ? (
          <ScoutBody scout={scout} loading={scoutLoading} actions={actions} />
        ) : unit.mode === "marching" ? (
          (() => {
            const row = marches.find((m) => m.id === unit.id) ?? null;
            if (row) return <MarchingArmyBody row={row} actions={actions} />;
            if (actions.cancelMarch.success) {
              return <Stale message="Recall ordered (server confirmed). This march is no longer active." />;
            }
            return <Stale message="This march has already resolved or is no longer active. Refresh the map for current armies." />;
          })()
        ) : (
          (() => {
            const row = regionmap?.armies.find((a) => a.id === unit.id) ?? null;
            if (!row) {
              if (actions.returnArmy.success) {
                return <Stale message="Return ordered (server confirmed). The host is no longer standing in that region." />;
              }
              return (
                <Stale message="This host is no longer standing in that region. It may have moved or the map data refreshed; select it again from its current position." />
              );
            }
            return (
              <StationaryArmyBody
                row={row}
                detail={armyDetail}
                detailLoading={armyDetailLoading}
                detailError={armyDetailError}
                capitalRegionKey={capitalRegionKey}
                actions={actions}
              />
            );
          })()
        )}
      </div>
    </Card>
  );
}
