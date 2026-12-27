import { and, asc, eq, gte, ilike, inArray, lte, sql } from "drizzle-orm";
import type { DbClient } from "@/db";
import { dishes, restaurants } from "@/db/schema";
import { isEnforceOpenHoursEnabled, type Diet, type VegType } from "./constants";
import { CoreError } from "./errors";
import { estimateEtaMinutes } from "./geo";
import {
  checkDishSafety,
  getUnknownAllergens,
  tightenProfile,
  toPublicDish,
  toPublicRestaurant,
  type PublicDish,
  type PublicRestaurant,
  type RestaurantRecord,
} from "./guardrails";
import { evaluateRestaurantOpen } from "./hours";
import { getProfileByUserId } from "./profile";

const SEARCH_FILLER_WORDS = new Set([
  "something",
  "some",
  "food",
  "a",
  "an",
  "dish",
  "dishes",
  "please",
  "lunch",
  "dinner",
  "breakfast",
  "meal",
  "snack",
  "order",
  "light",
]);

export interface ParsedSearchQueryConstraints {
  cleanedQuery: string;
  vegOnly: boolean;
  requireJain: boolean;
  minSpice?: number;
  maxSpice?: number;
}

export function parseSearchQueryConstraints(
  query?: string,
): ParsedSearchQueryConstraints {
  let s = (query ?? "").trim().toLowerCase();
  let vegOnly = false;
  let requireJain = false;
  let minSpice: number | undefined;
  let maxSpice: number | undefined;

  if (!s) {
    return { cleanedQuery: "", vegOnly, requireJain };
  }

  // Strip mild spice phrases before positive spice checks
  const mildRe = /\b(?:not\s+spicy|less\s+spicy|mild)\b/g;
  if (mildRe.test(s)) {
    maxSpice = 2;
    s = s.replace(mildRe, " ");
  } else {
    const spicyRe = /\b(?:spicy|teekha)\b/g;
    if (spicyRe.test(s)) {
      minSpice = 3;
      s = s.replace(spicyRe, " ");
    }
  }

  // Strip negated diets so "non veg", "non-veg", "not vegetarian" never turn on veg_only
  s = s.replace(
    /\b(?:non[\s-]*veg(?:etarian)?|not\s+(?:a\s+)?(?:veg|vegetarian|jain))\b/g,
    " ",
  );

  if (/\bjain\b/.test(s)) {
    requireJain = true;
    s = s.replace(/\bjain\b/g, " ");
  }
  if (/\b(?:vegetarian|veg)\b/.test(s)) {
    vegOnly = true;
    s = s.replace(/\b(?:vegetarian|veg)\b/g, " ");
  }

  return {
    cleanedQuery: s.replace(/\s+/g, " ").trim(),
    vegOnly,
    requireJain,
    ...(minSpice !== undefined ? { minSpice } : {}),
    ...(maxSpice !== undefined ? { maxSpice } : {}),
  };
}

export function normalizeCuisineInput(raw?: string): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/(?:\s+(?:food|cuisine|dishes?))+$/i, "")
    .trim();
}

export function singularizeToken(token: string): string | null {
  if (token.length < 4) return null;
  if (token.endsWith("ies") && token.length > 4) {
    return `${token.slice(0, -3)}y`;
  }
  if (
    (token.endsWith("oes") ||
      token.endsWith("ches") ||
      token.endsWith("shes") ||
      token.endsWith("sses") ||
      token.endsWith("xes")) &&
    token.length > 4
  ) {
    return token.slice(0, -2);
  }
  if (token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return null;
}

export function tokenizeSearchQuery(
  query?: string,
  options?: { hasSpiceFilter?: boolean },
): string[] {
  const trimmed = query?.trim().toLowerCase() ?? "";
  if (!trimmed) return [];
  return trimmed
    .split(/\s+/)
    .map((t) => t.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ""))
    .filter((t) => {
      if (t.length < 2) return false;
      if (SEARCH_FILLER_WORDS.has(t)) return false;
      if (options?.hasSpiceFilter && t === "spicy") return false;
      return true;
    });
}

