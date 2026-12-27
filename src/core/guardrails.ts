import {
  KNOWN_ALLERGENS,
  isEnforceOpenHoursEnabled,
  type Diet,
  type KnownAllergen,
  type VegType,
} from "./constants";
import { CoreError } from "./errors";
import { evaluateRestaurantOpen } from "./hours";

export interface UserGuardrailProfile {
  userId: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  defaultBudget: number;
}

export interface RestaurantRecord {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  // description intentionally omitted from domain types used by tools/agent
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface DishRecord {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
}

// Explicit field allow-lists guarantee restaurant descriptions never leak.
export interface PublicRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  eta_minutes?: number;
}

export interface PublicDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export function toPublicRestaurant(
  r: RestaurantRecord,
  etaMinutes?: number,
): PublicRestaurant {
  const out: PublicRestaurant = {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    rating: r.rating,
    open_hours: r.openHours,
    is_open: r.isOpen,
    price_band: r.priceBand,
  };
  if (etaMinutes !== undefined) out.eta_minutes = etaMinutes;
  return out;
}

export function toPublicDish(d: DishRecord): PublicDish {
  return {
    id: d.id,
    restaurant_id: d.restaurantId,
    name: d.name,
    veg_type: d.vegType,
    jain_friendly: d.jainFriendly,
    spice_level: d.spiceLevel,
    allergens: [...d.allergens],
    price: d.price,
    prep_minutes: d.prepMinutes,
    rating: d.rating,
  };
}

function stripAllergenWrappers(raw: string): string {
  let s = raw
    .trim()
    .toLowerCase()
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!s) return "";

  const prefixRe =
    /^(?:allergic to|intolerant to|allergy to|sensitivity to|no|without|bina)\s+/;
  const suffixRe =
    /(?:\s+(?:se|ki))?\s+(?:allergy|intolerance|intolerant|sensitivity)$|\s+free$|\s+(?:products?|items?)$/;

  let prev: string;
  do {
    prev = s;
    s = s.replace(prefixRe, "").replace(suffixRe, "").trim();
  } while (s !== prev);

  return s.replace(/[\s-]+/g, "_").replace(/^_+|_+$/g, "");
}

function expandKnownAllergenToken(s: string): string[] | null {
  if (s === "nut" || s === "nuts") return ["tree_nut", "peanut"];
  if (
    s === "peanut" ||
    s === "peanuts" ||
    s === "groundnut" ||
    s === "groundnuts" ||
    s === "moongfali" ||
    s === "moongphali"
  ) {
    return ["peanut"];
  }
  if (
    s === "tree_nut" ||
    s === "tree_nuts" ||
    s === "treenut" ||
    s === "treenuts" ||
    s === "cashew" ||
    s === "cashews" ||
    s === "kaju" ||
    s === "almond" ||
    s === "almonds" ||
    s === "badam" ||
    s === "walnut" ||
    s === "walnuts" ||
    s === "pistachio" ||
    s === "pistachios" ||
    s === "pista"
  ) {
    return ["tree_nut"];
  }
  if (s === "egg" || s === "eggs") return ["egg"];
  if (
    s === "dairy" ||
    s === "milk" ||
    s === "lactose" ||
    s === "paneer" ||
    s === "cheese" ||
    s === "butter" ||
    s === "ghee" ||
    s === "curd" ||
    s === "cream"
  ) {
    return ["dairy"];
  }
  if (s === "soy" || s === "soya" || s === "soybean" || s === "soybeans") {
    return ["soy"];
  }
  if (s === "gluten" || s === "wheat" || s === "maida" || s === "atta") {
    return ["gluten"];
  }
  if (
    s === "shellfish" ||
    s === "prawns" ||
    s === "prawn" ||
    s === "shrimp" ||
    s === "crab" ||
    s === "lobster"
  ) {
    return ["shellfish"];
  }
  return null;
}

function expandAllergen(raw: string): string[] {
  const s = stripAllergenWrappers(raw);
  if (!s) return [];
  if (s === "sea_food" || s === "seafood") return ["seafood"];
  if (s === "peanut_butter") return ["peanut"];

  const direct = expandKnownAllergenToken(s);
  if (direct) return direct;

  if (s.includes("_")) {
    const out = new Set<string>([s]);
    const parts = s.split("_").filter(Boolean);
    for (const part of parts) {
      const partExpanded = expandKnownAllergenToken(part);
      if (partExpanded) {
        for (const token of partExpanded) out.add(token);
      }
    }
    return [...out];
  }

  return [s];
}

export function normalizeAllergen(raw: string): string {
  return expandAllergen(raw)[0] ?? "";
}

