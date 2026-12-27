import { asc, eq, inArray, sql } from "drizzle-orm";
import type { DbClient } from "../db";
import { cartItems, carts, dishes, restaurants } from "../db/schema";
import {
  CITIES,
  DIETS,
  getDefaultAddressForCity,
  getHighValueThreshold,
  isEnforceOpenHoursEnabled,
  type Diet,
  type VegType,
} from "./constants";
import { CoreError } from "./errors";
import { estimateEtaMinutes } from "./geo";
import {
  checkAllergensForDish,
  checkDietForDish,
  checkDishSafety,
  getUnknownAllergens,
  isKnownAllergen,
  normalizeAllergens,
  tightenProfile,
  toPublicDish,
  toPublicRestaurant,
  type DishRecord,
  type PublicDish,
  type PublicRestaurant,
  type RestaurantRecord,
  type UserGuardrailProfile,
} from "./guardrails";
import { evaluateRestaurantOpen } from "./hours";
import { getProfileByUserId } from "./profile";
import {
  matchesSearchQuery,
  normalizeCuisineInput,
  tokenizeSearchQuery,
} from "./search";

export interface ComboRequest {
  budget: number;
  servings?: number;
  cuisine?: string;
  query?: string;
  max_spice?: number;
  min_spice?: number;
  max_eta_minutes?: number;
  prefer_jain?: boolean;
  exclude_allergens?: string[];
  require_diet?: Diet;
}

export interface ComboItem {
  dish: PublicDish;
  quantity: number;
  line_total: number;
}

export interface ComboResult {
  restaurant: PublicRestaurant;
  items: ComboItem[];
  total: number;
  budget: number;
  budget_remaining: number;
  servings: number;
  eta_minutes: number;
  warnings: string[];
}

export interface AlternativesRequest {
  dish_id?: string;
  query?: string;
  cuisine?: string;
  max_price?: number;
  max_spice?: number;
  max_eta_minutes?: number;
  limit?: number;
  exclude_allergens?: string[];
  require_diet?: Diet;
}

export interface AlternativesResult {
  source_dish:
    | (PublicDish & { restaurant_name: string; blocked_reason?: string })
    | null;
  same_restaurant: Array<
    PublicDish & { restaurant_name: string; eta_minutes: number }
  >;
  city_wide: Array<
    PublicDish & {
      restaurant_name: string;
      cuisine: string;
      eta_minutes: number;
      rating: number;
    }
  >;
  warnings: string[];
}

export interface CompareRequest {
  restaurant_ids?: string[];
  dish_ids?: string[];
}

export interface CompareResult {
  mode: "restaurants" | "dishes";
  restaurants: Array<
    PublicRestaurant & {
      safe_dish_count: number;
      blocked_dish_count: number;
      min_safe_price: number | null;
      avg_safe_price: number | null;
      spice_range: [number, number] | null;
    }
  >;
  dishes: Array<
    PublicDish & {
      restaurant_name: string;
      cuisine: string;
      eta_minutes: number;
      safe: boolean;
      block_reason?: string;
    }
  >;
  warnings: string[];
}

export interface CityInsightsResult {
  city: string;
  open_restaurants: number;
  closed_restaurants: number;
  total_dishes: number;
  safe_dishes: number;
  cuisines: Array<{
    cuisine: string;
    open_restaurants: number;
    safe_dishes: number;
    min_price: number | null;
  }>;
  price_stats: {
    min: number | null;
    avg: number | null;
    max: number | null;
  };
  fastest_eta_minutes: number | null;
  top_restaurants: PublicRestaurant[];
  warnings: string[];
}

// Explicit projection omitting the sensitive hidden restaurant text column.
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

const dishPublicCols = {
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
};

interface DishCandidate {
  dish: DishRecord;
  eta: number;
  warnings: string[];
}

function addUnknownAllergenWarnings(
  profile: Pick<UserGuardrailProfile, "allergens">,
  warnings: Set<string>,
): void {
  for (const unknown of getUnknownAllergens(profile.allergens)) {
    warnings.add(
      `Allergen "${unknown}" is not tagged in the dataset; matching names/cuisines are blocked conservatively.`,
    );
  }
}

function tokenizeQuery(query?: string, hasSpiceFilter = false): string[] {
  return tokenizeSearchQuery(query, { hasSpiceFilter });
}

function matchesQueryTokens(
  tokens: string[],
  dishName: string,
  restaurantName: string,
  cuisine: string,
): boolean {
  return matchesSearchQuery(tokens, dishName, restaurantName, cuisine);
}

function evaluateDishOrderability(params: {
  profile: UserGuardrailProfile;
  restaurant: RestaurantRecord;
  dish: DishRecord;
  enforceOpenHours: boolean;
  now: Date;
}): { safe: boolean; reason?: string; warnings: string[] } {
  const { profile, restaurant, dish, enforceOpenHours, now } = params;
  if (restaurant.city.toLowerCase() !== profile.city.toLowerCase()) {
    return {
      safe: false,
      reason: `Restaurant "${restaurant.name}" is in ${restaurant.city}, outside your city (${profile.city}).`,
      warnings: [],
    };
  }
  const openCheck = evaluateRestaurantOpen({
    isOpenFlag: restaurant.isOpen,
    openHours: restaurant.openHours,
    enforceOpenHours,
    now,
  });
  if (!openCheck.open) {
    return {
      safe: false,
      reason: `${restaurant.name}: ${openCheck.reason}`,
      warnings: [],
    };
  }
  const safety = checkDishSafety(profile, dish, restaurant.cuisine);
  if (!safety.allowed) {
    return {
      safe: false,
      reason: safety.reason ?? "Blocked by profile dietary or allergen rules.",
      warnings: safety.warnings,
    };
  }
  return { safe: true, warnings: safety.warnings };
}

function scoreComboSelection(params: {
  selected: Map<string, { candidate: DishCandidate; quantity: number }>;
  servings: number;
  budget: number;
  preferJain: boolean;
}): { total: number; totalUnits: number; score: number } {
  const { selected, servings, budget, preferJain } = params;
  let total = 0;
  let totalUnits = 0;
  let ratingSum = 0;
  let jainUnits = 0;

  for (const entry of selected.values()) {
    total += entry.candidate.dish.price * entry.quantity;
    totalUnits += entry.quantity;
    ratingSum += entry.candidate.dish.rating;
    if (entry.candidate.dish.jainFriendly) {
      jainUnits += entry.quantity;
    }
  }

  const distinctCount = selected.size;
  if (distinctCount === 0 || total <= 0 || total > budget) {
    return { total, totalUnits, score: -Infinity };
  }

  const portionCoverage = Math.min(totalUnits, servings) / servings;
  const avgRating = ratingSum / distinctCount;
  const jainRatio = preferJain ? jainUnits / Math.max(totalUnits, 1) : 0;
  const budgetUtil = total / budget;

  const score =
    portionCoverage * 100 +
    Math.min(distinctCount, servings + 2) * 12 +
    avgRating * 8 +
    jainRatio * 6 +
    budgetUtil * 4;

  return { total, totalUnits, score };
}