export function matchesSearchQuery(
  tokens: string[],
  dishName: string,
  restaurantName: string,
  cuisine: string,
): boolean {
  if (tokens.length === 0) return true;
  const hay = `${dishName} ${restaurantName} ${cuisine}`.toLowerCase();
  return tokens.every((tok) => {
    if (hay.includes(tok)) return true;
    const stem = singularizeToken(tok);
    return stem !== null && hay.includes(stem);
  });
}

export interface SearchInput {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  limit?: number;
  exclude_allergens?: string[];
  require_diet?: Diet;
}

export interface SearchRestaurantResult extends PublicRestaurant {
  dishes: PublicDish[];
}

export interface SearchOutput {
  city: string;
  restaurants: SearchRestaurantResult[];
  total_matching_restaurants: number;
  warnings: string[];
}

// Explicit column selection: restaurants.description is NEVER selected.
const restaurantPublicCols = {
  id: restaurants.id,
  name: restaurants.name,
  city: restaurants.city,
  cuisine: restaurants.cuisine,
  lat: restaurants.lat,
  lng: restaurants.lng,
  rating: restaurants.rating,
  openHours: restaurants.openHours,
  isOpen: restaurants.isOpen,
  priceBand: restaurants.priceBand,
};

export async function searchRestaurants(
  db: DbClient,
  userId: string,
  input: SearchInput,
): Promise<SearchOutput> {
  const queryConstraints = parseSearchQueryConstraints(input.query);
  const baseProfile = await getProfileByUserId(db, userId);
  const effectiveRequireDiet =
    queryConstraints.requireJain && input.require_diet !== "jain"
      ? "jain"
      : input.require_diet;
  const profile = tightenProfile(baseProfile, {
    exclude_allergens: input.exclude_allergens,
    require_diet: effectiveRequireDiet,
  });
  const effectiveMinSpice =
    input.min_spice !== undefined && queryConstraints.minSpice !== undefined
      ? Math.max(input.min_spice, queryConstraints.minSpice)
      : (input.min_spice ?? queryConstraints.minSpice);
  const effectiveMaxSpice =
    input.max_spice !== undefined && queryConstraints.maxSpice !== undefined
      ? Math.min(input.max_spice, queryConstraints.maxSpice)
      : (input.max_spice ?? queryConstraints.maxSpice);
  const enforceHours = isEnforceOpenHoursEnabled();
  const now = new Date();
  const limit = Math.min(Math.max(input.limit ?? 5, 1), 5);
  const warnings = new Set<string>();

  for (const unknown of getUnknownAllergens(profile.allergens)) {
    warnings.add(
      `Allergen "${unknown}" is not tagged in the dataset; matching names/cuisines are blocked conservatively.`,
    );
  }

  // Filter restaurants strictly by user's city and cuisine field (never restaurant name!)
  const restConditions = [
    sql`lower(${restaurants.city}) = lower(${profile.city})`,
  ];
  const normalizedCuisine = normalizeCuisineInput(input.cuisine);
  if (normalizedCuisine) {
    restConditions.push(ilike(restaurants.cuisine, normalizedCuisine));
  }
  if (input.min_rating !== undefined) {
    restConditions.push(gte(restaurants.rating, input.min_rating));
  }

  const candidateRestaurants = await db
    .select(restaurantPublicCols)
    .from(restaurants)
    .where(and(...restConditions))
    .orderBy(sql`${restaurants.rating} DESC`, asc(restaurants.id));

  if (candidateRestaurants.length === 0) {
    return {
      city: profile.city,
      restaurants: [],
      total_matching_restaurants: 0,
      warnings: [...warnings],
    };
  }

  const restIds = candidateRestaurants.map((r) => r.id);
  const dishConditions = [inArray(dishes.restaurantId, restIds)];

  if (input.max_price !== undefined) {
    dishConditions.push(lte(dishes.price, input.max_price));
  }
  if (effectiveMinSpice !== undefined) {
    dishConditions.push(gte(dishes.spiceLevel, effectiveMinSpice));
  }
  if (effectiveMaxSpice !== undefined) {
    dishConditions.push(lte(dishes.spiceLevel, effectiveMaxSpice));
  }
  if (
    input.veg_only ||
    queryConstraints.vegOnly ||
    profile.diet === "veg" ||
    profile.diet === "jain"
  ) {
    dishConditions.push(eq(dishes.vegType, "veg"));
  }
  if (profile.diet === "jain") {
    dishConditions.push(eq(dishes.jainFriendly, true));
  }

  const candidateDishes = await db
    .select({
      id: dishes.id,
      restaurantId: dishes.restaurantId,
      name: dishes.name,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      spiceLevel: dishes.spiceLevel,
      allergens: dishes.allergens,
      price: dishes.price,
      prepMinutes: dishes.prepMinutes,
      rating: dishes.rating,
    })
    .from(dishes)
    .where(and(...dishConditions))
    .orderBy(sql`${dishes.rating} DESC`, asc(dishes.price), asc(dishes.id));

  const restById = new Map<string, RestaurantRecord>(
    candidateRestaurants.map((r) => [r.id, r]),
  );

  // Group safe matching dishes by restaurant
  const dishesByRest = new Map<string, { dish: PublicDish; eta: number }[]>();
  const hasSpiceFilter =
    effectiveMinSpice !== undefined || effectiveMaxSpice !== undefined;
  const queryTokens = tokenizeSearchQuery(queryConstraints.cleanedQuery, {
    hasSpiceFilter,
  });

  for (const d of candidateDishes) {
    const rest = restById.get(d.restaurantId);
    if (!rest) continue;

    // Query matches dish name, restaurant name, OR cuisine field
    if (!matchesSearchQuery(queryTokens, d.name, rest.name, rest.cuisine)) {
      continue;
    }

    const safety = checkDishSafety(
      profile,
      {
        name: d.name,
        vegType: d.vegType as VegType,
        jainFriendly: d.jainFriendly,
        allergens: d.allergens,
      },
      rest.cuisine,
    );
    if (!safety.allowed) continue;

    const eta = estimateEtaMinutes({
      maxPrepMinutes: d.prepMinutes,
      userLat: profile.lat,
      userLng: profile.lng,
      restaurantLat: rest.lat,
      restaurantLng: rest.lng,
    });
    if (input.max_eta_minutes !== undefined && eta > input.max_eta_minutes) {
      continue;
    }

    const list = dishesByRest.get(rest.id) ?? [];
    list.push({
      dish: toPublicDish({
        id: d.id,
        restaurantId: d.restaurantId,
        name: d.name,
        vegType: d.vegType as VegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens,
        price: d.price,
        prepMinutes: d.prepMinutes,
        rating: d.rating,
      }),
      eta,
    });
    dishesByRest.set(rest.id, list);
  }

  // Prefer open restaurants first, then rating
  const results: SearchRestaurantResult[] = [];
  for (const rest of candidateRestaurants) {
    const matches = dishesByRest.get(rest.id);
    if (!matches || matches.length === 0) continue;

    const openState = evaluateRestaurantOpen({
      isOpenFlag: rest.isOpen,
      openHours: rest.openHours,
      enforceOpenHours: enforceHours,
      now,
    });
    if (!openState.open) continue;

    const topMatches = matches.slice(0, 3);
    const minEta = Math.min(...topMatches.map((m) => m.eta));
    results.push({
      ...toPublicRestaurant(rest, minEta),
      dishes: topMatches.map((m) => m.dish),
    });
  }

  return {
    city: profile.city,
    restaurants: results.slice(0, limit),
    total_matching_restaurants: results.length,
    warnings: [...warnings],
  };
}

