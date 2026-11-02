import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
type Db = Prisma.TransactionClient | typeof prisma;
export declare function mainWorld(db?: Db): Promise<{
    id: string;
    createdAt: Date;
    name: string;
    size: number;
    seed: string;
    kind: string;
}>;
/** The world a ruler's kingdom lives in (NULL → legacy `main`). */
export declare function worldOfPlayer(db: Db, player: {
    worldId: string | null;
}): Promise<{
    id: string;
    createdAt: Date;
    name: string;
    size: number;
    seed: string;
    kind: string;
}>;
/** Clear refusal for grid-only features called from a region world. */
export declare function notAvailableInWorld(): never;
/**
 * Resolve a ruler's world, refusing grid-shaped features (raw x/y viewports,
 * marches, scouting, caravans, …) inside the region world. Region-keyed
 * equivalents (Map Phase 13B+) are the supported path there.
 */
export declare function gridWorldOf(db: Db, player: {
    worldId: string | null;
}): Promise<{
    id: string;
    createdAt: Date;
    name: string;
    size: number;
    seed: string;
    kind: string;
}>;
/** The world a march belongs to (NULL → legacy `main`, pre-13 rows only). */
export declare function worldOfAttack(db: Db, attack: {
    worldId: string | null;
}): Promise<{
    id: string;
    createdAt: Date;
    name: string;
    size: number;
    seed: string;
    kind: string;
}>;
/**
 * A ruler's region world (Map Phase 13B). Region-keyed gameplay surfaces
 * (marches, conquest guidance) require the kingdom to actually live in a
 * region world; a grid ruler is refused directly with the clear code — never
 * with a confusing NO_WORLD or NOT_FOUND.
 */
export declare function regionWorldOf(db: Db, player: {
    worldId: string | null;
}): Promise<{
    id: string;
    createdAt: Date;
    name: string;
    size: number;
    seed: string;
    kind: string;
}>;
export {};
//# sourceMappingURL=resolve.d.ts.map