import { apiGet, apiPost } from "@/lib/api";

export type EconomyView = {
  balances: Record<string, number>;
  ratesPerHour: Record<string, number>;
  caps: Record<string, number>;
  lastCollectedAt: string;
  collectableNow: Record<string, number>;
  /** Phase 16: summed level of the building behind each rate (0 = not produced). */
  productionLevels?: Record<string, number>;
  /** Development-only unlimited resources; persisted balances are unchanged. */
  devInfiniteResources?: boolean;
};

export const economyApi = {
  view: () => apiGet<EconomyView>("/api/economy"),
  collect: () =>
    apiPost<{ credited: Record<string, number>; lostToCap: Record<string, number> }>(
      "/api/economy/collect",
      {},
    ),
};