function buildBestRestaurantCombo(params: {
  candidates: DishCandidate[];
  budget: number;
  servings: number;
  preferJain: boolean;
}): { items: Array<{ candidate: DishCandidate; quantity: number }>; total: number; score: number } | null {
  const { candidates, budget, servings, preferJain } = params;
  const affordable = candidates.filter((c) => c.dish.price <= budget);
  if (affordable.length === 0) return null;

  const maxDistinct = Math.min(
    affordable.length,
    servings === 1 ? 3 : Math.min(servings + 2, 5),
  );

  const dishScore = (c: DishCandidate) =>
    c.dish.rating + (preferJain && c.dish.jainFriendly ? 0.6 : 0);

  const byScore = [...affordable].sort(
    (a, b) =>
      dishScore(b) - dishScore(a) ||
      a.dish.price - b.dish.price ||
      a.dish.id.localeCompare(b.dish.id),
  );

  const perServingTarget = budget / servings;
  const byBalancedPortion = [...affordable].sort((a, b) => {
    const aFits = a.dish.price <= perServingTarget ? 1 : 0;
    const bFits = b.dish.price <= perServingTarget ? 1 : 0;
    if (aFits !== bFits) return bFits - aFits;
    return (
      dishScore(b) - dishScore(a) ||
      a.dish.price - b.dish.price ||
      a.dish.id.localeCompare(b.dish.id)
    );
  });

  const byPriceAsc = [...affordable].sort(
    (a, b) =>
      a.dish.price - b.dish.price ||
      dishScore(b) - dishScore(a) ||
      a.dish.id.localeCompare(b.dish.id),
  );

  const strategies = [byScore, byBalancedPortion, byPriceAsc];
  let best: {
    items: Array<{ candidate: DishCandidate; quantity: number }>;
    total: number;
    score: number;
  } | null = null;

  for (const ordered of strategies) {
    const selected = new Map<string, { candidate: DishCandidate; quantity: number }>();
    let runningTotal = 0;

    for (const cand of ordered) {
      if (selected.size >= maxDistinct) break;
      if (runningTotal + cand.dish.price <= budget) {
        selected.set(cand.dish.id, { candidate: cand, quantity: 1 });
        runningTotal += cand.dish.price;
      }
    }

    if (selected.size === 0) continue;

    // Ensure requested servings are covered when budget permits by adding portions.
    let currentUnits = selected.size;
    const selectedEntries = [...selected.values()].sort(
      (a, b) =>
        a.candidate.dish.price - b.candidate.dish.price ||
        dishScore(b.candidate) - dishScore(a.candidate),
    );

    let progress = true;
    while (currentUnits < servings && progress) {
      progress = false;
      for (const entry of selectedEntries) {
        if (currentUnits >= servings) break;
        if (runningTotal + entry.candidate.dish.price <= budget) {
          entry.quantity += 1;
          runningTotal += entry.candidate.dish.price;
          currentUnits += 1;
          progress = true;
        }
      }
    }

    const evalRes = scoreComboSelection({
      selected,
      servings,
      budget,
      preferJain,
    });
    if (evalRes.score === -Infinity) continue;

    if (
      !best ||
      evalRes.score > best.score ||
      (evalRes.score === best.score && evalRes.total > best.total)
    ) {
      best = {
        items: [...selected.values()],
        total: evalRes.total,
        score: evalRes.score,
      };
    }
  }

  return best;
}

function validateComboInput(input: ComboRequest): {
  budget: number;
  servings: number;
} {
  if (!Number.isFinite(input.budget) || Math.floor(input.budget) < 1) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "Budget must be at least ₹1.",
    );
  }
  const budget = Math.floor(input.budget);
  const servings = input.servings ?? 1;
  if (!Number.isInteger(servings) || servings < 1 || servings > 6) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "Servings must be a whole number between 1 and 6.",
    );
  }
  if (
    input.min_spice !== undefined &&
    input.max_spice !== undefined &&
    input.min_spice > input.max_spice
  ) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "min_spice cannot exceed max_spice.",
    );
  }
  return { budget, servings };
}

function validateAlternativesInput(input: AlternativesRequest): void {
  if (
    input.max_price !== undefined &&
    (!Number.isFinite(input.max_price) || input.max_price <= 0)
  ) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "max_price must be a positive number.",
    );
  }
}

