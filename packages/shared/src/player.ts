import { z } from "zod";

// Phase D: nations replace ruler archetypes as the selectable factions.
// Mirrors apps/server/src/game/nations/config.ts (single source duplicated for
// the client form; the server re-validates with its own copy).
export const NATION_IDS = ["pyre", "mistral", "bulwark", "gilt", "keystone"] as const;

export type NationId = (typeof NATION_IDS)[number];

/** @deprecated Previous-generation ids; still accepted for compatibility. */
export const ARCHETYPE_IDS = ["warlord", "ranger", "warden", "steward", "architect"] as const;

export type ArchetypeId = (typeof ARCHETYPE_IDS)[number];

/** @deprecated Legacy name kept so older imports still typecheck. */
export const CLASS_IDS = ARCHETYPE_IDS;
export type ClassId = ArchetypeId;

// Mirrors game/progression/names.ts (single source duplicated for client use).
export const DisplayNameSchema = z
  .string()
  .trim()
  .min(3)
  .max(16)
  .regex(/^[A-Za-z_][A-Za-z0-9_]{2,15}$/, "3-16 chars, letters/numbers/underscore, cannot start with a number.");

export const CreatePlayerSchema = z
  .object({
    displayName: DisplayNameSchema,
    // Nations plus previous-generation archetype ids (ancient class ids stay
    // rejected here; the server enforces the same rule with isCreatableFaction).
    classId: z.enum([...NATION_IDS, ...ARCHETYPE_IDS]),
  })
  .strip();

export type CreatePlayerInput = z.infer<typeof CreatePlayerSchema>;

export const PlayerCodes = {
  PLAYER_EXISTS: "PLAYER_EXISTS",
  NAME_TAKEN: "NAME_TAKEN",
  NO_PLAYER: "NO_PLAYER",
  MAX_LEVEL: "MAX_LEVEL",
} as const;
