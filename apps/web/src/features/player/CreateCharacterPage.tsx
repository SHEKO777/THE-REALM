import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FormField, Input } from "@/components/ui/Input";
import { LoadingState } from "@/components/ui/States";
import { cn } from "@/lib/cn";
import { playerApi, type ArchetypeView } from "./api";

const NATION_IDS = ["pyre", "mistral", "bulwark", "gilt", "keystone"] as const;

const Schema = z.object({
  displayName: z
    .string()
    .trim()
    .min(3)
    .max(16)
    .regex(/^[A-Za-z_][A-Za-z0-9_]{2,15}$/, "3-16 chars, letters/numbers/underscore, cannot start with a number."),
  classId: z.enum(NATION_IDS),
});

export function CreateCharacterPage() {
  const nav = useNavigate();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);
  const [archetypes, setArchetypes] = useState<ArchetypeView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    playerApi
      .nations()
      .then(setArchetypes)
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : "Failed to load nations."));
  }, []);

  const { register, handleSubmit, formState, setValue, control } = useForm<z.infer<typeof Schema>>({
    resolver: zodResolver(Schema),
    defaultValues: { classId: "bulwark" },
  });
  // `useWatch` (not `watch`) so the React Compiler can memoize the cards.
  const selected = useWatch({ control, name: "classId" });

  return (
    <main className="mx-auto grid w-full max-w-2xl gap-5 p-4 sm:p-6">
      <div>
        <h1 className="font-display text-xl text-parchment-100">Claim your throne</h1>
        <p className="text-sm text-parchment-500">
          One ruler per account. Every nation trades strength for weakness — choose the war you want to fight.
        </p>
      </div>
      {loadError && (
        <p role="alert" className="text-sm text-blood-400">
          {loadError}
        </p>
      )}
      {!archetypes && !loadError && <LoadingState label="Loading nations…" />}
      <form
        className="grid gap-5"
        onSubmit={handleSubmit(async (v) => {
          setServerError(null);
          try {
            const created = await playerApi.create(v.displayName, v.classId);
            // The ["player-me"] cache still holds the pre-creation `null` with
            // an infinite stale time, so PlayerGuard would bounce straight back
            // here without this. Seed it from the creation response instead of
            // a refetch: the data is already in hand.
            queryClient.setQueryData(["player-me"], created);
            nav("/");
          } catch (e) {
            // Interrupted first attempt: the character may already exist
            // server-side (the POST succeeded but the reply was lost). Re-read
            // the truth and enter the game instead of stranding the player on
            // a form that can only answer 409.
            if (e instanceof Error && (e as Error & { code?: string }).code === "PLAYER_EXISTS") {
              try {
                await queryClient.invalidateQueries({ queryKey: ["player-me"] });
                const mine = await playerApi.me();
                if (mine) {
                  queryClient.setQueryData(["player-me"], mine);
                  nav("/");
                  return;
                }
              } catch {
                // Fall through to the dead-end message below.
              }
            }
            setServerError(e instanceof Error ? e.message : "Creation failed.");
          }
        })}
      >
        <FormField label="Display name" error={formState.errors.displayName?.message}>
          <Input type="text" autoComplete="off" {...register("displayName")} />
        </FormField>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-parchment-300">Nation</legend>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Nation">
            {(archetypes ?? []).map((c) => (
              <Card
                key={c.id}
                onClick={() => setValue("classId", c.id as (typeof NATION_IDS)[number])}
                className={cn(
                  "cursor-pointer p-3 transition-colors",
                  selected === c.id ? "border-gold-500 shadow-glow-gold" : "hover:border-parchment-500",
                )}
              >
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="radio"
                    value={c.id}
                    checked={selected === c.id}
                    onChange={() => setValue("classId", c.id as (typeof NATION_IDS)[number])}
                    className="mt-1 accent-[#c9a227]"
                    aria-label={c.name}
                  />
                  {c.colors && (
                    <span
                      aria-hidden
                      className="mt-1 inline-block h-4 w-4 shrink-0 rounded-full border border-ink-600"
                      style={{ background: `linear-gradient(135deg, ${c.colors.primary} 50%, ${c.colors.secondary} 50%)` }}
                    />
                  )}
                  <span className="min-w-0">
                    <strong className="text-sm text-parchment-100">{c.name}</strong>
                    <span className="block text-[11px] uppercase tracking-wider text-gold-300/70">{c.title}</span>
                    <span className="mt-1 block text-xs text-parchment-500">{c.description}</span>
                    {c.advantages.length > 0 && (
                      <span className="mt-2 block text-xs text-moss-400">
                        {c.advantages.map((a) => (
                          <span key={a} className="mr-2 block">
                            + {a}
                          </span>
                        ))}
                      </span>
                    )}
                    {c.disadvantages.length > 0 && (
                      <span className="mt-1 block text-xs text-blood-400">
                        {c.disadvantages.map((d) => (
                          <span key={d} className="mr-2 block">
                            − {d}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                </label>
              </Card>
            ))}
          </div>
        </fieldset>
        {formState.errors.classId?.message && (
          <p role="alert" className="text-sm text-blood-400">
            {formState.errors.classId.message}
          </p>
        )}
        {serverError && (
          <p role="alert" className="text-sm text-blood-400">
            {serverError}
          </p>
        )}
        <Button type="submit" loading={formState.isSubmitting}>
          Found the house
        </Button>
      </form>
    </main>
  );
}
