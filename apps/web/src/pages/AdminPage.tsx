import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { GameShell } from "@/components/layout/GameShell";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { useAuth } from "@/features/auth/context";

async function csrfHeaders(): Promise<Record<string, string>> {
  const res = await fetch("/api/auth/csrf", { credentials: "include" });
  const body = (await res.json()) as { data: { csrfToken: string } };
  return { "x-csrf-token": body.data.csrfToken };
}

async function adminGet<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  const body = (await res.json()) as { success: boolean; data: T; error?: { code: string; message: string } };
  if (!body.success) {
    const err = new Error(body.error?.message ?? "Failed.") as Error & { code: string };
    err.code = body.error?.code ?? "FORBIDDEN";
    throw err;
  }
  return body.data;
}

async function adminPost<T>(url: string, payload: unknown): Promise<T> {
  const h = await csrfHeaders();
  const res = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json", ...h },
    body: JSON.stringify(payload),
  });
  const body = (await res.json()) as { success: boolean; data: T; error?: { code: string; message: string } };
  if (!body.success) {
    const err = new Error(body.error?.message ?? "Failed.") as Error & { code: string };
    err.code = body.error?.code ?? "FORBIDDEN";
    throw err;
  }
  return body.data;
}

export function AdminPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [grantName, setGrantName] = useState("");
  const [grantAmount, setGrantAmount] = useState("");
  const [roleName, setRoleName] = useState("");
  const [eventName, setEventName] = useState("");

  const overviewQuery = useQuery({
    queryKey: ["admin-overview"],
    queryFn: () => adminGet<Record<string, number>>("/api/admin/overview"),
    retry: false,
  });
  const playersQuery = useQuery({
    queryKey: ["admin-players"],
    queryFn: () => adminGet<{ entries: { displayName: string; email: string; role: string; level: number }[] }>("/api/admin/players"),
    retry: false,
  });
  const auditQuery = useQuery({
    queryKey: ["admin-audit"],
    queryFn: () => adminGet<{ entries: { id: string; admin: string; action: string; createdAt: string }[] }>("/api/admin/audit"),
    retry: false,
  });

  if (user && user.role !== "ADMIN") {
    return (
      <GameShell>
        <div className="grid max-w-2xl gap-4">
          <h1 className="font-display text-xl text-parchment-100">Admin</h1>
          <ErrorState message="Admin access required. This area is server-protected." />
        </div>
      </GameShell>
    );
  }

  const run = (key: string, fn: () => Promise<unknown>, refresh: string[] = []) => {
    setBusy(key);
    setError(null);
    fn()
      .then(() => {
        for (const q of refresh) void queryClient.invalidateQueries({ queryKey: [q] });
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed."))
      .finally(() => setBusy(null));
  };

  return (
    <GameShell>
      <div className="grid max-w-2xl gap-4">
        <h1 className="font-display text-xl text-parchment-100">Admin</h1>
        {error && (
          <p role="alert" className="text-sm text-blood-400">
            {error}
          </p>
        )}
        {overviewQuery.isLoading && <LoadingState label="Loading overview…" />}
        {overviewQuery.isError && <ErrorState message="Admin API unreachable or forbidden." onRetry={() => void overviewQuery.refetch()} />}
        {overviewQuery.data && (
          <Panel title="Realm overview">
            <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              {Object.entries(overviewQuery.data).map(([k, v]) => (
                <div key={k} className="rounded-md border border-ink-700 bg-ink-900 px-3 py-2 text-center">
                  <dt className="text-[11px] uppercase tracking-widest text-parchment-500">{k}</dt>
                  <dd className="font-mono text-parchment-100">{v}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        )}
        {playersQuery.data && (
          <Panel title="Players">
            <ul className="grid max-h-64 gap-1 overflow-y-auto">
              {playersQuery.data.entries.map((p) => (
                <li key={p.displayName} className="flex justify-between rounded-md bg-ink-900 px-3 py-1.5 text-sm">
                  <span className="text-parchment-100">{p.displayName} <span className="text-xs text-parchment-500">Lv{p.level} {p.role}</span></span>
                  <span className="text-xs text-parchment-500">{p.email}</span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        <Panel title="Grant gold">
          <div className="flex gap-2">
            <Input value={grantName} onChange={(e) => setGrantName(e.target.value)} placeholder="DisplayName" />
            <Input inputMode="numeric" value={grantAmount} onChange={(e) => setGrantAmount(e.target.value)} placeholder="1000" />
            <Button disabled={busy !== null || !grantName} loading={busy === "grant"} onClick={() => run("grant", () => adminPost("/api/admin/grant", { displayName: grantName, resource: "gold", amount: Number(grantAmount) || 0 }).then(() => { setGrantName(""); setGrantAmount(""); }), ["admin-players"])}>
              Grant
            </Button>
          </div>
        </Panel>
        <Panel title="Set role">
          <div className="flex gap-2">
            <Input value={roleName} onChange={(e) => setRoleName(e.target.value)} placeholder="DisplayName" />
            <Button disabled={busy !== null || !roleName} loading={busy === "promote"} onClick={() => run("promote", () => adminPost("/api/admin/role", { displayName: roleName, role: "ADMIN" }), ["admin-players"])}>
              Make admin
            </Button>
            <Button variant="secondary" disabled={busy !== null || !roleName} onClick={() => run("demote", () => adminPost("/api/admin/role", { displayName: roleName, role: "USER" }), ["admin-players"])}>
              Revoke
            </Button>
          </div>
        </Panel>
        <Panel title="Spawn boss event">
          <div className="flex gap-2">
            <Input value={eventName} onChange={(e) => setEventName(e.target.value)} placeholder="Weekend Siege" />
            <Button disabled={busy !== null || !eventName} loading={busy === "event"} onClick={() => run("event", () => adminPost("/api/admin/events", { name: eventName, durationHours: 72 }).then(() => setEventName("")))}>
              Spawn (72h)
            </Button>
          </div>
        </Panel>
        {auditQuery.data && (
          <Panel title="Audit log">
            {auditQuery.data.entries.length === 0 ? (
              <EmptyState title="No admin actions yet" hint="Every action lands here." />
            ) : (
              <ul className="grid max-h-64 gap-1 overflow-y-auto">
                {auditQuery.data.entries.map((a) => (
                  <li key={a.id} className="rounded-md bg-ink-900 px-3 py-1.5 text-xs">
                    <span className="text-gold-300">{a.action}</span>{" "}
                    <span className="text-parchment-500">by {a.admin} · {new Date(a.createdAt).toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}
      </div>
    </GameShell>
  );
}
