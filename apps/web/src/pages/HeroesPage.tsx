import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { GameShell } from "@/components/layout/GameShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { cn } from "@/lib/cn";

export type HeroAbility = { id: string; name: string; description: string };

export type Hero = {
  id: string;
  heroKey: string;
  name: string;
  title: string | null;
  nationId: string;
  rarity: string;
  level: number;
  xp: number;
  attack: number;
  defense: number;
  vitality: number;
  abilities: HeroAbility[];
  isStarter: boolean;
  status: string;
  commanding?: boolean;
};

export type HeroItem = {
  id: string;
  itemId: string;
  equipped: boolean;
  locked: boolean;
  equippedHeroId: string | null;
};

type CatalogueItem = {
  itemId: string;
  name: string;
  description: string;
  slot: string;
  power: number;
};

type NationColors = { id: string; colors: { primary: string; secondary: string } };

// Display-only copy of the server's heroXpNext (the server owns progression;
// this only draws the bar).
const xpNext = (level: number) => Math.max(100, level * 100);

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

function rarityVariant(rarity: string): "success" | "warning" | "level" | "role" {
  switch (rarity) {
    case "mythic":
    case "legendary":
      return "warning";
    case "epic":
      return "role";
    default:
      return "level";
  }
}

const SLOTS = ["weapon", "armor", "accessory"] as const;

