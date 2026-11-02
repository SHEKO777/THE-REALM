import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { GameShell } from "@/components/layout/GameShell";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { Panel } from "@/components/ui/Card";
import { ErrorState, LoadingState } from "@/components/ui/States";
import { useSocketEvents, type ChatEvent } from "@/features/realtime/socket";

export type ChatMessage = { id: string; channel: string; body: string; displayName: string; createdAt: string };

async function csrfHeaders(): Promise<Record<string, string>> {
  const res = await fetch("/api/auth/csrf", { credentials: "include" });
  const body = (await res.json()) as { data: { csrfToken: string } };
  return { "x-csrf-token": body.data.csrfToken };
}

function ChatBox({ channel, title }: { channel: "global" | "alliance"; title: string }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const chatQuery = useQuery({
    queryKey: ["chat", channel],
    queryFn: async (): Promise<ChatMessage[]> => {
      const res = await fetch(`/api/chat?channel=${channel}&limit=50`, { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: ChatMessage[] };
      if (!body.success) throw new Error("Failed to load chat.");
      return body.data;
    },
  });

  useSocketEvents({
    onChat: (m: ChatEvent) => {
      if (m.channel === channel) void queryClient.invalidateQueries({ queryKey: ["chat", channel] });
    },
    onReconnect: () => {
      void queryClient.invalidateQueries({ queryKey: ["chat", channel] });
    },
  });

  const send = () => {
    const body = draft.trim();
    if (!body) return;
    setError(null);
    csrfHeaders()
      .then((h) =>
        fetch("/api/chat", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json", ...h },
          body: JSON.stringify({ channel, body }),
        }),
      )
      .then(async (res) => {
        const result = (await res.json()) as { success: boolean; error?: { message: string } };
        if (!result.success) throw new Error(result.error?.message ?? "Send failed.");
        setDraft("");
        void queryClient.invalidateQueries({ queryKey: ["chat", channel] });
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Send failed."));
  };

  return (
    <Panel title={title}>
      {chatQuery.isLoading && <LoadingState label="Loading messages…" />}
      {chatQuery.isError && <ErrorState message="Chat unavailable." onRetry={() => void chatQuery.refetch()} />}
      {chatQuery.data && (
        <ul aria-live="off" className="grid max-h-72 gap-1 overflow-y-auto">
          {chatQuery.data.map((m) => (
            <li key={m.id} className="rounded-md bg-ink-900 px-2 py-1 text-sm">
              <span className="font-medium text-gold-300">{m.displayName}: </span>
              <span className="text-parchment-100">{m.body}</span>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-blood-400">
          {error}
        </p>
      )}
      <div className="mt-2 flex gap-2">
        <FormField label={`Message (${channel})`}>
          <Input
            value={draft}
            maxLength={500}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") send();
            }}
            placeholder="Write a message…"
          />
        </FormField>
        <Button size="sm" disabled={!draft.trim()} onClick={send}>
          Send
        </Button>
      </div>
    </Panel>
  );
}

export function ChatPage() {
  return (
    <GameShell>
      <div className="grid max-w-2xl gap-4">
        <h1 className="font-display text-xl text-parchment-100">Chat</h1>
        <ChatBox channel="global" title="World" />
        <ChatBox channel="alliance" title="Alliance" />
      </div>
    </GameShell>
  );
}
