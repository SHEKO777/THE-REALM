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
export declare const QUEST_DEFS: QuestDef[];
export type AchievementDef = {
    id: string;
    name: string;
    description: string;
    event: "battle_win" | "tiles" | "buildings" | "troops";
    goal: number;
    gems: number;
};
export declare const ACHIEVEMENT_DEFS: AchievementDef[];
export declare function utcDateKey(now?: number): string;
//# sourceMappingURL=config.d.ts.map