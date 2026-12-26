import { asc, eq, inArray, sql } from "drizzle-orm";
import type { DbClient } from "../db";
import { dishes, restaurants } from "../db/schema";
import { isEnforceOpenHoursEnabled, type VegType } from "./constants";
import { CoreError } from "./errors";
import { estimateEtaMinutes } from "./geo";
import {
  checkDishSafety,
  getUnknownAllergens,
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

export interface ComboRequest {
  budget: number;
  servings?: number;
  cuisine?: string;
  query?: string;
  max_spice?: number;
  min_spice?: number;
  max_eta_minutes?: number;
  prefer_jain?: boolean;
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

function tokenizeQuery(query?: string): string[] {
  const trimmed = query?.trim().toLowerCase() ?? "";
  if (!trimmed) return [];
  return trimmed
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 1);
}

function matchesQueryTokens(
  tokens: string[],
  dishName: string,
  restaurantName: string,
  cuisine: string,
): boolean {
  if (tokens.length === 0) return true;
  const hay = `${dishName} ${restaurantName} ${cuisine}`.toLowerCase();
  return tokens.every((tok) => hay.includes(tok));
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
  const { profile, restaurants: allRests, dishes: allDishes, input } = params;
  const { budget, servings } = validateComboInput(input);

  const enforceOpenHours = params.enforceOpenHours ?? isEnforceOpenHoursEnabled();
  const now = params.now ?? new Date();
  const warnings = new Set<string>();
  addUnknownAllergenWarnings(profile, warnings);

  const cuisineFilter = input.cuisine?.trim().toLowerCase() ?? "";
  const queryTokens = tokenizeQuery(input.query);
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
  const { profile, restaurants: allRests, dishes: allDishes, input } = params;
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

  const cuisineFilter = input.cuisine?.trim().toLowerCase() ?? "";
  const queryTokens = tokenizeQuery(input.query);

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
  const profile = await getProfileByUserId(db, userId);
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
  const profile = await getProfileByUserId(db, userId);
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
