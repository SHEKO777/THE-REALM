import { z } from "zod";

export const TERRAINS = ["plains", "forest", "hill", "mountain", "water"] as const;
export type Terrain = (typeof TERRAINS)[number];

export const ViewportQuerySchema = z.object({
  minX: z.coerce.number().int(),
  maxX: z.coerce.number().int(),
  minY: z.coerce.number().int(),
  maxY: z.coerce.number().int(),
});

export type ViewportQuery = z.infer<typeof ViewportQuerySchema>;

export const WorldCodes = {
  NO_WORLD: "NO_WORLD",
  VIEWPORT_TOO_LARGE: "VIEWPORT_TOO_LARGE",
  OUT_OF_BOUNDS: "OUT_OF_BOUNDS",
} as const;
