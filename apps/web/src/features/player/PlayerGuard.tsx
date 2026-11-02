import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate } from "react-router-dom";
import { playerApi, type PlayerData } from "./api";

function usePlayerQuery() {
  return useQuery({
    queryKey: ["player-me"],
    queryFn: () => playerApi.me(),
    retry: false,
    staleTime: Infinity,
  });
}

export function PlayerGuard({ children }: { children: ReactNode }) {
  const q = usePlayerQuery();
  if (q.isLoading) return <p>Loading character…</p>;
  if (!q.data) return <Navigate to="/create-character" replace />;
  return <>{children}</>;
}

export function usePlayer(): { loading: boolean; data: PlayerData | null; refresh: () => void } {
  const queryClient = useQueryClient();
  const q = usePlayerQuery();
  return {
    loading: q.isLoading,
    data: q.data ?? null,
    refresh: () => {
      void queryClient.invalidateQueries({ queryKey: ["player-me"] });
    },
  };
}
