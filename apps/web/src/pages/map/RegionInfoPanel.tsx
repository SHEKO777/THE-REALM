import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { RegionMapView, RegionStrongholdView } from "@the-realm/shared";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import type { RegionBuildingsView } from "./regionWorldApi";
import type { ApiError } from "./regionWorldApi";
import { errorBannerFor, isRegionKey, ownerName, parseUnitCount } from "./regionWorld";

/**
 * Map Phase 13C → compact redesign (this task) — the region selection panel.
 * Purely presentational: every fact on it comes from a server view
 * (stronghold / conquest-info / buildings / regionmap); nothing is computed as
 * a rule, and mutations are wired by the page. Only region keys are ever
 * rendered — synthetic coordinates cannot appear.
 *
 * Compactness rules (presentation only, no server behaviour changed):
 *  - narrow fixed width (w-72 = 280px) with internal scrolling — it can never
 *    stretch across the map;
 *  - content is split into three collapsed-or-open SECTIONS (region info,
 *    buildings, march); section bodies render only while open, so the panel
 *    never becomes a tall list of every action;
 *  - each section header carries a compact server-side summary (slots used,
 *    garrison size), so key facts stay visible while collapsed;
 *  - a header control collapses the whole panel to a small region-key pill
 *    (panel-collapse / panel-expand), getting it out of the way entirely.
 *  The default state is passed in via `openSections` / `initialCollapsed`
 *  (tests use it); the page uses the defaults: info open, buildings/march
 *  collapsed.
 */

export type PanelMutations = {
  construct: { isPending: boolean; error: ApiError | null; mutate: (type: string) => void };
  upgrade: { isPending: boolean; error: ApiError | null; mutate: (type: string) => void };
  launch: {
    isPending: boolean;
    error: ApiError | null;
    mutate: (input: { fromRegion: string; toRegion: string; kind: "ATTACK" | "MOVE"; units: Record<string, number> }) => void;
  };
};

/** Phase 28: discoverable selection path for this ruler's own units. */
export type RegionInspectUnits = {
  scout: boolean;
  armies: { id: string; mode: "stationary" | "marching"; strength: number }[];
  onSelectScout: () => void;
  onSelectArmy: (id: string, mode: "stationary" | "marching") => void;
};

const fmtDuration = (ms: number): string => {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
};

const fmtCost = (cost: Record<string, number | undefined> | null): string => {
  if (!cost) return "—";
  const parts = Object.entries(cost)
    .filter(([, v]) => typeof v === "number" && v > 0)
    .map(([k, v]) => `${k} ${v}`);
  return parts.length ? parts.join(" · ") : "free";
};

type SectionKey = "info" | "buildings" | "march";

type SectionState = Record<SectionKey, boolean>;

const DEFAULT_OPEN: SectionState = { info: true, buildings: false, march: false };

/** One accordion row: a header button (title + server summary) that reveals
 *  its body only while open. Bodies are NOT rendered when collapsed — the
 *  markup itself stays short, independent of CSS. */
