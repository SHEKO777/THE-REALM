// Centralized quest/achievement definitions. Tutorial chain totals 160 XP
// so a new player always has a legitimate path L1 -> L2 (100 XP needed).

export type QuestKind = "tutorial" | "daily";

export type QuestDef = {
  id: string;
  kind: QuestKind;
  name: string;
  description: string;
  event: "conquest" | "collect" | "build" | "recruit" | "battle_win";
  goal: number;
  xp: number;
};

export const QUEST_DEFS: QuestDef[] = [
  // id kept as `first_claim` so existing claimed rows stay idempotent; Phase 16
  // switched the trigger from a gold purchase to a military conquest.
  { id: "first_claim", kind: "tutorial", name: "Take Ground", description: "Conquer 1 territory by force.", event: "conquest", goal: 1, xp: 40 },
  { id: "first_collect", kind: "tutorial", name: "Gather Stores", description: "Collect resources once.", event: "collect", goal: 1, xp: 40 },
  { id: "first_build", kind: "tutorial", name: "Raise a Roof", description: "Construct 1 building.", event: "build", goal: 1, xp: 40 },
  { id: "first_recruit", kind: "tutorial", name: "Muster Troops", description: "Recruit 1 unit.", event: "recruit", goal: 1, xp: 40 },
  { id: "daily_collect", kind: "daily", name: "Daily Stores", description: "Collect resources 3 times today.", event: "collect", goal: 3, xp: 30 },
  { id: "daily_recruit", kind: "daily", name: "Daily Muster", description: "Recruit 5 units today.", event: "recruit", goal: 5, xp: 30 },
];

export type AchievementDef = {
  id: string;
  name: string;
  description: string;
  event: "battle_win" | "tiles" | "buildings" | "troops";
  goal: number;
  gems: number;
};

export const ACHIEVEMENT_DEFS: AchievementDef[] = [
  { id: "first_blood", name: "First Blood", description: "Win a battle.", event: "battle_win", goal: 1, gems: 10 },
  { id: "landowner_10", name: "Landowner", description: "Own 10 territories.", event: "tiles", goal: 10, gems: 15 },
  { id: "builder_5", name: "Master Builder", description: "Own 5 buildings.", event: "buildings", goal: 5, gems: 15 },
  { id: "general_50", name: "General", description: "Command 50 troops.", event: "troops", goal: 50, gems: 20 },
];

export function utcDateKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}