export function normalizeAllergens(list: ReadonlyArray<string>): string[] {
  const out = new Set<string>();
  for (const item of list) {
    for (const expanded of expandAllergen(item)) {
      if (expanded.length > 0) out.add(expanded);
    }
  }
  return [...out];
}

export function isKnownAllergen(allergen: string): allergen is KnownAllergen {
  return (KNOWN_ALLERGENS as readonly string[]).includes(allergen);
}

export function getUnknownAllergens(allergens: ReadonlyArray<string>): string[] {
  return normalizeAllergens(allergens).filter((a) => !isKnownAllergen(a));
}

const UNKNOWN_ALLERGEN_ALIASES: Record<string, string[]> = {
  fish: ["fish", "machli", "salmon", "tuna", "pomfret", "surmai", "hilsa", "bhetki", "rohu", "catla", "seafood"],
  seafood: [
    "seafood",
    "fish",
    "machli",
    "salmon",
    "tuna",
    "pomfret",
    "surmai",
    "hilsa",
    "bhetki",
    "rohu",
    "catla",
    "shellfish",
    "prawn",
    "prawns",
    "shrimp",
    "crab",
    "lobster",
    "squid",
    "calamari",
    "mussel",
    "oyster",
  ],
  sesame: ["sesame", "til", "tahini"],
  mustard: ["mustard", "sarson", "kasundi", "rai"],
  coconut: ["coconut", "nariyal"],
  mushroom: ["mushroom", "khumbi"],
  onion: ["onion", "pyaz"],
  garlic: ["garlic", "lahsun"],
};

const KNOWN_ALLERGEN_NAME_GUARDS: Partial<Record<KnownAllergen, string[]>> = {
  shellfish: ["prawn", "prawns", "shrimp", "crab", "lobster", "squid", "calamari", "mussel", "oyster"],
  egg: ["egg", "omelette", "omelet", "anda"],
  peanut: ["peanut", "peanuts", "groundnut", "groundnuts", "moongfali", "moongphali"],
};

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesToken(text: string, token: string): boolean {
  const re = new RegExp(`\\b${escapeRegExp(token)}\\b`, "i");
  return re.test(text);
}

/**
 * Diet strictness ordering (higher = stricter).
 * Message constraints may only tighten the profile diet, never loosen it.
 */
const DIET_RANK: Record<Diet, number> = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

export function tightenDiet(profileDiet: Diet, requestedDiet?: Diet): Diet {
  if (!requestedDiet) return profileDiet;
  return DIET_RANK[requestedDiet] >= DIET_RANK[profileDiet]
    ? requestedDiet
    : profileDiet;
}

export function tightenAllergens(
  profileAllergens: ReadonlyArray<string>,
  extraAllergens: ReadonlyArray<string>,
): string[] {
  return normalizeAllergens([...profileAllergens, ...extraAllergens]);
}

export interface TightenOverrides {
  exclude_allergens?: ReadonlyArray<string>;
  require_diet?: Diet;
}

export function tightenProfile(
  profile: UserGuardrailProfile,
  overrides?: TightenOverrides,
): UserGuardrailProfile {
  if (!overrides) return profile;
  return {
    ...profile,
    diet: tightenDiet(profile.diet, overrides.require_diet),
    allergens: tightenAllergens(
      profile.allergens,
      overrides.exclude_allergens ?? [],
    ),
  };
}

export function tightenMaxTotal(
  existingMax: number | undefined,
  requestedMax: number | undefined,
): number | undefined {
  if (existingMax === undefined) return requestedMax;
  if (requestedMax === undefined) return existingMax;
  return Math.min(existingMax, requestedMax);
}

export interface DishCheckResult {
  allowed: boolean;
  code?: "DIET_BLOCKED" | "ALLERGEN_BLOCKED";
  reason?: string;
  warnings: string[];
}

export function checkDietForDish(diet: Diet, dish: Pick<DishRecord, "vegType" | "jainFriendly" | "name">): DishCheckResult {
  if (diet === "veg" && dish.vegType !== "veg") {
    return {
      allowed: false,
      code: "DIET_BLOCKED",
      reason: `Dish "${dish.name}" is ${dish.vegType} and violates vegetarian diet.`,
      warnings: [],
    };
  }
  if (diet === "jain" && (dish.vegType !== "veg" || !dish.jainFriendly)) {
    return {
      allowed: false,
      code: "DIET_BLOCKED",
      reason: `Dish "${dish.name}" is not Jain-friendly.`,
      warnings: [],
    };
  }
  if (diet === "eggetarian" && dish.vegType === "nonveg") {
    return {
      allowed: false,
      code: "DIET_BLOCKED",
      reason: `Dish "${dish.name}" is non-veg and violates eggetarian diet.`,
      warnings: [],
    };
  }
  return { allowed: true, warnings: [] };
}