export function HeroesPage() {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Empty = follow the selected hero; "ruler" = the ruler themself.
  const [wearer, setWearer] = useState<string>("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const heroesQuery = useQuery({
    queryKey: ["heroes"],
    queryFn: async (): Promise<Hero[]> => {
      const res = await fetch("/api/heroes", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: Hero[]; error?: { message: string } };
      if (!body.success) throw new Error(body.error?.message ?? "Failed to load heroes.");
      return body.data;
    },
  });
  const itemsQuery = useQuery({
    queryKey: ["items"],
    queryFn: async (): Promise<HeroItem[]> => {
      const res = await fetch("/api/items", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: HeroItem[] };
      if (!body.success) throw new Error("Failed to load inventory.");
      return body.data;
    },
  });
  const catQuery = useQuery({
    queryKey: ["items-catalogue"],
    queryFn: async (): Promise<{ items: CatalogueItem[] }> => {
      const res = await fetch("/api/items/catalogue", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: { items: CatalogueItem[] } };
      if (!body.success) throw new Error("Failed to load the item catalogue.");
      return body.data;
    },
  });
  const nationsQuery = useQuery({
    queryKey: ["nations"],
    queryFn: async (): Promise<NationColors[]> => {
      const res = await fetch("/api/nations", { credentials: "include" });
      const body = (await res.json()) as { success: boolean; data: NationColors[] };
      if (!body.success) throw new Error("Failed to load nations.");
      return body.data;
    },
  });

  const run = (key: string, what: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    fn()
      .then(() => {
        setNotice(what);
        void queryClient.invalidateQueries({ queryKey: ["heroes"] });
        void queryClient.invalidateQueries({ queryKey: ["items"] });
        void queryClient.invalidateQueries({ queryKey: ["army"] });
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed."))
      .finally(() => setBusy(null));
  };

  const heroes = heroesQuery.data ?? [];
  const items = itemsQuery.data ?? [];
  const catalogue = new Map((catQuery.data?.items ?? []).map((c) => [c.itemId, c]));
  const nationColors = new Map((nationsQuery.data ?? []).map((n) => [n.id, n.colors]));
  const selected = heroes.find((h) => h.id === selectedId) ?? heroes[0] ?? null;
  const effectiveWearer =
    wearer === "ruler" ? null : wearer !== "" && heroes.some((h) => h.id === wearer) ? wearer : (selected?.id ?? null);

  const gearOf = (heroId: string | null) => items.filter((i) => i.equipped && (i.equippedHeroId ?? null) === heroId);
  const slotItem = (heroId: string | null, slot: string) =>
    gearOf(heroId).find((i) => catalogue.get(i.itemId)?.slot === slot) ?? null;
  const loose = items.filter((i) => !i.equipped && !i.locked);

  return (
    <GameShell>
      <div className="grid max-w-3xl gap-4">
        <h1 className="font-display text-xl text-parchment-100">Heroes</h1>
        {error && (
          <p role="alert" className="text-sm text-blood-400">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-sm text-moss-400">
            {notice}
          </p>
        )}
        {heroesQuery.isLoading && <LoadingState label="Loading heroes…" />}
        {heroesQuery.isError && <ErrorState message="Failed to load heroes." onRetry={() => void heroesQuery.refetch()} />}
        {heroesQuery.data && heroes.length === 0 && (
          <EmptyState title="No heroes yet" hint="Your starting hero arrives with your character." />
        )}
        {selected && (
          <div className="grid gap-2 sm:grid-cols-2">
            {heroes.map((h) => {
              const colors = nationColors.get(h.nationId);
              const active = selected.id === h.id;
              return (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(h.id);
                    setWearer(h.id);
                  }}
                  className={cn(
                    "rounded-md border p-3 text-left transition-colors",
                    active ? "border-gold-500 shadow-glow-gold" : "border-ink-700 bg-ink-900 hover:border-parchment-500",
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className="flex h-9 w-9 items-center justify-center rounded-full border font-display text-base"
                      style={{
                        borderColor: colors?.primary ?? "#8a8a8a",
                        background: colors ? `linear-gradient(135deg, ${colors.primary}33, ${colors.secondary}66)` : undefined,
                      }}
                    >
                      {h.name.slice(0, 1)}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-parchment-100">{h.name}</span>
                      <span className="block truncate text-[11px] text-parchment-500">{h.title ?? h.nationId}</span>
                    </span>
                  </span>
                  <span className="mt-2 flex flex-wrap gap-1">
                    <Badge variant={rarityVariant(h.rarity)}>{h.rarity}</Badge>
                    {h.isStarter && <Badge variant="level">Starting hero</Badge>}
                    {h.commanding && <Badge variant="success">Commanding</Badge>}
                    <Badge variant="role">Lv {h.level}</Badge>
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {selected && (
          <Panel title={`${selected.name} — level ${selected.level}`}>
            <div className="grid gap-3">
              <div>
                <div className="flex justify-between text-xs text-parchment-500">
                  <span>
                    XP {selected.xp} / {xpNext(selected.level)}
                  </span>
                  <span>
                    ATK {selected.attack} · DEF {selected.defense} · VIT {selected.vitality}
                  </span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded bg-ink-800">
                  <div
                    className="h-full rounded bg-gold-500"
                    style={{ width: `${Math.min(100, Math.round((selected.xp / xpNext(selected.level)) * 100))}%` }}
                  />
                </div>
              </div>
              {selected.abilities.length > 0 && (
                <ul className="grid gap-1">
                  {selected.abilities.map((a) => (
                    <li key={a.id} className="text-xs text-parchment-300">
                      <strong className="text-parchment-100">{a.name}</strong>
                      <span className="text-parchment-500"> — {a.description}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="grid gap-1 sm:grid-cols-3">
                {SLOTS.map((slot) => {
                  const worn = slotItem(selected.id, slot);
                  const def = worn ? catalogue.get(worn.itemId) : undefined;
                  return (
                    <div key={slot} className="rounded-md border border-ink-700 bg-ink-900 px-3 py-2">
                      <p className="text-[11px] uppercase tracking-widest text-parchment-500">{slot}</p>
                      <p className="text-sm text-parchment-100">{def?.name ?? worn?.itemId.replace(/_/g, " ") ?? "Empty"}</p>
                      {def && <p className="text-xs text-parchment-500">+{def.power} power</p>}
                    </div>
                  );
                })}
              </div>
              {!selected.commanding ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy !== null || selected.status !== "ACTIVE"}
                  loading={busy === `cmd:${selected.id}`}
                  onClick={() => run(`cmd:${selected.id}`, `${selected.name} takes command of your army.`, () => post(`/api/heroes/${selected.id}/command`))}
                >
                  Take command of the army
                </Button>
              ) : (
                <p className="text-xs text-moss-400">Commands your army — stats, gear and abilities apply in battle.</p>
              )}
            </div>
          </Panel>
        )}

        <Panel title="Armory">
          {itemsQuery.isLoading && <LoadingState label="Loading armory…" />}
          {itemsQuery.isError && <ErrorState message="Failed to load inventory." onRetry={() => void itemsQuery.refetch()} />}
          {itemsQuery.data && (
            <>
              <label className="mb-2 block text-xs text-parchment-500">
                Equip onto{" "}
                <select
                  value={wearer === "" ? (selected?.id ?? "ruler") : wearer}
                  onChange={(e) => setWearer(e.target.value)}
                  className="rounded border border-ink-600 bg-ink-800 px-2 py-1 text-xs text-parchment-100"
                >
                  <option value="ruler">Ruler (self)</option>
                  {heroes.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name}
                    </option>
                  ))}
                </select>
              </label>
              {loose.length === 0 && gearOf(effectiveWearer).length === 0 ? (
                <EmptyState title="Armory empty" hint="Craft gear on the Inventory page, then equip it here." />
              ) : (
                <ul className="grid gap-2">
                  {items
                    .filter((i) => !i.locked)
                    .map((it) => {
                      const def = catalogue.get(it.itemId);
                      const wornBy = it.equippedHeroId ? heroes.find((h) => h.id === it.equippedHeroId)?.name ?? "a hero" : it.equipped ? "Ruler" : null;
                      const current = effectiveWearer !== undefined ? slotItem(effectiveWearer, def?.slot ?? "") : null;
                      const currentPower = current ? (catalogue.get(current.itemId)?.power ?? 0) : 0;
                      const delta = (def?.power ?? 0) - currentPower;
                      return (
                        <li key={it.id} className="flex items-center justify-between gap-2 rounded-md border border-ink-700 bg-ink-900 px-3 py-2">
                          <div className="min-w-0">
                            <p className="text-sm text-parchment-100">
                              {def?.name ?? it.itemId.replace(/_/g, " ")}{" "}
                              <span className="text-[11px] text-parchment-500">
                                {def?.slot} · +{def?.power ?? "?"} power
                              </span>
                            </p>
                            {it.equipped ? (
                              <p className="text-xs text-moss-400">
                                Worn by {wornBy}
                                {current && current.id !== it.id && delta !== 0
                                  ? ` (${delta > 0 ? "+" : ""}${delta} vs selected wearer)`
                                  : ""}
                              </p>
                            ) : (
                              <p className="text-xs text-parchment-500">
                                {current && current.id !== it.id
                                  ? `Replaces ${catalogue.get(current.itemId)?.name ?? current.itemId} (${delta > 0 ? "+" : ""}${delta} power)`
                                  : "No comparison — slot empty"}
                              </p>
                            )}
                          </div>
                          {!it.equipped ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy !== null}
                              loading={busy === it.id}
                              onClick={() =>
                                run(
                                  it.id,
                                  `${def?.name ?? it.itemId} equipped${effectiveWearer ? ` on ${heroes.find((h) => h.id === effectiveWearer)?.name ?? "hero"}` : " on your ruler"}.`,
                                  () => post(`/api/items/${it.id}/equip`, effectiveWearer ? { heroId: effectiveWearer } : {}),
                                )
                              }
                            >
                              Equip
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy !== null}
                              onClick={() => run(`u:${it.id}`, `${def?.name ?? it.itemId} unequipped.`, () => post(`/api/items/${it.id}/unequip`))}
                            >
                              Unequip
                            </Button>
                          )}
                        </li>
                      );
                    })}
                </ul>
              )}
            </>
          )}
        </Panel>
      </div>
    </GameShell>
  );
}