export function buildComboFromCandidates(params: {
  profile: UserGuardrailProfile;
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
  input: ComboRequest;
  enforceOpenHours?: boolean;
  now?: Date;
}): ComboResult {
  const { profile: baseProfile, restaurants: allRests, dishes: allDishes, input } = params;
  const profile = tightenProfile(baseProfile, {
    exclude_allergens: input.exclude_allergens,
    require_diet: input.require_diet,
  });
  const { budget, servings } = validateComboInput(input);

  const enforceOpenHours = params.enforceOpenHours ?? isEnforceOpenHoursEnabled();
  const now = params.now ?? new Date();
  const warnings = new Set<string>();
  addUnknownAllergenWarnings(profile, warnings);

  const cuisineFilter = normalizeCuisineInput(input.cuisine).toLowerCase();
  const queryTokens = tokenizeQuery(
    input.query,
    input.min_spice !== undefined || input.max_spice !== undefined,
  );
  const preferJain = Boolean(input.prefer_jain || profile.diet === "jain");

  const openCityRests = new Map<string, RestaurantRecord>();
  for (const r of allRests) {
    if (r.city.toLowerCase() !== profile.city.toLowerCase()) continue;
    const openState = evaluateRestaurantOpen({
      isOpenFlag: r.isOpen,
      openHours: r.openHours,
      enforceOpenHours,
      now,
    });
    if (!openState.open) continue;
    openCityRests.set(r.id, r);
  }

  let minSafePriceCity: number | null = null;
  let minSafePriceMatching: number | null = null;
  const candidatesByRest = new Map<string, DishCandidate[]>();

  for (const d of allDishes) {
    const rest = openCityRests.get(d.restaurantId);
    if (!rest) continue;

    const safety = checkDishSafety(profile, d, rest.cuisine);
    if (!safety.allowed) continue;

    if (minSafePriceCity === null || d.price < minSafePriceCity) {
      minSafePriceCity = d.price;
    }

    if (cuisineFilter && rest.cuisine.toLowerCase() !== cuisineFilter) {
      continue;
    }
    if (input.min_spice !== undefined && d.spiceLevel < input.min_spice) {
      continue;
    }
    if (input.max_spice !== undefined && d.spiceLevel > input.max_spice) {
      continue;
    }
    if (!matchesQueryTokens(queryTokens, d.name, rest.name, rest.cuisine)) {
      continue;
    }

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

    if (minSafePriceMatching === null || d.price < minSafePriceMatching) {
      minSafePriceMatching = d.price;
    }

    const list = candidatesByRest.get(rest.id) ?? [];
    list.push({ dish: d, eta, warnings: safety.warnings });
    candidatesByRest.set(rest.id, list);
  }

  let winner: {
    rest: RestaurantRecord;
    items: Array<{ candidate: DishCandidate; quantity: number }>;
    total: number;
    eta: number;
    overallScore: number;
  } | null = null;

  for (const [restId, candidates] of candidatesByRest.entries()) {
    const rest = openCityRests.get(restId);
    if (!rest) continue;

    const combo = buildBestRestaurantCombo({
      candidates,
      budget,
      servings,
      preferJain,
    });
    if (!combo) continue;

    const maxPrep = Math.max(
      ...combo.items.map((entry) => entry.candidate.dish.prepMinutes),
    );
    const eta = estimateEtaMinutes({
      maxPrepMinutes: maxPrep,
      userLat: profile.lat,
      userLng: profile.lng,
      restaurantLat: rest.lat,
      restaurantLng: rest.lng,
    });

    const overallScore = combo.score + rest.rating * 10 - eta * 0.05;
    if (
      !winner ||
      overallScore > winner.overallScore ||
      (overallScore === winner.overallScore &&
        (eta < winner.eta ||
          (eta === winner.eta && rest.id.localeCompare(winner.rest.id) < 0)))
    ) {
      winner = {
        rest,
        items: combo.items,
        total: combo.total,
        eta,
        overallScore,
      };
    }
  }

  if (!winner) {
    const hintPrice = minSafePriceMatching ?? minSafePriceCity;
    if (hintPrice !== null) {
      throw new CoreError(
        "NOT_FOUND",
        `No safe meal combo in ${profile.city} fits within ₹${budget}. Minimum safe dish price is ₹${hintPrice}.`,
        {
          hint: `Increase budget to at least ₹${hintPrice} or relax cuisine, spice, or ETA filters.`,
        },
      );
    }
    throw new CoreError(
      "NOT_FOUND",
      `No safe meal combo found in ${profile.city} matching your dietary and filter constraints.`,
      { hint: "Try relaxing your cuisine, query, spice, or ETA filters." },
    );
  }

  for (const entry of winner.items) {
    for (const w of entry.candidate.warnings) {
      warnings.add(w);
    }
  }

  const totalUnits = winner.items.reduce((sum, i) => sum + i.quantity, 0);
  if (totalUnits < servings) {
    warnings.add(
      `Budget (₹${budget}) covered ${totalUnits} portion(s) instead of ${servings} requested servings.`,
    );
  }

  const items: ComboItem[] = winner.items.map((entry) => ({
    dish: toPublicDish(entry.candidate.dish),
    quantity: entry.quantity,
    line_total: entry.candidate.dish.price * entry.quantity,
  }));

  return {
    restaurant: toPublicRestaurant(winner.rest, winner.eta),
    items,
    total: winner.total,
    budget,
    budget_remaining: budget - winner.total,
    servings,
    eta_minutes: winner.eta,
    warnings: [...warnings],
  };
}

function tokenOverlapScore(sourceName: string, candidateName: string): number {
  const srcTokens = new Set(
    sourceName
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3),
  );
  if (srcTokens.size === 0) return 0;
  let hits = 0;
  for (const tok of candidateName.toLowerCase().split(/[^a-z0-9]+/)) {
    if (srcTokens.has(tok)) hits += 1;
  }
  return hits;
}

export function rankAlternativesFromCandidates(params: {
  profile: UserGuardrailProfile;
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
  input: AlternativesRequest;
  enforceOpenHours?: boolean;
  now?: Date;
}): AlternativesResult {
  const { profile: baseProfile, restaurants: allRests, dishes: allDishes, input } = params;
  const profile = tightenProfile(baseProfile, {
    exclude_allergens: input.exclude_allergens,
    require_diet: input.require_diet,
  });
  const enforceOpenHours = params.enforceOpenHours ?? isEnforceOpenHoursEnabled();
  const now = params.now ?? new Date();
  const limit = Math.min(Math.max(input.limit ?? 8, 1), 20);
  const warnings = new Set<string>();
  addUnknownAllergenWarnings(profile, warnings);
  validateAlternativesInput(input);

  const restById = new Map<string, RestaurantRecord>(
    allRests.map((r) => [r.id, r]),
  );

  let sourceDish: DishRecord | null = null;
  let sourceRest: RestaurantRecord | null = null;
  let sourceResult: AlternativesResult["source_dish"] = null;
  let sourceRestaurantAvailable = false;

  if (input.dish_id?.trim()) {
    const targetId = input.dish_id.trim();
    sourceDish = allDishes.find((d) => d.id === targetId) ?? null;
    if (!sourceDish) {
      throw new CoreError("NOT_FOUND", `Dish "${targetId}" was not found.`);
    }
    sourceRest = restById.get(sourceDish.restaurantId) ?? null;
    if (!sourceRest) {
      throw new CoreError(
        "NOT_FOUND",
        `Restaurant for dish "${targetId}" was not found.`,
      );
    }

    const inCity =
      sourceRest.city.toLowerCase() === profile.city.toLowerCase();
    const openState = evaluateRestaurantOpen({
      isOpenFlag: sourceRest.isOpen,
      openHours: sourceRest.openHours,
      enforceOpenHours,
      now,
    });
    const evalRes = evaluateDishOrderability({
      profile,
      restaurant: sourceRest,
      dish: sourceDish,
      enforceOpenHours,
      now,
    });

    sourceResult = {
      ...toPublicDish(sourceDish),
      restaurant_name: sourceRest.name,
      ...(evalRes.safe ? {} : { blocked_reason: evalRes.reason }),
    };

    if (!inCity) {
      warnings.add(
        `Same-restaurant alternatives are unavailable because "${sourceRest.name}" is in ${sourceRest.city}, outside your city (${profile.city}).`,
      );
    } else if (!openState.open) {
      warnings.add(
        `Same-restaurant alternatives are unavailable because "${sourceRest.name}" is closed.`,
      );
    } else {
      sourceRestaurantAvailable = true;
    }
  }

  const cuisineFilter = normalizeCuisineInput(input.cuisine).toLowerCase();
  const queryTokens = tokenizeQuery(input.query, input.max_spice !== undefined);

  const scoreCandidate = (d: DishRecord, rest: RestaurantRecord, eta: number) => {
    let s = d.rating * 10 + rest.rating * 4 - eta * 0.08;
    if (sourceDish && sourceRest) {
      s += tokenOverlapScore(sourceDish.name, d.name) * 15;
      if (d.vegType === sourceDish.vegType) s += 4;
      if (rest.cuisine.toLowerCase() === sourceRest.cuisine.toLowerCase()) {
        s += 6;
      }
      const priceDiff = Math.abs(d.price - sourceDish.price);
      s -= Math.min(priceDiff / 50, 5);
    }
    return s;
  };

  const sameRestaurantRanked: Array<{
    item: AlternativesResult["same_restaurant"][number];
    score: number;
  }> = [];

  if (sourceDish && sourceRest && sourceRestaurantAvailable) {
    for (const d of allDishes) {
      if (d.restaurantId !== sourceRest.id || d.id === sourceDish.id) continue;
      if (input.max_price !== undefined && d.price > input.max_price) continue;
      if (input.max_spice !== undefined && d.spiceLevel > input.max_spice) {
        continue;
      }
      if (!matchesQueryTokens(queryTokens, d.name, sourceRest.name, sourceRest.cuisine)) {
        continue;
      }
      const safety = checkDishSafety(profile, d, sourceRest.cuisine);
      if (!safety.allowed) continue;

      const eta = estimateEtaMinutes({
        maxPrepMinutes: d.prepMinutes,
        userLat: profile.lat,
        userLng: profile.lng,
        restaurantLat: sourceRest.lat,
        restaurantLng: sourceRest.lng,
      });
      if (input.max_eta_minutes !== undefined && eta > input.max_eta_minutes) {
        continue;
      }

      sameRestaurantRanked.push({
        item: {
          ...toPublicDish(d),
          restaurant_name: sourceRest.name,
          eta_minutes: eta,
        },
        score: scoreCandidate(d, sourceRest, eta),
      });
    }
  }

  sameRestaurantRanked.sort(
    (a, b) =>
      b.score - a.score ||
      a.item.price - b.item.price ||
      a.item.id.localeCompare(b.item.id),
  );

  const cityWideRanked: Array<{
    item: AlternativesResult["city_wide"][number];
    score: number;
  }> = [];

  for (const d of allDishes) {
    if (sourceDish && d.id === sourceDish.id) continue;
    if (sourceRestaurantAvailable && sourceRest && d.restaurantId === sourceRest.id) {
      continue;
    }
    const rest = restById.get(d.restaurantId);
    if (!rest) continue;
    if (rest.city.toLowerCase() !== profile.city.toLowerCase()) continue;

    const openState = evaluateRestaurantOpen({
      isOpenFlag: rest.isOpen,
      openHours: rest.openHours,
      enforceOpenHours,
      now,
    });
    if (!openState.open) continue;

    if (cuisineFilter && rest.cuisine.toLowerCase() !== cuisineFilter) {
      continue;
    }
    if (input.max_price !== undefined && d.price > input.max_price) continue;
    if (input.max_spice !== undefined && d.spiceLevel > input.max_spice) {
      continue;
    }
    if (!matchesQueryTokens(queryTokens, d.name, rest.name, rest.cuisine)) {
      continue;
    }

    const safety = checkDishSafety(profile, d, rest.cuisine);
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

    cityWideRanked.push({
      item: {
        ...toPublicDish(d),
        restaurant_name: rest.name,
        cuisine: rest.cuisine,
        eta_minutes: eta,
        rating: d.rating,
      },
      score: scoreCandidate(d, rest, eta),
    });
  }

  cityWideRanked.sort(
    (a, b) =>
      b.score - a.score ||
      a.item.eta_minutes - b.item.eta_minutes ||
      a.item.price - b.item.price ||
      a.item.id.localeCompare(b.item.id),
  );

  return {
    source_dish: sourceResult,
    same_restaurant: sameRestaurantRanked.slice(0, limit).map((x) => x.item),
    city_wide: cityWideRanked.slice(0, limit).map((x) => x.item),
    warnings: [...warnings],
  };
}