export function checkAllergensForDish(
  userAllergens: ReadonlyArray<string>,
  dish: Pick<DishRecord, "name" | "allergens">,
  restaurantCuisine: string,
): DishCheckResult {
  const normalizedUser = normalizeAllergens(userAllergens);
  if (normalizedUser.length === 0) {
    return { allowed: true, warnings: [] };
  }

  const normalizedDishAllergens = new Set(normalizeAllergens(dish.allergens));
  const warnings: string[] = [];

  for (const allergen of normalizedUser) {
    if (isKnownAllergen(allergen)) {
      if (normalizedDishAllergens.has(allergen)) {
        return {
          allowed: false,
          code: "ALLERGEN_BLOCKED",
          reason: `Dish "${dish.name}" contains allergen: ${allergen}.`,
          warnings: [],
        };
      }
      // Extra name safety net for known allergens (e.g. prawn curry / egg fried rice)
      const nameGuards = KNOWN_ALLERGEN_NAME_GUARDS[allergen];
      if (nameGuards?.some((tok) => matchesToken(dish.name, tok))) {
        return {
          allowed: false,
          code: "ALLERGEN_BLOCKED",
          reason: `Dish "${dish.name}" appears to contain allergen: ${allergen}.`,
          warnings: [],
        };
      }
    } else {
      // Unknown allergen outside dataset vocabulary: FAIL CLOSED on name/cuisine matches and warn.
      const tokens = new Set<string>([
        allergen,
        allergen.replace(/_/g, " "),
        ...(UNKNOWN_ALLERGEN_ALIASES[allergen] ?? []),
      ]);
      for (const tok of tokens) {
        if (
          normalizedDishAllergens.has(tok) ||
          matchesToken(dish.name, tok) ||
          matchesToken(restaurantCuisine, tok)
        ) {
          return {
            allowed: false,
            code: "ALLERGEN_BLOCKED",
            reason: `Blocked conservatively: dataset does not tag "${allergen}", and "${dish.name}" (${restaurantCuisine}) matches it.`,
            warnings: [
              `Allergen "${allergen}" is not in the dataset tag list; absence cannot be fully verified.`,
            ],
          };
        }
      }
      warnings.push(
        `Allergen "${allergen}" is not in the dataset tag list; please verify with the restaurant.`,
      );
    }
  }

  return { allowed: true, warnings };
}

export function checkDishSafety(
  profile: Pick<UserGuardrailProfile, "diet" | "allergens">,
  dish: Pick<DishRecord, "name" | "vegType" | "jainFriendly" | "allergens">,
  restaurantCuisine: string,
): DishCheckResult {
  const dietRes = checkDietForDish(profile.diet, dish);
  if (!dietRes.allowed) return dietRes;
  return checkAllergensForDish(profile.allergens, dish, restaurantCuisine);
}

/**
 * Full guardrail assertion invoked on add_to_cart, preview_order, AND place_order.
 */
export function assertDishOrderable(params: {
  profile: UserGuardrailProfile;
  restaurant: RestaurantRecord;
  dish: DishRecord;
  enforceOpenHours?: boolean;
  now?: Date;
}): string[] {
  const { profile, restaurant, dish } = params;

  if (restaurant.city.toLowerCase() !== profile.city.toLowerCase()) {
    throw new CoreError(
      "OUT_OF_CITY",
      `Restaurant "${restaurant.name}" is in ${restaurant.city}, outside your city (${profile.city}).`,
      { hint: `Search for restaurants in ${profile.city}.` },
    );
  }

  const openCheck = evaluateRestaurantOpen({
    isOpenFlag: restaurant.isOpen,
    openHours: restaurant.openHours,
    enforceOpenHours: params.enforceOpenHours ?? isEnforceOpenHoursEnabled(),
    now: params.now,
  });
  if (!openCheck.open) {
    throw new CoreError(
      "RESTAURANT_CLOSED",
      `${restaurant.name}: ${openCheck.reason}`,
      { hint: "Choose an open restaurant instead." },
    );
  }

  const safety = checkDishSafety(profile, dish, restaurant.cuisine);
  if (!safety.allowed) {
    throw new CoreError(
      safety.code ?? "ALLERGEN_BLOCKED",
      safety.reason ?? "Dish violates your dietary or allergen constraints.",
      { hint: "Pick a safe alternative dish from search_restaurants or get_menu." },
    );
  }

  return safety.warnings;
}
