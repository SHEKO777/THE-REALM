import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  regionWorldApi,
  type ArmyDetailView,
  type RegionBuildingsView,
  type WorldMetaView,
} from "./regionWorldApi";
import type {
  RegionMapView,
  RegionScoutRecallDestination,
  RegionScoutView,
  RegionStrongholdView,
  SpawnView,
} from "@the-realm/shared";
import type { RegionMarchRow } from "./regionWorldApi";

/**
 * Map Phase 13C — react-query wiring for the region-world map. Every hook is
 * a thin pass-through to regionWorldApi; refresh rules (polling + event-driven
 * invalidation) live here so the page component stays declarative.
 */

const RETRY = false;

export function useWorldMeta(enabled = true) {
  return useQuery<WorldMetaView>({
    queryKey: ["world-meta"],
    queryFn: () => regionWorldApi.worldMeta(),
    enabled,
    retry: RETRY,
    staleTime: 60_000,
  });
}

export function useSpawns(enabled: boolean) {
  return useQuery<SpawnsPayload>({
    queryKey: ["region-spawns"],
    queryFn: () => regionWorldApi.spawns(),
    enabled,
    retry: RETRY,
    staleTime: 5 * 60_000,
  });
}

type SpawnsPayload = { world: { name: string; kind: string }; spawns: SpawnView[] };

export function useRegionMap(enabled: boolean) {
  return useQuery<RegionMapView>({
    queryKey: ["regionmap"],
    queryFn: () => regionWorldApi.regionMap(),
    enabled,
    retry: RETRY,
    // Ownership/armies move when marches resolve; the socket hook below
    // refreshes instantly on battle:resolved, polling covers everything else.
    refetchInterval: enabled ? 20_000 : false,
  });
}

export function useRegionAttacks(enabled: boolean) {
  return useQuery<RegionMarchRow[]>({
    queryKey: ["attacks"],
    queryFn: () => regionWorldApi.attacks(),
    enabled,
    retry: RETRY,
    refetchInterval: enabled ? 10_000 : false,
  });
}

/** Phase 25: the caller's own scout + real frontier options. Completed
 *  missions reveal a region, so the map poll below also refetches; this query
 *  keeps the scout itself and the mission clock fresh. */
export function useRegionScout(enabled: boolean) {
  return useQuery<RegionScoutView>({
    queryKey: ["region-scout"],
    queryFn: () => regionWorldApi.scout(),
    enabled,
    retry: RETRY,
    refetchInterval: enabled ? 3_000 : false,
  });
}

/** Phase 28: own host details for the stationary army selection panel. */
export function useArmyDetail(enabled: boolean) {
  return useQuery<ArmyDetailView>({
    queryKey: ["army"],
    queryFn: () => regionWorldApi.army(),
    enabled,
    retry: RETRY,
    staleTime: 3_000,
  });
}

/** Stronghold + buildings for the selected region (server-authoritative). */
export function useSelectedRegion(regionKey: string | null, enabled: boolean) {
  const stronghold = useQuery<RegionStrongholdView>({
    queryKey: ["region-stronghold", regionKey],
    queryFn: () => regionWorldApi.stronghold(regionKey!),
    enabled: enabled && !!regionKey,
    retry: RETRY,
    staleTime: 5_000,
  });
  const buildings = useQuery<RegionBuildingsView>({
    queryKey: ["region-buildings", regionKey],
    queryFn: () => regionWorldApi.buildings(regionKey!),
    enabled: enabled && !!regionKey,
    retry: RETRY,
    staleTime: 5_000,
  });
  return { stronghold, buildings };
}

/** Shared invalidation after any successful region-world action. */
export function useRegionWorldRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["regionmap"] });
    void qc.invalidateQueries({ queryKey: ["attacks"] });
    void qc.invalidateQueries({ queryKey: ["region-scout"] });
    void qc.invalidateQueries({ queryKey: ["region-stronghold"] });
    void qc.invalidateQueries({ queryKey: ["region-buildings"] });
    void qc.invalidateQueries({ queryKey: ["economy"] });
    void qc.invalidateQueries({ queryKey: ["army"] });
  };
}

export function useConstructBuilding(regionKey: string | null) {
  const refresh = useRegionWorldRefresh();
  return useMutation({
    mutationFn: (type: string) => {
      if (!regionKey) throw new Error("No region selected.");
      return regionWorldApi.construct(regionKey, type);
    },
    onSuccess: refresh,
  });
}

export function useUpgradeBuilding(regionKey: string | null) {
  const refresh = useRegionWorldRefresh();
  return useMutation({
    mutationFn: (type: string) => {
      if (!regionKey) throw new Error("No region selected.");
      return regionWorldApi.upgrade(regionKey, type);
    },
    onSuccess: refresh,
  });
}

export function useLaunchMarch() {
  const refresh = useRegionWorldRefresh();
  return useMutation({
    mutationFn: (body: { fromRegion: string; toRegion: string; kind: "ATTACK" | "MOVE"; units: Record<string, number> }) =>
      regionWorldApi.launch(body),
    onSuccess: refresh,
  });
}

export function useCancelMarch() {
  const refresh = useRegionWorldRefresh();
  return useMutation({
    mutationFn: (id: string) => regionWorldApi.cancel(id),
    onSuccess: refresh,
  });
}

/** Phase 28.1: authoritative "Return to Kingdom" (server derives capital). */
export function useReturnArmy() {
  const refresh = useRegionWorldRefresh();
  return useMutation({
    mutationFn: (armyId: string) => regionWorldApi.returnArmy(armyId),
    onSuccess: refresh,
  });
}

export function useLaunchScout() {
  const refresh = useRegionWorldRefresh();
  return useMutation({
    mutationFn: (targetRegionKey: string) => regionWorldApi.launchScout(targetRegionKey),
    onSuccess: refresh,
  });
}

export function useCancelScout() {
  const refresh = useRegionWorldRefresh();
  return useMutation({
    mutationFn: ({ missionId, destination }: { missionId: string; destination: RegionScoutRecallDestination }) =>
      regionWorldApi.cancelScout(missionId, destination),
    onSuccess: refresh,
  });
}

export function useRecallScoutIdle() {
  const refresh = useRegionWorldRefresh();
  return useMutation({
    mutationFn: (destination: RegionScoutRecallDestination) => regionWorldApi.recallScout(destination),
    onSuccess: refresh,
  });
}