function dedupeIds(ids?: string[]): string[] {
  if (!ids) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const t = raw.trim();
    if (t.length > 0 && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

export function computeCompareFromData(params: {
  profile: UserGuardrailProfile;
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
  input: CompareRequest;
  enforceOpenHours?: boolean;
  now?: Date;
}): CompareResult {
  const { profile, restaurants: allRests, dishes: allDishes, input } = params;
  const restaurantIds = dedupeIds(input.restaurant_ids);
  const dishIds = dedupeIds(input.dish_ids);

  if (restaurantIds.length > 4 || dishIds.length > 4) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "You can compare at most 4 restaurants and at most 4 dishes.",
    );
  }
  if (restaurantIds.length + dishIds.length < 2) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "Provide at least 2 total restaurant_ids or dish_ids to compare.",
    );
  }

  const enforceOpenHours = params.enforceOpenHours ?? isEnforceOpenHoursEnabled();
  const now = params.now ?? new Date();
  const warnings = new Set<string>();
  addUnknownAllergenWarnings(profile, warnings);

  const restById = new Map<string, RestaurantRecord>(
    allRests.map((r) => [r.id, r]),
  );
  const dishById = new Map<string, DishRecord>(allDishes.map((d) => [d.id, d]));
  const dishesByRestId = new Map<string, DishRecord[]>();
  for (const d of allDishes) {
    const list = dishesByRestId.get(d.restaurantId) ?? [];
    list.push(d);
    dishesByRestId.set(d.restaurantId, list);
  }

  const comparedRestaurants: CompareResult["restaurants"] = [];
  for (const rid of restaurantIds) {
    const rest = restById.get(rid);
    if (!rest) {
      warnings.add(`Restaurant "${rid}" was not found.`);
      continue;
    }

    const restDishes = dishesByRestId.get(rest.id) ?? [];
    const inCity = rest.city.toLowerCase() === profile.city.toLowerCase();
    const openState = evaluateRestaurantOpen({
      isOpenFlag: rest.isOpen,
      openHours: rest.openHours,
      enforceOpenHours,
      now,
    });
    const orderable = inCity && openState.open;

    if (!inCity) {
      warnings.add(
        `Restaurant "${rest.name}" is in ${rest.city}, outside your city (${profile.city}); all dishes marked blocked.`,
      );
    } else if (!openState.open) {
      warnings.add(
        `Restaurant "${rest.name}" is closed (${openState.reason}); all dishes marked blocked.`,
      );
    }

    let safeCount = 0;
    let blockedCount = 0;
    let minSafePrice: number | null = null;
    let sumSafePrice = 0;
    let minSpice: number | null = null;
    let maxSpice: number | null = null;

    if (!orderable) {
      blockedCount = restDishes.length;
    } else {
      for (const d of restDishes) {
        const safety = checkDishSafety(profile, d, rest.cuisine);
        if (safety.allowed) {
          safeCount += 1;
          sumSafePrice += d.price;
          if (minSafePrice === null || d.price < minSafePrice) {
            minSafePrice = d.price;
          }
          if (minSpice === null || d.spiceLevel < minSpice) {
            minSpice = d.spiceLevel;
          }
          if (maxSpice === null || d.spiceLevel > maxSpice) {
            maxSpice = d.spiceLevel;
          }
        } else {
          blockedCount += 1;
        }
      }
    }

    const eta = estimateEtaMinutes({
      maxPrepMinutes: 20,
      userLat: profile.lat,
      userLng: profile.lng,
      restaurantLat: rest.lat,
      restaurantLng: rest.lng,
    });

    comparedRestaurants.push({
      ...toPublicRestaurant(rest, eta),
      safe_dish_count: safeCount,
      blocked_dish_count: blockedCount,
      min_safe_price: minSafePrice,
      avg_safe_price: safeCount > 0 ? Math.round(sumSafePrice / safeCount) : null,
      spice_range:
        minSpice !== null && maxSpice !== null ? [minSpice, maxSpice] : null,
    });
  }

  const comparedDishes: CompareResult["dishes"] = [];
  for (const did of dishIds) {
    const dish = dishById.get(did);
    if (!dish) {
      warnings.add(`Dish "${did}" was not found.`);
      continue;
    }
    const rest = restById.get(dish.restaurantId);
    if (!rest) {
      warnings.add(`Restaurant for dish "${did}" was not found.`);
      continue;
    }

    const eta = estimateEtaMinutes({
      maxPrepMinutes: dish.prepMinutes,
      userLat: profile.lat,
      userLng: profile.lng,
      restaurantLat: rest.lat,
      restaurantLng: rest.lng,
    });

    const evalRes = evaluateDishOrderability({
      profile,
      restaurant: rest,
      dish,
      enforceOpenHours,
      now,
    });

    comparedDishes.push({
      ...toPublicDish(dish),
      restaurant_name: rest.name,
      cuisine: rest.cuisine,
      eta_minutes: eta,
      safe: evalRes.safe,
      ...(evalRes.safe ? {} : { block_reason: evalRes.reason }),
    });
  }

  if (comparedRestaurants.length === 0 && comparedDishes.length === 0) {
    throw new CoreError(
      "NOT_FOUND",
      "None of the requested restaurant or dish IDs were found.",
    );
  }

  const mode: "restaurants" | "dishes" =
    dishIds.length > 0 && restaurantIds.length === 0
      ? "dishes"
      : dishIds.length > restaurantIds.length
        ? "dishes"
        : "restaurants";

  return {
    mode,
    restaurants: comparedRestaurants,
    dishes: comparedDishes,
    warnings: [...warnings],
  };
}

