import { listNations as listNationsFromConfig } from "../../game/rulers/archetypes.js";
export declare function archetypeView(id: string): {
    id: string;
    name: string;
    title: string;
    description: string;
    advantages: string[];
    disadvantages: string[];
    colors: {
        primary: string;
        secondary: string;
    };
    emblem: string;
    nationId: "pyre" | "mistral" | "bulwark" | "gilt" | "keystone";
    nationName: string;
};
export declare function createPlayer(userId: string, displayName: string, archetypeId: string): Promise<{
    player: {
        stats: {
            id: string;
            updatedAt: Date;
            attack: number;
            playerId: string;
            defense: number;
            vitality: number;
            power: number;
        } | null;
    } & {
        id: string;
        userId: string;
        createdAt: Date;
        updatedAt: Date;
        displayNameLower: string;
        spawnId: string | null;
        displayName: string;
        classId: string;
        level: number;
        xp: number;
        startRegionIndex: number | null;
        worldId: string | null;
    };
    stats: {
        id: string;
        updatedAt: Date;
        attack: number;
        playerId: string;
        defense: number;
        vitality: number;
        power: number;
    } | null;
    xpNext: number;
    archetype: {
        id: string;
        name: string;
        title: string;
        description: string;
        advantages: string[];
        disadvantages: string[];
        colors: {
            primary: string;
            secondary: string;
        };
        emblem: string;
        nationId: "pyre" | "mistral" | "bulwark" | "gilt" | "keystone";
        nationName: string;
    };
}>;
export declare function getMine(userId: string): Promise<{
    player: {
        stats: {
            id: string;
            updatedAt: Date;
            attack: number;
            playerId: string;
            defense: number;
            vitality: number;
            power: number;
        } | null;
    } & {
        id: string;
        userId: string;
        createdAt: Date;
        updatedAt: Date;
        displayNameLower: string;
        spawnId: string | null;
        displayName: string;
        classId: string;
        level: number;
        xp: number;
        startRegionIndex: number | null;
        worldId: string | null;
    };
    stats: {
        id: string;
        updatedAt: Date;
        attack: number;
        playerId: string;
        defense: number;
        vitality: number;
        power: number;
    } | null;
    xpNext: number;
    archetype: {
        id: string;
        name: string;
        title: string;
        description: string;
        advantages: string[];
        disadvantages: string[];
        colors: {
            primary: string;
            secondary: string;
        };
        emblem: string;
        nationId: "pyre" | "mistral" | "bulwark" | "gilt" | "keystone";
        nationName: string;
    };
}>;
export declare function getPublic(id: string): Promise<{
    displayName: string;
    classId: string;
    archetype: {
        id: string;
        name: string;
        title: string;
        description: string;
        advantages: string[];
        disadvantages: string[];
        colors: {
            primary: string;
            secondary: string;
        };
        emblem: string;
        nationId: "pyre" | "mistral" | "bulwark" | "gilt" | "keystone";
        nationName: string;
    };
    level: number;
    power: number;
}>;
export declare function grantXp(userId: string, gain: number): Promise<{
    levelsGained: number;
    level: number;
    xp: number;
}>;
export declare function listArchetypes(): {
    id: "pyre" | "mistral" | "bulwark" | "gilt" | "keystone";
    name: string;
    title: string;
    description: string;
    advantages: string[];
    disadvantages: string[];
    colors: {
        primary: string;
        secondary: string;
    };
    emblem: string;
}[];
export { listNationsFromConfig as listNations };
//# sourceMappingURL=service.d.ts.map