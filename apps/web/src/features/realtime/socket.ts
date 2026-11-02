import { useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";

let socket: Socket | null = null;

export function getSocket(): Socket {
  if (!socket) {
    socket = io({ path: "/socket.io", reconnection: true, reconnectionDelay: 2000 });
  }
  return socket;
}

export type BossUpdate = { id: string; hp: number; status: string };
export type ChatEvent = { id: string; channel: string; body: string; displayName: string; createdAt: string };
/** Region-world `battle:resolved`. The additive fields are authoritative
 *  pre-battle counts/survivors supplied by the server; legacy grid events keep
 *  only the three original fields. MOVE events carry `kind: "MOVE"` and are not
 *  combat. */
export type BattleEvent = {
  attackId: string;
  attackerWins?: boolean;
  conquered?: boolean;
  kind?: string;
  fromRegion?: string | null;
  toRegion?: string | null;
  attackerPlayerId?: string | null;
  defenderPlayerId?: string | null;
  attackerTroops?: number;
  defenderTroops?: number;
  attackerSurvivors?: number;
  defenderSurvivors?: number;
};

export type SocketHandlers = {
  onBossUpdate?: (p: BossUpdate) => void;
  onChat?: (m: ChatEvent) => void;
  onBattle?: (p: BattleEvent) => void;
  onReconnect?: () => void;
};

// Subscribes for the component's lifetime. Reconnects trigger onReconnect so
// components refetch authoritative state (never trusted snapshots).
export function useSocketEvents(handlers: SocketHandlers): void {
  const ref = useRef<SocketHandlers>({});
  useEffect(() => {
    ref.current = handlers;
  });
  useEffect(() => {
    const s = getSocket();
    const boss = (p: BossUpdate) => ref.current.onBossUpdate?.(p);
    const chat = (m: ChatEvent) => ref.current.onChat?.(m);
    const battle = (p: BattleEvent) => ref.current.onBattle?.(p);
    const reconnect = () => ref.current.onReconnect?.();
    s.on("boss:update", boss);
    s.on("boss:spawned", () => ref.current.onReconnect?.());
    s.on("chat:new", chat);
    s.on("battle:resolved", battle);
    s.on("reconnect", reconnect);
    if (!s.connected) {
      s.connect();
    }
    return () => {
      s.off("boss:update", boss);
      s.off("chat:new", chat);
      s.off("battle:resolved", battle);
      s.off("reconnect", reconnect);
    };
  }, []);
}