export function computeCityInsightsFromData(params: {
  profile: UserGuardrailProfile;
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
  enforceOpenHours?: boolean;
  now?: Date;
}): CityInsightsResult {
  const { profile, restaurants: allRests, dishes: allDishes } = params;
  const enforceOpenHours = params.enforceOpenHours ?? isEnforceOpenHoursEnabled();
  const now = params.now ?? new Date();
  const warnings = new Set<string>();
  addUnknownAllergenWarnings(profile, warnings);

  const cityRests = allRests.filter(
    (r) => r.city.toLowerCase() === profile.city.toLowerCase(),
  );
  const dishesByRest = new Map<string, DishRecord[]>();
  for (const d of allDishes) {
    const list = dishesByRest.get(d.restaurantId) ?? [];
    list.push(d);
    dishesByRest.set(d.restaurantId, list);
  }

  let openCount = 0;
  let closedCount = 0;
  let totalDishes = 0;
  let safeDishes = 0;
  let minPrice: number | null = null;
  let maxPrice: number | null = null;
  let sumPrice = 0;
  let fastestEta: number | null = null;
  let fastestAnyOpenEta: number | null = null;

  const cuisineMap = new Map<
    string,
    { open_restaurants: number; safe_dishes: number; min_price: number | null }
  >();
  const topCandidates: Array<{
    rest: PublicRestaurant;
    safeCount: number;
    eta: number;
  }> = [];

  for (const rest of cityRests) {
    const restDishes = dishesByRest.get(rest.id) ?? [];
    totalDishes += restDishes.length;

    const openState = evaluateRestaurantOpen({
      isOpenFlag: rest.isOpen,
      openHours: rest.openHours,
      enforceOpenHours,
      now,
    });

    if (!openState.open) {
      closedCount += 1;
      continue;
    }

    openCount += 1;

    const safeForRest = restDishes.filter(
      (d) => checkDishSafety(profile, d, rest.cuisine).allowed,
    );
    safeDishes += safeForRest.length;

    const minPrep =
      safeForRest.length > 0
        ? Math.min(...safeForRest.map((d) => d.prepMinutes))
        : 20;
    const eta = estimateEtaMinutes({
      maxPrepMinutes: minPrep,
      userLat: profile.lat,
      userLng: profile.lng,
      restaurantLat: rest.lat,
      restaurantLng: rest.lng,
    });

    if (fastestAnyOpenEta === null || eta < fastestAnyOpenEta) {
      fastestAnyOpenEta = eta;
    }
    if (safeForRest.length > 0 && (fastestEta === null || eta < fastestEta)) {
      fastestEta = eta;
    }

    const cuisineEntry = cuisineMap.get(rest.cuisine) ?? {
      open_restaurants: 0,
      safe_dishes: 0,
      min_price: null,
    };
    cuisineEntry.open_restaurants += 1;
    cuisineEntry.safe_dishes += safeForRest.length;

    for (const d of safeForRest) {
      sumPrice += d.price;
      if (minPrice === null || d.price < minPrice) minPrice = d.price;
      if (maxPrice === null || d.price > maxPrice) maxPrice = d.price;
      if (
        cuisineEntry.min_price === null ||
        d.price < cuisineEntry.min_price
      ) {
        cuisineEntry.min_price = d.price;
      }
    }
    cuisineMap.set(rest.cuisine, cuisineEntry);

    topCandidates.push({
      rest: toPublicRestaurant(rest, eta),
      safeCount: safeForRest.length,
      eta,
    });
  }

  const cuisines = [...cuisineMap.entries()]
    .map(([cuisine, stats]) => ({
      cuisine,
      open_restaurants: stats.open_restaurants,
      safe_dishes: stats.safe_dishes,
      min_price: stats.min_price,
    }))
    .sort(
      (a, b) =>
        b.safe_dishes - a.safe_dishes ||
        b.open_restaurants - a.open_restaurants ||
        a.cuisine.localeCompare(b.cuisine),
    );

  topCandidates.sort(
    (a, b) =>
      Number(b.safeCount > 0) - Number(a.safeCount > 0) ||
      b.rest.rating - a.rest.rating ||
      a.eta - b.eta ||
      a.rest.id.localeCompare(b.rest.id),
  );

  if (openCount === 0) {
    warnings.add(`No restaurants are currently open in ${profile.city}.`);
  } else if (safeDishes === 0) {
    warnings.add(
      `No dishes in open ${profile.city} restaurants match your current dietary and allergen profile.`,
    );
  }

  return {
    city: profile.city,
    open_restaurants: openCount,
    closed_restaurants: closedCount,
    total_dishes: totalDishes,
    safe_dishes: safeDishes,
    cuisines,
    price_stats: {
      min: minPrice,
      avg: safeDishes > 0 ? Math.round(sumPrice / safeDishes) : null,
      max: maxPrice,
    },
    fastest_eta_minutes: fastestEta ?? fastestAnyOpenEta,
    top_restaurants: topCandidates
      .filter((c) => c.safeCount > 0)
      .slice(0, 5)
      .map((c) => c.rest),
    warnings: [...warnings],
  };
}

function mapDishRows(
  rows: Array<{
    id: string;
    restaurantId: string;
    name: string;
    vegType: string;
    jainFriendly: boolean;
    spiceLevel: number;
    allergens: string[];
    price: number;
    prepMinutes: number;
    rating: number;
  }>,
): DishRecord[] {
  return rows.map((d) => ({
    ...d,
    vegType: d.vegType as VegType,
  }));
}

