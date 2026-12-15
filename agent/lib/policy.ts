import policyJson from "./data/policy.json" with { type: "json" };
import { PolicySchema, type Policy } from "./policy-parse";

/** The policy numbers, synced from skills/travel-policy.md by scripts/sync-policy.ts. */
export const policy: Policy = PolicySchema.parse(policyJson);

export type Grade = "S1" | "S2";

export const CATEGORY = {
  fuel: "Travel – Fuel",
  localConveyance: "Travel – Local conveyance",
  intercity: "Travel – Intercity",
  hotel: "Hotel",
  teamMeal: "Meals – Team",
  clientEntertainment: "Client entertainment",
  samples: "Samples",
  officeSupplies: "Office supplies",
  mobile: "Mobile & internet (allowance only)",
  other: "Other",
} as const;

export type Category = (typeof CATEGORY)[keyof typeof CATEGORY];

export const CATEGORIES = Object.values(CATEGORY) as Category[];

/** Accepts the exact category, a plain hyphen variant, or a loose label like "travel". */
export function normaliseCategory(input: string): Category | undefined {
  const plain = input.trim().toLowerCase().replace(/[–—-]/g, "-").replace(/\s+/g, " ");
  for (const c of CATEGORIES) {
    if (c.toLowerCase().replace(/[–—-]/g, "-") === plain) return c;
  }
  const aliases: Record<string, Category> = {
    fuel: CATEGORY.fuel,
    petrol: CATEGORY.fuel,
    diesel: CATEGORY.fuel,
    auto: CATEGORY.localConveyance,
    "auto-rickshaw": CATEGORY.localConveyance,
    "local conveyance": CATEGORY.localConveyance,
    cab: CATEGORY.localConveyance,
    taxi: CATEGORY.localConveyance,
    bus: CATEGORY.intercity,
    train: CATEGORY.intercity,
    intercity: CATEGORY.intercity,
    hotel: CATEGORY.hotel,
    lodging: CATEGORY.hotel,
    "team meal": CATEGORY.teamMeal,
    "team dinner": CATEGORY.teamMeal,
    "team lunch": CATEGORY.teamMeal,
    meal: CATEGORY.teamMeal,
    "client entertainment": CATEGORY.clientEntertainment,
    samples: CATEGORY.samples,
    "office supplies": CATEGORY.officeSupplies,
    stationery: CATEGORY.officeSupplies,
    mobile: CATEGORY.mobile,
    "mobile recharge": CATEGORY.mobile,
    internet: CATEGORY.mobile,
    other: CATEGORY.other,
  };
  return aliases[plain];
}

/** Per-night hotel limit for a city and grade, from the policy skill. */
export function hotelLimitPerNight(city: string, grade: Grade): { limit: number; cityKnown: boolean } {
  const table = policy.hotel.S1;
  const key = Object.keys(table).find((k) => k.toLowerCase() === city.trim().toLowerCase());
  const s1 = key !== undefined && key !== "default" ? table[key]! : table.default!;
  const limit = grade === "S2" ? s1 + policy.hotel.S2AddOn : s1;
  return { limit, cityKnown: key !== undefined && key !== "default" };
}
