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
  const baseProfile = await getProfileByUserId(db, userId);
  const profile = tightenProfile(baseProfile, {
    exclude_allergens: input.exclude_allergens,
    require_diet: input.require_diet,
  });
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
  if (input.cuisine?.trim()) {
    restConditions.push(ilike(restaurants.cuisine, input.cuisine.trim()));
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
  if (input.min_spice !== undefined) {
    dishConditions.push(gte(dishes.spiceLevel, input.min_spice));
  }
  if (input.max_spice !== undefined) {
    dishConditions.push(lte(dishes.spiceLevel, input.max_spice));
  }
  if (input.veg_only || profile.diet === "veg" || profile.diet === "jain") {
    dishConditions.push(eq(dishes.vegType, "veg"));
  }
  if (profile.diet === "jain") {
    dishConditions.push(eq(dishes.jainFriendly, true));
  }

  const queryTerm = input.query?.trim().toLowerCase() ?? "";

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
  const queryTokens = queryTerm
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  for (const d of candidateDishes) {
    const rest = restById.get(d.restaurantId);
    if (!rest) continue;

    // Query matches dish name, restaurant name, OR cuisine field
    if (queryTokens.length > 0) {
      const hay = `${d.name} ${rest.name} ${rest.cuisine}`.toLowerCase();
      if (!queryTokens.every((tok) => hay.includes(tok))) {
        continue;
      }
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
  const baseProfile = await getProfileByUserId(db, userId);
  const profile = tightenProfile(baseProfile, {
    exclude_allergens: input.exclude_allergens,
    require_diet: input.require_diet,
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

  const q = input.query?.trim().toLowerCase() ?? "";
  const safeDishes: PublicDish[] = [];
  const blockedDishes: Array<{ dish: PublicDish; code: string; reason: string }> = [];
  const warnings = new Set<string>();

  for (const unknown of getUnknownAllergens(profile.allergens)) {
    warnings.add(
      `Allergen "${unknown}" is not tagged in the dataset; matching names/cuisines are blocked conservatively.`,
    );
  }

  for (const d of allDishes) {
    if (q && !d.name.toLowerCase().includes(q)) continue;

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