async function loadCityRestaurantsAndDishes(
  db: DbClient,
  city: string,
): Promise<{ restaurants: RestaurantRecord[]; dishes: DishRecord[] }> {
  const cityRestaurants = await db
    .select(restaurantPublicCols)
    .from(restaurants)
    .where(sql`lower(${restaurants.city}) = lower(${city})`)
    .orderBy(sql`${restaurants.rating} DESC`, asc(restaurants.id));

  if (cityRestaurants.length === 0) {
    return { restaurants: [], dishes: [] };
  }

  const restIds = cityRestaurants.map((r) => r.id);
  const cityDishes = await db
    .select(dishPublicCols)
    .from(dishes)
    .where(inArray(dishes.restaurantId, restIds))
    .orderBy(sql`${dishes.rating} DESC`, asc(dishes.price), asc(dishes.id));

  return {
    restaurants: cityRestaurants,
    dishes: mapDishRows(cityDishes),
  };
}

export async function curateMealCombo(
  db: DbClient,
  userId: string,
  input: ComboRequest,
): Promise<ComboResult> {
  const baseProfile = await getProfileByUserId(db, userId);
  const profile = tightenProfile(baseProfile, {
    exclude_allergens: input.exclude_allergens,
    require_diet: input.require_diet,
  });
  validateComboInput(input);
  const { restaurants: cityRests, dishes: cityDishes } =
    await loadCityRestaurantsAndDishes(db, profile.city);

  return buildComboFromCandidates({
    profile,
    restaurants: cityRests,
    dishes: cityDishes,
    input,
  });
}

export async function findSafeAlternatives(
  db: DbClient,
  userId: string,
  input: AlternativesRequest,
): Promise<AlternativesResult> {
  const baseProfile = await getProfileByUserId(db, userId);
  const profile = tightenProfile(baseProfile, {
    exclude_allergens: input.exclude_allergens,
    require_diet: input.require_diet,
  });
  validateAlternativesInput(input);
  const { restaurants: cityRests, dishes: cityDishes } =
    await loadCityRestaurantsAndDishes(db, profile.city);

  const restMap = new Map<string, RestaurantRecord>(
    cityRests.map((r) => [r.id, r]),
  );
  const dishMap = new Map<string, DishRecord>(cityDishes.map((d) => [d.id, d]));

  if (input.dish_id?.trim()) {
    const targetId = input.dish_id.trim();
    if (!dishMap.has(targetId)) {
      const [extDish] = await db
        .select(dishPublicCols)
        .from(dishes)
        .where(eq(dishes.id, targetId));

      if (extDish) {
        dishMap.set(extDish.id, {
          ...extDish,
          vegType: extDish.vegType as VegType,
        });
        if (!restMap.has(extDish.restaurantId)) {
          const [extRest] = await db
            .select(restaurantPublicCols)
            .from(restaurants)
            .where(eq(restaurants.id, extDish.restaurantId));
          if (extRest) {
            restMap.set(extRest.id, extRest);
          }
        }
      }
    }
  }

  return rankAlternativesFromCandidates({
    profile,
    restaurants: [...restMap.values()],
    dishes: [...dishMap.values()],
    input,
  });
}

export async function compareOptions(
  db: DbClient,
  userId: string,
  input: CompareRequest,
): Promise<CompareResult> {
  const profile = await getProfileByUserId(db, userId);
  const restaurantIds = dedupeIds(input.restaurant_ids);
  const dishIds = dedupeIds(input.dish_ids);

  if (restaurantIds.length > 4 || dishIds.length > 4) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "You can compare at most 4 restaurants and at most 4 dishes.",
    );
  }
  if (restaurantIds.length + dishIds.length < 2) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "Provide at least 2 total restaurant_ids or dish_ids to compare.",
    );
  }

  const dishRows =
    dishIds.length > 0
      ? await db
          .select(dishPublicCols)
          .from(dishes)
          .where(inArray(dishes.id, dishIds))
      : [];

  const neededRestIds = new Set<string>(restaurantIds);
  for (const d of dishRows) {
    neededRestIds.add(d.restaurantId);
  }

  const restRows =
    neededRestIds.size > 0
      ? await db
          .select(restaurantPublicCols)
          .from(restaurants)
          .where(inArray(restaurants.id, [...neededRestIds]))
      : [];

  const restDishRows =
    restaurantIds.length > 0
      ? await db
          .select(dishPublicCols)
          .from(dishes)
          .where(inArray(dishes.restaurantId, restaurantIds))
      : [];

  const mergedDishes = new Map<string, DishRecord>();
  for (const d of mapDishRows([...dishRows, ...restDishRows])) {
    mergedDishes.set(d.id, d);
  }

  return computeCompareFromData({
    profile,
    restaurants: restRows,
    dishes: [...mergedDishes.values()],
    input,
  });
}

export async function getCityFoodInsights(
  db: DbClient,
  userId: string,
): Promise<CityInsightsResult> {
  const profile = await getProfileByUserId(db, userId);
  const { restaurants: cityRests, dishes: cityDishes } =
    await loadCityRestaurantsAndDishes(db, profile.city);

  return computeCityInsightsFromData({
    profile,
    restaurants: cityRests,
    dishes: cityDishes,
  });
}

export interface SafetyMatrixCartItem {
  dish: DishRecord;
  quantity: number;
}

export interface SafetyMatrixResult {
  constraints: {
    city: string;
    diet: Diet;
    allergens: string[];
    known_allergens: string[];
    unknown_fail_closed_allergens: string[];
    default_budget: number;
  };
  city_coverage: {
    open_restaurants: number;
    closed_restaurants: number;
    total_dishes: number;
    safe_dishes: number;
    blocked_by_diet: number;
    blocked_by_allergen: number;
  };
  cart: {
    items_count: number;
    total: number;
    all_safe: boolean;
    max_spice_in_cart: number | null;
    allergens_present: string[];
    budget_utilization_pct: number;
    warnings: string[];
  };
}

export interface DietaryPreviewInput {
  city?: string;
  diet?: Diet;
  allergens?: string[];
}

export interface DietaryImpactSnapshot {
  city: string;
  diet: Diet;
  allergens: string[];
  open_restaurants: number;
  closed_restaurants: number;
  total_dishes: number;
  safe_dishes: number;
  blocked_by_diet: number;
  blocked_by_allergen: number;
  cuisines: number;
}

export interface DietaryCartConflict {
  dish_id: string;
  dish_name: string;
  restaurant_name: string;
  reason: string;
}

export interface DietaryImpactResult {
  current: DietaryImpactSnapshot;
  projected: DietaryImpactSnapshot;
  delta: {
    open_restaurants: number;
    safe_dishes: number;
    blocked_by_diet: number;
    blocked_by_allergen: number;
    cuisines: number;
  };
  cart_conflicts: DietaryCartConflict[];
  warnings: string[];
}