function PanelSection({
  sectionKey,
  title,
  summary,
  open,
  onToggle,
  children,
}: {
  sectionKey: SectionKey;
  title: string;
  summary?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className="border-t border-ink-700 first:border-t-0" data-testid={`panel-${sectionKey}`}>
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-ink-800/50"
        data-testid={`section-${sectionKey}-toggle`}
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="flex min-w-0 items-center gap-1.5 font-display text-xs tracking-wide text-gold-300">
          {open ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
          {title}
        </span>
        {summary && <span className="shrink-0 text-[10px] text-parchment-500">{summary}</span>}
      </button>
      {open && <div className="grid gap-2 px-3 pb-3">{children}</div>}
    </section>
  );
}

export function RegionInfoPanel({
  regionKey,
  regionmap,
  stronghold,
  strongholdError,
  strongholdLoading,
  buildings,
  buildingsError,
  buildingsLoading,
  mutations,
  inspectUnits = null,
  onClose,
  openSections,
  initialCollapsed = false,
}: {
  regionKey: string;
  regionmap: RegionMapView | null;
  stronghold: RegionStrongholdView | null;
  strongholdError: ApiError | null;
  strongholdLoading: boolean;
  buildings: RegionBuildingsView | null;
  buildingsError: ApiError | null;
  buildingsLoading: boolean;
  mutations: PanelMutations;
  /** Phase 28: this ruler's own units standing/route through this region. */
  inspectUnits?: RegionInspectUnits | null;
  onClose: () => void;
  /** Which sections start open (default: info open, buildings/march collapsed). */
  openSections?: Partial<SectionState>;
  /** Start as the minimized region-key pill. */
  initialCollapsed?: boolean;
}) {
  const [unitDraft, setUnitDraft] = useState<Record<string, string>>({});
  const [kind, setKind] = useState<"ATTACK" | "MOVE">("ATTACK");
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [open, setOpen] = useState<SectionState>({
    info: openSections?.info ?? DEFAULT_OPEN.info,
    buildings: openSections?.buildings ?? DEFAULT_OPEN.buildings,
    march: openSections?.march ?? DEFAULT_OPEN.march,
  });
  const toggleSection = (key: SectionKey) => setOpen((o) => ({ ...o, [key]: !o[key] }));

  if (!isRegionKey(regionKey)) {
    // Defensive: the panel never opens on anything but a real region id.
    return null;
  }

  const garrison = stronghold?.yourGarrison ?? null;
  const garrisonRegion = garrison?.regionKey ?? null;
  const regionRow = regionmap?.regions.find((r) => r.regionKey === regionKey) ?? null;
  // Phase 28: ownership comes straight from the server rows (regionmap +
  // stronghold). An own region is never offered as an ATTACK target; a MOVE
  // between two own regions remains valid and is still launchable.
  const isOwnRegion =
    !!regionmap?.myPlayerId &&
    (regionRow?.ownerId === regionmap.myPlayerId || stronghold?.heldBy?.id === regionmap.myPlayerId);
  const effectiveKind: "ATTACK" | "MOVE" = isOwnRegion ? "MOVE" : kind;
  const sameRegionGarrison = !!garrisonRegion && garrisonRegion === regionKey;
  const banner = errorBannerFor(strongholdError ?? buildingsError ?? mutations.launch.error ?? mutations.construct.error ?? mutations.upgrade.error);
  const serverMessage = (strongholdError ?? buildingsError)?.message ?? null;

  const launchDisabled =
    mutations.launch.isPending ||
    !garrisonRegion ||
    !garrison ||
    sameRegionGarrison ||
    garrison.units.every((u) => parseUnitCount(unitDraft[u.type] ?? "", u.count) === 0);

  const onLaunch = () => {
    // garrisonRegion is only non-null when garrison exists (derived from it),
    // but re-check garrison explicitly so the narrowing is total.
    if (!garrison || !garrisonRegion) return;
    const units: Record<string, number> = {};
    for (const u of garrison.units) {
      const n = parseUnitCount(unitDraft[u.type] ?? "", u.count);
      if (n > 0) units[u.type] = n;
    }
    mutations.launch.mutate({ fromRegion: garrisonRegion, toRegion: regionKey, kind: effectiveKind, units });
  };

  // --- Minimized state: a small pill showing just the region key -----------
  if (collapsed) {
    return (
      <div className="flex max-w-full" data-testid="region-info-panel" data-collapsed="true">
        <button
          type="button"
          className="flex items-center gap-1.5 rounded-md border border-ink-600 bg-ink-950/90 px-2.5 py-1.5 font-mono text-xs text-parchment-300 shadow-lg hover:border-ink-500 hover:text-parchment-100"
          data-testid="panel-expand"
          aria-label={`Expand region panel for ${regionKey}`}
          onClick={() => setCollapsed(false)}
        >
          <ChevronLeft size={12} aria-hidden />
          <span data-testid="panel-region-key">{regionKey}</span>
        </button>
      </div>
    );
  }

  const garrisonTotal = garrison?.units.reduce((sum, u) => sum + u.count, 0) ?? 0;

  return (
    <Card
      className="flex max-h-full w-72 max-w-full flex-col overflow-hidden"
      data-testid="region-info-panel"
      data-collapsed="false"
    >
      <CardHeader className="flex items-start justify-between gap-1.5 px-3 py-2">
        <div className="grid min-w-0 gap-1">
          <span className="truncate font-mono text-xs text-parchment-300" data-testid="panel-region-key">
            {regionKey}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            {stronghold?.isCapital && (
              <Badge variant="level" data-testid="panel-capital-badge">
                Capital
              </Badge>
            )}
            {stronghold?.heldBy && (
              <Badge variant={stronghold.heldBy.id === regionmap?.myPlayerId ? "success" : "role"}>
                {stronghold.heldBy.id === regionmap?.myPlayerId ? "Yours" : stronghold.heldBy.displayName}
              </Badge>
            )}
            {!stronghold?.heldBy && stronghold && <Badge variant="phase">Unclaimed</Badge>}
            {stronghold?.terrain && <Badge variant="info">{stronghold.terrain}</Badge>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            size="sm"
            variant="ghost"
            aria-label="Collapse region panel"
            data-testid="panel-collapse"
            onClick={() => setCollapsed(true)}
          >
            <ChevronRight size={14} aria-hidden />
          </Button>
          <Button size="sm" variant="ghost" aria-label="Close region panel" onClick={onClose}>
            ✕
          </Button>
        </div>
      </CardHeader>

      {/* The section area owns the scrolling — the header and the collapse
          control stay reachable while long content scrolls inside the panel. */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {banner && (
          <p
            className="mx-3 mt-3 rounded-md border border-amber-warn bg-ink-800 px-3 py-2 text-xs text-amber-warn"
            data-testid="panel-banner"
          >
            {banner.message}
          </p>
        )}
        {!banner && serverMessage && (
          <p
            className="mx-3 mt-3 rounded-md border border-blood-500 bg-ink-800 px-3 py-2 text-xs text-blood-400"
            data-testid="panel-server-error"
          >
            {serverMessage}
          </p>
        )}

        {strongholdLoading && (
          <div className="p-3">
            <LoadingState label="Loading region…" />
          </div>
        )}
        {!strongholdLoading && strongholdError && (
          <div className="p-3">
            <ErrorState message={strongholdError.message} />
          </div>
        )}
        {!strongholdLoading && !strongholdError && !stronghold && (
          <div className="p-3">
            <EmptyState title="No region data" />
          </div>
        )}

        {stronghold && (
          <>
            {/* --- Region info (server intel / conquest guidance, read-only) --- */}
            <PanelSection
              sectionKey="info"
              title="Region info"
              summary={stronghold.fortification ? `fort ${stronghold.fortification}` : undefined}
              open={open.info}
              onToggle={() => toggleSection("info")}
            >
              <div className="grid gap-1.5 text-sm">
                {stronghold.heldBy && (
                  <p className="text-parchment-300">
                    Ruler: <span className="text-parchment-100">{stronghold.heldBy.displayName}</span> · level {stronghold.heldBy.level} ·{" "}
                    {stronghold.heldBy.archetype}
                  </p>
                )}
                <p className="text-parchment-300">
                  Fortification: <span className="text-parchment-100">{stronghold.fortification}</span>
                </p>
                {stronghold.landmark && (
                  <p className="text-parchment-300" data-testid="panel-landmark">
                    {stronghold.landmark.name} ({stronghold.landmark.kind}) · transfers {stronghold.landmark.footprint.length} region
                    {stronghold.landmark.footprint.length === 1 ? "" : "s"}
                  </p>
                )}
                <p className="text-parchment-300">
                  Intel: <span className="text-parchment-100">{stronghold.intel.band.toLowerCase()}</span>
                  {stronghold.intel.youStronger ? " · you are stronger" : " · they hold the advantage"}
                </p>
                {stronghold.strategicValue.length > 0 && (
                  <p className="text-parchment-300">
                    Would produce:{" "}
                    <span className="text-parchment-100">{stronghold.strategicValue.map((s) => `${s.resource} +${s.perHour}/h`).join(" · ")}</span>
                  </p>
                )}
                {stronghold.conquest.march && (
                  <p className="text-parchment-300" data-testid="panel-march-estimate">
                    March estimate: {stronghold.conquest.march.steps} region{stronghold.conquest.march.steps === 1 ? "" : "s"} ·{" "}
                    {fmtDuration(stronghold.conquest.march.estimatedMs)} · cost {stronghold.conquest.march.cost}
                  </p>
                )}
                {stronghold.conquest.reasons.length > 0 && (
                  <ul className="grid gap-1 text-xs text-amber-warn" data-testid="panel-conquest-reasons">
                    {stronghold.conquest.reasons.map((r) => (
                      <li key={r.code}>{r.message}</li>
                    ))}
                  </ul>
                )}
              </div>
            </PanelSection>

            {/* Phase 28: own units in this region. This is the discoverable
                selection path for a scout parked inside its HQ (where the map
                draws the building) and for a host stacked on other markers. */}
            {inspectUnits && (inspectUnits.scout || inspectUnits.armies.length > 0) && (
              <div className="border-t border-ink-700 px-3 py-2" data-testid="panel-units">
                <p className="mb-1.5 text-[10px] uppercase tracking-wide text-parchment-500">Your units here</p>
                <div className="flex flex-wrap gap-1.5">
                  {inspectUnits.scout && (
                    <Button
                      size="sm"
                      variant="secondary"
                      data-testid="panel-inspect-scout"
                      onClick={inspectUnits.onSelectScout}
                    >
                      Inspect scout
                    </Button>
                  )}
                  {inspectUnits.armies.map((a) => (
                    <Button
                      key={`${a.mode}-${a.id}`}
                      size="sm"
                      variant="secondary"
                      data-testid="panel-inspect-army"
                      data-army-id={a.id}
                      data-mode={a.mode}
                      onClick={() => inspectUnits.onSelectArmy(a.id, a.mode)}
                    >
                      {a.mode === "marching" ? "Inspect march" : "Inspect army"}
                      {a.strength > 0 ? ` · ${a.strength}` : ""}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {/* --- Buildings (server slots + costs; 6 capital / 3 normal by the
                   server's own `slots` value). Header keeps the slot count
                   visible while the list stays collapsed. --- */}
            <PanelSection
              sectionKey="buildings"
              title="Buildings"
              summary={
                buildings ? (
                  <Badge variant="role">
                    {buildings.slotsUsed}/{buildings.slots} slots
                  </Badge>
                ) : undefined
              }
              open={open.buildings}
              onToggle={() => toggleSection("buildings")}
            >
              {buildingsLoading && <LoadingState label="Loading buildings…" />}
              {!buildingsLoading && buildingsError && <p className="text-xs text-blood-400">{buildingsError.message}</p>}
              {buildings && (
                <ul className="grid gap-1.5">
                  {buildings.available.map((b) => {
                    const has = b.level > 0;
                    const canBuild = buildings.isOwner && !has && buildings.slotsUsed < buildings.slots;
                    const canUpgrade = buildings.isOwner && has && b.level < b.maxLevel;
                    return (
                      <li key={b.type} className="rounded-md border border-ink-700 bg-ink-850 px-2.5 py-1.5 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-parchment-100">
                            {b.name} {has ? <span className="text-gold-300">Lv {b.level}</span> : <span className="text-parchment-500">—</span>}
                          </span>
                          {(canBuild || canUpgrade) && (
                            <Button
                              size="sm"
                              variant={has ? "secondary" : "primary"}
                              disabled={mutations.construct.isPending || mutations.upgrade.isPending}
                              onClick={() => (has ? mutations.upgrade.mutate(b.type) : mutations.construct.mutate(b.type))}
                            >
                              {has ? `Upgrade (${fmtCost(b.nextCost)})` : `Build (${fmtCost(b.nextCost)})`}
                            </Button>
                          )}
                        </div>
                        {has && b.produces && (
                          <p className="mt-0.5 text-xs text-parchment-500">
                            {b.produces} +{b.ratePerHour}/h
                            {b.nextRatePerHour > 0 && ` → +${b.nextRatePerHour}/h`}
                          </p>
                        )}
                        {!has && <p className="mt-0.5 text-xs text-parchment-500">{b.description}</p>}
                      </li>
                    );
                  })}
                </ul>
              )}
              {(mutations.construct.error || mutations.upgrade.error) && (
                <p className="text-xs text-blood-400" data-testid="panel-building-error">
                  {(mutations.construct.error ?? mutations.upgrade.error)!.message}
                </p>
              )}
            </PanelSection>

            {/* --- March launcher (garrison reported BY THE SERVER via the
                   stronghold view; launch outcome confirmed by POST /api/attacks).
                   Header keeps a garrison summary visible while collapsed. --- */}
            <PanelSection
              sectionKey="march"
              title="March"
              summary={
                garrison && garrisonRegion ? (
                  <span className="font-mono">
                    {garrisonRegion} · {garrisonTotal}
                  </span>
                ) : (
                  "No garrison"
                )
              }
              open={open.march}
              onToggle={() => toggleSection("march")}
            >
              {!garrison && <p className="text-xs text-parchment-500">No garrison standing on a region you hold.</p>}
              {garrison && garrisonRegion && (
                <>
                  <p className="text-xs text-parchment-500">
                    Garrison at <span className="font-mono">{garrisonRegion}</span>
                  </p>
                  <ul className="grid gap-1">
                    {garrison.units.map((u) => (
                      <li key={u.type} className="flex items-center justify-between gap-2 text-sm">
                        <span className="text-parchment-300">
                          {u.type} <span className="text-parchment-500">(max {u.count})</span>
                        </span>
                        <input
                          aria-label={`${u.type} count`}
                          inputMode="numeric"
                          className="w-20 rounded-md border border-ink-600 bg-ink-900 px-2 py-1 text-right text-sm text-parchment-100"
                          value={unitDraft[u.type] ?? ""}
                          onChange={(e) => setUnitDraft((d) => ({ ...d, [u.type]: e.target.value }))}
                        />
                      </li>
                    ))}
                  </ul>
                  <div className="flex items-center gap-2">
                    {!isOwnRegion && (
                      <Button size="sm" variant={kind === "ATTACK" ? "primary" : "secondary"} onClick={() => setKind("ATTACK")}>
                        Attack
                      </Button>
                    )}
                    <Button size="sm" variant={kind === "MOVE" || isOwnRegion ? "primary" : "secondary"} onClick={() => setKind("MOVE")}>
                      Move
                    </Button>
                  </div>
                  {isOwnRegion && (
                    <p className="rounded-md border border-ink-700 bg-ink-850 px-2.5 py-1.5 text-xs text-parchment-400" data-testid="panel-own-region">
                      You already own that region; attacks can only target neutral or rival land.
                      {garrisonRegion !== regionKey ? " Move troops between your own regions instead." : ""}
                    </p>
                  )}
                  {sameRegionGarrison && (
                    <p className="rounded-md border border-ink-700 bg-ink-850 px-2.5 py-1.5 text-xs text-parchment-400" data-testid="panel-same-region">
                      Your garrison already stands in this region, so there is nowhere to march.
                    </p>
                  )}
                  <Button size="sm" disabled={launchDisabled} onClick={onLaunch} data-testid="panel-launch">
                    {mutations.launch.isPending ? "Ordering…" : `March (${effectiveKind.toLowerCase()})`}
                  </Button>
                </>
              )}
              {mutations.launch.error && (
                <p className="text-xs text-blood-400" data-testid="panel-launch-error">
                  {mutations.launch.error.message}
                </p>
              )}
            </PanelSection>
          </>
        )}

        {/* Owner display name fallback when stronghold data is unavailable. */}
        {!stronghold && regionmap && (
          <p className="px-3 py-2 text-xs text-parchment-500">
            Owner: {ownerName(regionmap, regionmap.regions.find((r) => r.regionKey === regionKey)?.ownerId ?? null) ?? "unclaimed"}
          </p>
        )}
      </div>
    </Card>
  );
}
