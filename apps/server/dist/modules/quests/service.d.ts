export declare function recordProgress(playerId: string, event: string, amount?: number, now?: number): Promise<void>;
export declare function listQuests(userId: string, now?: number): Promise<{
    quests: {
        id: string | null;
        questId: string;
        kind: import("../../game/quests/config.js").QuestKind;
        name: string;
        description: string;
        goal: number;
        xp: number;
        progress: number;
        completed: boolean;
        claimed: boolean;
    }[];
    achievements: {
        unlocked: boolean;
        id: string;
        name: string;
        description: string;
        event: "battle_win" | "tiles" | "buildings" | "troops";
        goal: number;
        gems: number;
    }[];
}>;
export declare function claimQuestReward(userId: string, progressId: string, now?: number): Promise<{
    questId: string;
    xp: number;
    level: number;
    levelsGained: number;
}>;
//# sourceMappingURL=service.d.ts.map