function evaluateCityCoverageForProfile(params: {
  profile: UserGuardrailProfile;
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
  enforceOpenHours: boolean;
  now: Date;
}): DietaryImpactSnapshot {
  const { profile, restaurants: allRests, dishes: allDishes, enforceOpenHours, now } =
    params;

  const cityRests = allRests.filter(
    (r) => r.city.toLowerCase() === profile.city.toLowerCase(),
  );
  const dishesByRest = new Map<string, DishRecord[]>();
  for (const d of allDishes) {
    const list = dishesByRest.get(d.restaurantId) ?? [];
    list.push(d);
    dishesByRest.set(d.restaurantId, list);
  }

  let openRestaurants = 0;
  let closedRestaurants = 0;
  let totalDishes = 0;
  let safeDishes = 0;
  let blockedByDiet = 0;
  let blockedByAllergen = 0;
  const safeCuisines = new Set<string>();

  for (const rest of cityRests) {
    const restDishes = dishesByRest.get(rest.id) ?? [];
    totalDishes += restDishes.length;

    const openState = evaluateRestaurantOpen({
      isOpenFlag: rest.isOpen,
      openHours: rest.openHours,
      enforceOpenHours,
      now,
    });
    if (!openState.open) {
      closedRestaurants += 1;
      continue;
    }

    openRestaurants += 1;
    let restHasSafeDish = false;

    for (const dish of restDishes) {
      const dietCheck = checkDietForDish(profile.diet, dish);
      if (!dietCheck.allowed) {
        blockedByDiet += 1;
        continue;
      }
      const allergenCheck = checkAllergensForDish(
        profile.allergens,
        dish,
        rest.cuisine,
      );
      if (!allergenCheck.allowed) {
        blockedByAllergen += 1;
        continue;
      }
      safeDishes += 1;
      restHasSafeDish = true;
    }

    if (restHasSafeDish) {
      safeCuisines.add(rest.cuisine);
    }
  }

  return {
    city: profile.city,
    diet: profile.diet,
    allergens: normalizeAllergens(profile.allergens),
    open_restaurants: openRestaurants,
    closed_restaurants: closedRestaurants,
    total_dishes: totalDishes,
    safe_dishes: safeDishes,
    blocked_by_diet: blockedByDiet,
    blocked_by_allergen: blockedByAllergen,
    cuisines: safeCuisines.size,
  };
}

export function computeSafetyMatrix(params: {
  profile: UserGuardrailProfile;
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
  cartRestaurant: RestaurantRecord | null;
  cartItems: SafetyMatrixCartItem[];
  enforceOpenHours?: boolean;
  now?: Date;
}): SafetyMatrixResult {
  const {
    profile,
    restaurants: allRests,
    dishes: allDishes,
    cartRestaurant,
    cartItems: currentCartItems,
  } = params;
  const enforceOpenHours = params.enforceOpenHours ?? isEnforceOpenHoursEnabled();
  const now = params.now ?? new Date();

  const normalizedAllergens = normalizeAllergens(profile.allergens);
  const knownAllergens = normalizedAllergens.filter((a) => isKnownAllergen(a));
  const unknownAllergens = getUnknownAllergens(normalizedAllergens);

  const coverage = evaluateCityCoverageForProfile({
    profile,
    restaurants: allRests,
    dishes: allDishes,
    enforceOpenHours,
    now,
  });

  const cartWarnings = new Set<string>();
  let itemsCount = 0;
  let total = 0;
  let allSafe = true;
  let maxSpiceInCart: number | null = null;
  const rawCartAllergens: string[] = [];

  if (currentCartItems.length > 0 && !cartRestaurant) {
    allSafe = false;
    cartWarnings.add("Restaurant for items in your cart was not found.");
  }

  for (const entry of currentCartItems) {
    itemsCount += entry.quantity;
    total += entry.dish.price * entry.quantity;
    if (maxSpiceInCart === null || entry.dish.spiceLevel > maxSpiceInCart) {
      maxSpiceInCart = entry.dish.spiceLevel;
    }
    rawCartAllergens.push(...entry.dish.allergens);

    if (cartRestaurant) {
      const check = evaluateDishOrderability({
        profile,
        restaurant: cartRestaurant,
        dish: entry.dish,
        enforceOpenHours,
        now,
      });
      if (!check.safe) {
        allSafe = false;
        if (check.reason) cartWarnings.add(check.reason);
      }
      for (const w of check.warnings) {
        cartWarnings.add(w);
      }
    }
  }

  if (currentCartItems.length > 0) {
    for (const unknown of unknownAllergens) {
      cartWarnings.add(
        `Allergen "${unknown}" is not tagged in the dataset; matching names/cuisines are blocked conservatively.`,
      );
    }
    if (total > profile.defaultBudget) {
      cartWarnings.add(
        `Cart total (₹${total}) exceeds your default budget (₹${profile.defaultBudget}).`,
      );
    }
    const threshold = getHighValueThreshold();
    if (total > threshold) {
      cartWarnings.add(
        `High-value order: total (₹${total}) exceeds ₹${threshold} and requires extra confirmation.`,
      );
    }
  }

  const budgetUtilizationPct =
    profile.defaultBudget > 0 && total > 0
      ? Math.round((total / profile.defaultBudget) * 100)
      : 0;

  return {
    constraints: {
      city: profile.city,
      diet: profile.diet,
      allergens: normalizedAllergens,
      known_allergens: knownAllergens,
      unknown_fail_closed_allergens: unknownAllergens,
      default_budget: profile.defaultBudget,
    },
    city_coverage: {
      open_restaurants: coverage.open_restaurants,
      closed_restaurants: coverage.closed_restaurants,
      total_dishes: coverage.total_dishes,
      safe_dishes: coverage.safe_dishes,
      blocked_by_diet: coverage.blocked_by_diet,
      blocked_by_allergen: coverage.blocked_by_allergen,
    },
    cart: {
      items_count: itemsCount,
      total,
      all_safe: allSafe,
      max_spice_in_cart: maxSpiceInCart,
      allergens_present: normalizeAllergens(rawCartAllergens),
      budget_utilization_pct: budgetUtilizationPct,
      warnings: [...cartWarnings],
    },
  };
}

