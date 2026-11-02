import { z } from "zod";
import { UnitsPayloadSchema } from "./army.js";
import { RegionKeySchema } from "./regionworld.js";

// Phase 17: POST /api/attacks. Map Phase 13B: one schema serves both worlds —
// the exact Phase-16 coordinate shape (grid) or region ids (region world),
// never a mix. The service then resolves the endpoints against the ruler's
// OWN world, so a grid ruler cannot address region ids and a region ruler
// cannot address raw coordinates (clear refusal codes either way).

const MarchKindSchema = z.enum(["ATTACK", "MOVE"]);

/** Grid (legacy world) launch payload — the exact Phase-16 shape, unchanged. */
export const GridAttackSchema = z.object({
  fromX: z.number().int(),
  fromY: z.number().int(),
  toX: z.number().int(),
  toY: z.number().int(),
  kind: MarchKindSchema.default("ATTACK"),
  units: UnitsPayloadSchema.optional(),
});

/**
 * Map Phase 13B: POST /api/attacks accepts EITHER shape. Exactly one
 * addressing style must be complete; mixing coordinates and region ids is
 * rejected server-side (VALIDATION) before any world lookup happens.
 */
export const LaunchAttackSchema = z
  .object({
    fromX: z.number().int().optional(),
    fromY: z.number().int().optional(),
    toX: z.number().int().optional(),
    toY: z.number().int().optional(),
    fromRegion: RegionKeySchema.optional(),
    toRegion: RegionKeySchema.optional(),
    kind: MarchKindSchema.default("ATTACK"),
    units: UnitsPayloadSchema.optional(),
  })
  .superRefine((v, ctx) => {
    const coords = [v.fromX, v.fromY, v.toX, v.toY];
    const gridPresent = coords.some((n) => n !== undefined);
    const regionPresent = v.fromRegion !== undefined || v.toRegion !== undefined;
    if (gridPresent && regionPresent) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Send either coordinates or region ids, never both.",
        path: ["fromRegion"],
      });
      return;
    }
    if (regionPresent) {
      if (v.fromRegion === undefined || v.toRegion === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Both fromRegion and toRegion are required.",
          path: ["fromRegion"],
        });
      }
      return;
    }
    if (!gridPresent || coords.some((n) => n === undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide fromX/fromY/toX/toY (grid world) or fromRegion/toRegion (region world).",
        path: ["fromX"],
      });
    }
  });

/** What the service consumes after validation (one complete addressing style). */
export type LaunchAttackInput = z.infer<typeof LaunchAttackSchema>;

export const CombatCodes = {
  OWN_TARGET: "OWN_TARGET",
  CAPITAL_IMMUNE: "CAPITAL_IMMUNE",
  PROTECTED: "PROTECTED",
  INSUFFICIENT_UNITS: "INSUFFICIENT_UNITS",
  NOT_MARCHING: "NOT_MARCHING",
  NO_ROUTE: "NO_ROUTE",
  NOT_ADJACENT: "NOT_ADJACENT",
  BLOCKED_TERRAIN: "BLOCKED_TERRAIN",
  NO_TERRITORY: "NO_TERRITORY",
} as const;