export interface MenuInput {
  restaurant_id: string;
  query?: string;
  include_blocked?: boolean;
  cursor?: string;
  page_size?: number;
  exclude_allergens?: string[];
  require_diet?: Diet;
}

export async function getMenu(
  db: DbClient,
  userId: string,
  input: MenuInput,
) {
  const queryConstraints = parseSearchQueryConstraints(input.query);
  const baseProfile = await getProfileByUserId(db, userId);
  const effectiveRequireDiet =
    queryConstraints.requireJain && input.require_diet !== "jain"
      ? "jain"
      : input.require_diet;
  const profile = tightenProfile(baseProfile, {
    exclude_allergens: input.exclude_allergens,
    require_diet: effectiveRequireDiet,
  });

  const [rest] = await db
    .select(restaurantPublicCols)
    .from(restaurants)
    .where(eq(restaurants.id, input.restaurant_id.trim()));

  if (!rest) {
    throw new CoreError(
      "NOT_FOUND",
      `Restaurant "${input.restaurant_id}" was not found.`,
      { hint: "Use search_restaurants to find valid restaurant ids." },
    );
  }

  const allDishes = await db
    .select({
      id: dishes.id,
      restaurantId: dishes.restaurantId,
      name: dishes.name,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      spiceLevel: dishes.spiceLevel,
      allergens: dishes.allergens,
      price: dishes.price,
      prepMinutes: dishes.prepMinutes,
      rating: dishes.rating,
    })
    .from(dishes)
    .where(eq(dishes.restaurantId, rest.id))
    .orderBy(asc(dishes.id));

  const menuTokens = tokenizeSearchQuery(queryConstraints.cleanedQuery, {
    hasSpiceFilter:
      queryConstraints.minSpice !== undefined ||
      queryConstraints.maxSpice !== undefined,
  });
  const safeDishes: PublicDish[] = [];
  const blockedDishes: Array<{ dish: PublicDish; code: string; reason: string }> = [];
  const warnings = new Set<string>();

  for (const unknown of getUnknownAllergens(profile.allergens)) {
    warnings.add(
      `Allergen "${unknown}" is not tagged in the dataset; matching names/cuisines are blocked conservatively.`,
    );
  }

  for (const d of allDishes) {
    if (!matchesSearchQuery(menuTokens, d.name, "", "")) continue;
    if (queryConstraints.vegOnly && d.vegType !== "veg") continue;
    if (
      queryConstraints.minSpice !== undefined &&
      d.spiceLevel < queryConstraints.minSpice
    ) {
      continue;
    }
    if (
      queryConstraints.maxSpice !== undefined &&
      d.spiceLevel > queryConstraints.maxSpice
    ) {
      continue;
    }

    const pub = toPublicDish({
      id: d.id,
      restaurantId: d.restaurantId,
      name: d.name,
      vegType: d.vegType as VegType,
      jainFriendly: d.jainFriendly,
      spiceLevel: d.spiceLevel,
      allergens: d.allergens,
      price: d.price,
      prepMinutes: d.prepMinutes,
      rating: d.rating,
    });

    const safety = checkDishSafety(
      profile,
      {
        name: d.name,
        vegType: d.vegType as VegType,
        jainFriendly: d.jainFriendly,
        allergens: d.allergens,
      },
      rest.cuisine,
    );

    if (safety.allowed) {
      safeDishes.push(pub);
    } else {
      blockedDishes.push({
        dish: pub,
        code: safety.code ?? "ALLERGEN_BLOCKED",
        reason: safety.reason ?? "Blocked by profile safety rules.",
      });
    }
  }

  const pageSize = Math.min(Math.max(input.page_size ?? 10, 1), 25);
  const offset = input.cursor ? Math.max(0, Number.parseInt(input.cursor, 10) || 0) : 0;
  const page = safeDishes.slice(offset, offset + pageSize);
  const nextCursor =
    offset + pageSize < safeDishes.length ? String(offset + pageSize) : null;

  const openCheck = evaluateRestaurantOpen({
    isOpenFlag: rest.isOpen,
    openHours: rest.openHours,
    enforceOpenHours: isEnforceOpenHoursEnabled(),
  });
  if (!openCheck.open && openCheck.reason) {
    warnings.add(openCheck.reason);
  }
  if (rest.city.toLowerCase() !== profile.city.toLowerCase()) {
    warnings.add(
      `This restaurant is in ${rest.city}, outside your city (${profile.city}). Ordering is blocked.`,
    );
  }

  const etaMin = estimateEtaMinutes({
    maxPrepMinutes: 20,
    userLat: profile.lat,
    userLng: profile.lng,
    restaurantLat: rest.lat,
    restaurantLng: rest.lng,
  });

  return {
    restaurant: toPublicRestaurant(rest, etaMin),
    dishes: page,
    next_cursor: nextCursor,
    total_safe_count: safeDishes.length,
    hidden_count: blockedDishes.length,
    ...(input.include_blocked
      ? {
          blocked: blockedDishes.slice(0, 15).map((b) => ({
            id: b.dish.id,
            name: b.dish.name,
            price: b.dish.price,
            code: b.code,
            reason: b.reason,
          })),
        }
      : {}),
    warnings: [...warnings],
  };
}