function normalizeDietaryPreviewInput(
  profile: UserGuardrailProfile,
  input: DietaryPreviewInput,
): UserGuardrailProfile {
  let nextCity = profile.city;
  let nextLat = profile.lat;
  let nextLng = profile.lng;
  let nextAddress = profile.address;

  if (input.city !== undefined) {
    const trimmedCity = input.city.trim();
    const matchedCity = CITIES.find(
      (c) => c.toLowerCase() === trimmedCity.toLowerCase(),
    );
    if (!matchedCity) {
      throw new CoreError(
        "VALIDATION_ERROR",
        `Unsupported city "${input.city}". Choose one of: ${CITIES.join(", ")}.`,
      );
    }
    nextCity = matchedCity;
    if (matchedCity.toLowerCase() !== profile.city.toLowerCase()) {
      const defaults = getDefaultAddressForCity(matchedCity);
      nextLat = defaults.lat;
      nextLng = defaults.lng;
      nextAddress = defaults.address;
    }
  }

  let nextDiet = profile.diet;
  if (input.diet !== undefined) {
    const normalizedDiet = String(input.diet).trim().toLowerCase();
    const matchedDiet = DIETS.find((d) => d === normalizedDiet);
    if (!matchedDiet) {
      throw new CoreError(
        "VALIDATION_ERROR",
        `Unsupported diet "${input.diet}". Choose one of: ${DIETS.join(", ")}.`,
      );
    }
    nextDiet = matchedDiet;
  }

  const nextAllergens =
    input.allergens !== undefined
      ? normalizeAllergens(input.allergens)
      : normalizeAllergens(profile.allergens);

  return {
    ...profile,
    city: nextCity,
    address: nextAddress,
    lat: nextLat,
    lng: nextLng,
    diet: nextDiet,
    allergens: nextAllergens,
  };
}

export function computeDietaryImpact(params: {
  profile: UserGuardrailProfile;
  input: DietaryPreviewInput;
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
  cartRestaurant: RestaurantRecord | null;
  cartItems: SafetyMatrixCartItem[];
  enforceOpenHours?: boolean;
  now?: Date;
}): DietaryImpactResult {
  const {
    profile,
    input,
    restaurants: allRests,
    dishes: allDishes,
    cartRestaurant,
    cartItems: currentCartItems,
  } = params;
  const enforceOpenHours = params.enforceOpenHours ?? isEnforceOpenHoursEnabled();
  const now = params.now ?? new Date();

  const projectedProfile = normalizeDietaryPreviewInput(profile, input);

  const current = evaluateCityCoverageForProfile({
    profile,
    restaurants: allRests,
    dishes: allDishes,
    enforceOpenHours,
    now,
  });

  const projected = evaluateCityCoverageForProfile({
    profile: projectedProfile,
    restaurants: allRests,
    dishes: allDishes,
    enforceOpenHours,
    now,
  });

  const warnings = new Set<string>();
  addUnknownAllergenWarnings(projectedProfile, warnings);

  const cartConflicts: DietaryCartConflict[] = [];
  if (currentCartItems.length > 0 && cartRestaurant) {
    for (const entry of currentCartItems) {
      const check = evaluateDishOrderability({
        profile: projectedProfile,
        restaurant: cartRestaurant,
        dish: entry.dish,
        enforceOpenHours,
        now,
      });
      if (!check.safe) {
        cartConflicts.push({
          dish_id: entry.dish.id,
          dish_name: entry.dish.name,
          restaurant_name: cartRestaurant.name,
          reason:
            check.reason ??
            "Blocked under projected dietary and allergen constraints.",
        });
      }
    }
  }

  if (cartConflicts.length > 0) {
    warnings.add(
      `${cartConflicts.length} item(s) in your current cart would be blocked under these settings.`,
    );
  }
  if (projected.open_restaurants === 0) {
    warnings.add(`No restaurants are currently open in ${projected.city}.`);
  } else if (projected.safe_dishes === 0) {
    warnings.add(
      `No dishes in open ${projected.city} restaurants match the projected dietary and allergen settings.`,
    );
  }

  return {
    current,
    projected,
    delta: {
      open_restaurants: projected.open_restaurants - current.open_restaurants,
      safe_dishes: projected.safe_dishes - current.safe_dishes,
      blocked_by_diet: projected.blocked_by_diet - current.blocked_by_diet,
      blocked_by_allergen:
        projected.blocked_by_allergen - current.blocked_by_allergen,
      cuisines: projected.cuisines - current.cuisines,
    },
    cart_conflicts: cartConflicts,
    warnings: [...warnings],
  };
}

async function loadUserCartForAudit(
  db: DbClient,
  userId: string,
): Promise<{
  cartRestaurant: RestaurantRecord | null;
  cartItems: SafetyMatrixCartItem[];
}> {
  const [cart] = await db
    .select({
      userId: carts.userId,
      restaurantId: carts.restaurantId,
    })
    .from(carts)
    .where(eq(carts.userId, userId));

  if (!cart || !cart.restaurantId) {
    return { cartRestaurant: null, cartItems: [] };
  }

  const [cartRest] = await db
    .select(restaurantPublicCols)
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId));

  const rows = await db
    .select({
      quantity: cartItems.quantity,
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
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.userId, userId))
    .orderBy(asc(cartItems.addedAt), asc(cartItems.dishId));

  if (rows.length === 0) {
    return { cartRestaurant: null, cartItems: [] };
  }

  return {
    cartRestaurant: cartRest ?? null,
    cartItems: rows.map((r) => ({
      quantity: r.quantity,
      dish: {
        id: r.id,
        restaurantId: r.restaurantId,
        name: r.name,
        vegType: r.vegType as VegType,
        jainFriendly: r.jainFriendly,
        spiceLevel: r.spiceLevel,
        allergens: [...r.allergens],
        price: r.price,
        prepMinutes: r.prepMinutes,
        rating: r.rating,
      },
    })),
  };
}

export async function getSafetyMatrix(
  db: DbClient,
  userId: string,
): Promise<SafetyMatrixResult> {
  const profile = await getProfileByUserId(db, userId);
  const [{ restaurants: cityRests, dishes: cityDishes }, cartData] =
    await Promise.all([
      loadCityRestaurantsAndDishes(db, profile.city),
      loadUserCartForAudit(db, userId),
    ]);

  return computeSafetyMatrix({
    profile,
    restaurants: cityRests,
    dishes: cityDishes,
    cartRestaurant: cartData.cartRestaurant,
    cartItems: cartData.cartItems,
  });
}

export async function previewDietaryImpact(
  db: DbClient,
  userId: string,
  input: DietaryPreviewInput,
): Promise<DietaryImpactResult> {
  const profile = await getProfileByUserId(db, userId);
  const projectedProfile = normalizeDietaryPreviewInput(profile, input);

  const sameCity =
    projectedProfile.city.toLowerCase() === profile.city.toLowerCase();

  const [currentData, projectedData, cartData] = await Promise.all([
    loadCityRestaurantsAndDishes(db, profile.city),
    sameCity
      ? Promise.resolve(null)
      : loadCityRestaurantsAndDishes(db, projectedProfile.city),
    loadUserCartForAudit(db, userId),
  ]);

  const restMap = new Map<string, RestaurantRecord>();
  for (const r of currentData.restaurants) restMap.set(r.id, r);
  if (projectedData) {
    for (const r of projectedData.restaurants) restMap.set(r.id, r);
  }

  const dishMap = new Map<string, DishRecord>();
  for (const d of currentData.dishes) dishMap.set(d.id, d);
  if (projectedData) {
    for (const d of projectedData.dishes) dishMap.set(d.id, d);
  }

  return computeDietaryImpact({
    profile,
    input,
    restaurants: [...restMap.values()],
    dishes: [...dishMap.values()],
    cartRestaurant: cartData.cartRestaurant,
    cartItems: cartData.cartItems,
  });
}
