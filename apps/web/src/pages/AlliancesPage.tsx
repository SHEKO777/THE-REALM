import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { GameShell } from "@/components/layout/GameShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Card";
import { FormField, Input } from "@/components/ui/Input";
import { ErrorState, LoadingState } from "@/components/ui/States";

export type AllianceView = {
  alliance: {
    id: string;
    name: string;
    tag: string;
    role: string;
    members: { displayName: string; role: string }[];
  } | null;
  invites: { id: string; name: string; tag: string }[];
};

async function csrfHeaders(): Promise<Record<string, string>> {
  const res = await fetch("/api/auth/csrf", { credentials: "include" });
  const body = (await res.json()) as { data: { csrfToken: string } };
  return { "x-csrf-token": body.data.csrfToken };
}

async function post(url: string, payload?: unknown): Promise<void> {
  const h = await csrfHeaders();
  const res = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json", ...h },
    body: JSON.stringify(payload ?? {}),
  });
  const body = (await res.json()) as { success: boolean; error?: { message: string } };
  if (!body.success) throw new Error(body.error?.message ?? "Failed.");
}

export function AlliancesPage() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [tag, setTag] = useState("");
  const [inviteName, setInviteName] = useState("");
  const allianceQuery = useQuery({
    queryKey: ["alliance"],
    queryFn: async (): Promise<AllianceView> => {
      const res = await fetch("/api/alliance", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: AllianceView };
      if (!body.success) throw new Error("Failed to load alliance.");
      return body.data;
    },
  });
  const view = allianceQuery.data;

  const run = (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    fn()
      .then(() => {
      void queryClient.invalidateQueries({ queryKey: ["alliance"] });
    })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed."))
      .finally(() => setBusy(null));
  };

  return (
    <GameShell>
      <div className="grid max-w-2xl gap-4">
        <h1 className="font-display text-xl text-parchment-100">Alliances</h1>
        {error && (
          <p role="alert" className="text-sm text-blood-400">
            {error}
          </p>
        )}
        {allianceQuery.isLoading && <LoadingState label="Loading alliance…" />}
        {allianceQuery.isError && <ErrorState message="Failed to load alliance." onRetry={() => void allianceQuery.refetch()} />}
        {view && !view.alliance && (
          <>
            {view.invites.length > 0 && (
              <Panel title="Invitations">
                <ul className="grid gap-2">
                  {view.invites.map((inv) => (
                    <li key={inv.id} className="flex items-center justify-between gap-2 rounded-md border border-ink-700 bg-ink-900 px-3 py-2">
                      <p className="text-sm text-parchment-100">
                        {inv.name} <span className="font-mono text-xs text-parchment-500">[{inv.tag}]</span>
                      </p>
                      <div className="flex gap-2">
                        <Button size="sm" disabled={busy !== null} loading={busy === `a:${inv.id}`} onClick={() => run(`a:${inv.id}`, () => post(`/api/alliance/invites/${inv.id}/accept`))}>
                          Accept
                        </Button>
                        <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => run(`d:${inv.id}`, () => post(`/api/alliance/invites/${inv.id}/decline`))}>
                          Decline
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            <Panel title="Found an alliance">
              <div className="grid gap-3">
                <FormField label="Alliance name">
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Iron Pact" />
                </FormField>
                <FormField label="Tag (2-5 letters)">
                  <Input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="IRON" />
                </FormField>
                <Button disabled={busy !== null || !name || !tag} loading={busy === "create"} onClick={() => run("create", () => post("/api/alliance", { name, tag }).then(() => { setName(""); setTag(""); }))}>
                  Found alliance
                </Button>
              </div>
            </Panel>
          </>
        )}
        {view?.alliance && (
          <>
            <Panel title={`${view.alliance.name} [${view.alliance.tag}]`} actions={<Badge variant="level">{view.alliance.role}</Badge>}>
              <ul className="grid gap-1">
                {view.alliance.members.map((m) => (
                  <li key={m.displayName} className="flex items-center justify-between rounded-md border border-ink-700 bg-ink-900 px-3 py-2 text-sm">
                    <span className="text-parchment-100">{m.displayName}</span>
                    <span className="flex items-center gap-2">
                      <Badge variant="role">{m.role}</Badge>
                      {view.alliance!.role === "LEADER" && m.role !== "LEADER" && (
                        <>
                          {m.role === "MEMBER" && (
                            <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => run(`p:${m.displayName}`, () => post("/api/alliance/promote", { displayName: m.displayName }))}>
                              Promote
                            </Button>
                          )}
                          {m.role === "OFFICER" && (
                            <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => run(`d:${m.displayName}`, () => post("/api/alliance/demote", { displayName: m.displayName }))}>
                              Demote
                            </Button>
                          )}
                          <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => run(`t:${m.displayName}`, () => post("/api/alliance/transfer", { displayName: m.displayName }))}>
                            Transfer
                          </Button>
                          <Button size="sm" variant="danger" disabled={busy !== null} onClick={() => run(`k:${m.displayName}`, () => post("/api/alliance/kick", { displayName: m.displayName }))}>
                            Kick
                          </Button>
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
            {(view.alliance.role === "LEADER" || view.alliance.role === "OFFICER") && (
              <Panel title="Invite player">
                <div className="flex gap-2">
                  <Input value={inviteName} onChange={(e) => setInviteName(e.target.value)} placeholder="DisplayName" />
                  <Button disabled={busy !== null || !inviteName} loading={busy === "invite"} onClick={() => run("invite", () => post("/api/alliance/invite", { displayName: inviteName }).then(() => setInviteName("")))}>
                    Invite
                  </Button>
                </div>
              </Panel>
            )}
            <Panel title="Danger zone">
              <div className="flex gap-2">
                <Button variant="secondary" disabled={busy !== null} onClick={() => run("leave", () => post("/api/alliance/leave"))}>
                  Leave alliance
                </Button>
                {view.alliance.role === "LEADER" && (
                  <Button variant="danger" disabled={busy !== null} onClick={() => run("disband", () => post("/api/alliance/disband", { confirm: true }))}>
                    Disband
                  </Button>
                )}
              </div>
              <p className="mt-2 text-xs text-parchment-500">Leaders must transfer leadership first. Disbanding requires an empty alliance.</p>
            </Panel>
          </>
        )}
      </div>
    </GameShell>
  );
}
