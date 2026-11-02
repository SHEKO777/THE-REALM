export const RESOURCE_IDS = ["gold", "wood", "stone", "food", "gems"] as const;
export type ResourceId = (typeof RESOURCE_IDS)[number];

export const EconomyCodes = {
  NO_ECONOMY: "NO_ECONOMY",
  INSUFFICIENT: "INSUFFICIENT",
} as const;
