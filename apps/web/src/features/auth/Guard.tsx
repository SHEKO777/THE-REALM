import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "./context";

export function Guard({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <p>Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}
