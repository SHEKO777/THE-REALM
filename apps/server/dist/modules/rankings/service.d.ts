export type RankMetric = "power" | "territories" | "level";
export declare function getRankings(by: RankMetric, page: number): Promise<{
    by: RankMetric;
    page: number;
    pageSize: number;
    total: number;
    entries: {
        rank: number;
        displayName: string;
        classId: string;
        archetype: {
            id: string;
            name: string;
        };
        level: number;
        power: number;
        territories: number;
    }[];
}>;
//# sourceMappingURL=service.d.ts.map