import { z } from "zod";

// Consistent API envelope (ARCHITECTURE.md).
export type ApiSuccess<T> = { success: true; data: T };
export type ApiFailure = {
  success: false;
  error: { code: string; message: string };
};
export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

// Shared error codes. Phases add codes; frontend maps codes to messages.
export const ErrorCodes = {
  INTERNAL: "INTERNAL",
  VALIDATION: "VALIDATION",
  NOT_FOUND: "NOT_FOUND",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  DB_UNAVAILABLE: "DB_UNAVAILABLE",
  EMAIL_TAKEN: "EMAIL_TAKEN",
  INVALID_CREDENTIALS: "INVALID_CREDENTIALS",
  CSRF_INVALID: "CSRF_INVALID",
  RATE_LIMITED: "RATE_LIMITED",
  TOKEN_INVALID: "TOKEN_INVALID",
  TOKEN_EXPIRED: "TOKEN_EXPIRED",
  TOKEN_USED: "TOKEN_USED",
  PLAYER_EXISTS: "PLAYER_EXISTS",
  NAME_TAKEN: "NAME_TAKEN",
  NO_PLAYER: "NO_PLAYER",
  NO_ECONOMY: "NO_ECONOMY",
  INSUFFICIENT: "INSUFFICIENT",
  NOT_ADJACENT: "NOT_ADJACENT",
  BLOCKED_TERRAIN: "BLOCKED_TERRAIN",
  ALREADY_OWNED: "ALREADY_OWNED",
  ALREADY_CLAIMED: "ALREADY_CLAIMED",
  NO_BUILDING: "NO_BUILDING",
  MAX_LEVEL: "MAX_LEVEL",
  NO_SLOT: "NO_SLOT",
  NOT_OWNER: "NOT_OWNER",
  DUPLICATE_BUILDING: "DUPLICATE_BUILDING",
  CAPACITY: "CAPACITY",
  OWN_TARGET: "OWN_TARGET",
  CAPITAL_IMMUNE: "CAPITAL_IMMUNE",
  PROTECTED: "PROTECTED",
  INSUFFICIENT_UNITS: "INSUFFICIENT_UNITS",
  NOT_MARCHING: "NOT_MARCHING",
  LEVEL_LOCKED: "LEVEL_LOCKED",
  NOT_COMPLETE: "NOT_COMPLETE",
  ALREADY_CLAIMED_REWARD: "ALREADY_CLAIMED_REWARD",
  NO_ITEM: "NO_ITEM",
  ITEM_LOCKED: "ITEM_LOCKED",
  SELF_TRADE: "SELF_TRADE",
  LISTING_GONE: "LISTING_GONE",
  TRADE_INVALID: "TRADE_INVALID",
  ESCROW: "ESCROW",
  ALREADY_MEMBER: "ALREADY_MEMBER",
  NOT_MEMBER: "NOT_MEMBER",
  FORBIDDEN_ROLE: "FORBIDDEN_ROLE",
  ALREADY_INVITED: "ALREADY_INVITED",
  INVITE_INVALID: "INVITE_INVALID",
  SELF_INVITE: "SELF_INVITE",
  TRANSFER_REQUIRED: "TRANSFER_REQUIRED",
  NOT_EMPTY: "NOT_EMPTY",
  CONFIRM_REQUIRED: "CONFIRM_REQUIRED",
  BOSS_GONE: "BOSS_GONE",
  NO_ARMY: "NO_ARMY",
  COOLDOWN: "COOLDOWN",
  SELF_ROLE: "SELF_ROLE",
  // Map Phase 13 (Version B region world).
  NOT_AVAILABLE_IN_WORLD: "NOT_AVAILABLE_IN_WORLD",
  NO_REGION_WORLD: "NO_REGION_WORLD",
  SPAWNS_FULL: "SPAWNS_FULL",
} as const;

export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  db: z.enum(["up", "down"]),
  time: z.string(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export * from "./auth.js";
export * from "./player.js";
export * from "./economy.js";
export * from "./world.js";
export * from "./conquest.js";
export * from "./buildings.js";
export * from "./army.js";
export * from "./combat.js";
export * from "./market.js";
export * from "./alliances.js";
export * from "./events.js";
export * from "./admin.js";
export * from "./regionworld.js";
