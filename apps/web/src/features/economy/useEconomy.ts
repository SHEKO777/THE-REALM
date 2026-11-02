import { useQuery, useQueryClient } from "@tanstack/react-query";
import { economyApi, type EconomyView } from "./api";

// Single-shot fetch on mount (no polling; timestamp-based backend).
// Refresh explicitly after collect or relevant mutations via `refresh()`.
export function useEconomy(enabled = true): {
  view: EconomyView | null;
  error: string | null;
  loading: boolean;
  refresh: () => void;
} {
  const queryClient = useQueryClient();
  const viewQuery = useQuery({
    queryKey: ["economy"],
    queryFn: () => economyApi.view(),
    enabled,
    retry: false,
    staleTime: Infinity,
  });
  return {
    view: viewQuery.data ?? null,
    error: viewQuery.isError ? "Failed to load economy." : null,
    loading: enabled && viewQuery.isLoading,
    refresh: () => {
      void queryClient.invalidateQueries({ queryKey: ["economy"] });
    },
  };
}
