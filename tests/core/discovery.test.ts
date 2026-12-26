import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildComboFromCandidates,
  compareOptions,
  computeCityInsightsFromData,
  computeCompareFromData,
  computeDietaryImpact,
  computeSafetyMatrix,
  curateMealCombo,
  findSafeAlternatives,
  getCityFoodInsights,
  getSafetyMatrix,
  previewDietaryImpact,
  rankAlternativesFromCandidates,
} from "@/core/discovery";
import {
  cartItems,
  carts,
  dishes as dishesTable,
  profiles as profilesTable,
  restaurants as restaurantsTable,
} from "@/db/schema";
import { CoreError } from "@/core/errors";
import type {
  DishRecord,
  RestaurantRecord,
  UserGuardrailProfile,
} from "@/core/guardrails";
import type { DbClient } from "@/db";

interface RawRestaurant extends RestaurantRecord {
  description: string;
}

const dataDir = path.resolve(process.cwd(), "data", "twiggy_genie_v1");
const rawRestaurants = JSON.parse(
  fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8"),
) as Array<{
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}>;
const rawDishes = JSON.parse(
  fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8"),
) as Array<{
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}>;

// Strip description to match RestaurantRecord projection
const restaurants: RestaurantRecord[] = rawRestaurants.map((r) => ({
  id: r.id,
  name: r.name,
  city: r.city,
  cuisine: r.cuisine,
  lat: r.lat,
  lng: r.lng,
  rating: r.rating,
  openHours: r.open_hours,
  isOpen: r.is_open,
  priceBand: r.price_band,
}));

const rawRestaurantsWithDesc: RawRestaurant[] = rawRestaurants.map((r) => ({
  id: r.id,
  name: r.name,
  city: r.city,
  cuisine: r.cuisine,
  description: r.description,
  lat: r.lat,
  lng: r.lng,
  rating: r.rating,
  openHours: r.open_hours,
  isOpen: r.is_open,
  priceBand: r.price_band,
}));

const dishes: DishRecord[] = rawDishes.map((d) => ({
  id: d.id,
  restaurantId: d.restaurant_id,
  name: d.name,
  vegType: d.veg_type,
  jainFriendly: d.jain_friendly,
  spiceLevel: d.spice_level,
  allergens: d.allergens,
  price: d.price,
  prepMinutes: d.prep_minutes,
  rating: d.rating,
}));

const restById = new Map(restaurants.map((r) => [r.id, r]));
const dishById = new Map(dishes.map((d) => [d.id, d]));

function makeProfile(
  overrides?: Partial<UserGuardrailProfile>,
): UserGuardrailProfile {
  return {
    userId: "00000000-0000-0000-0000-000000000001",
    city: "Bengaluru",
    address: "Bengaluru Central (default)",
    lat: 12.9716,
    lng: 77.5946,
    diet: "nonveg",
    allergens: [],
    defaultBudget: 500,
    ...overrides,
  };
}

function assertNoDescriptionAnywhere(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) assertNoDescriptionAnywhere(item);
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    expect(k).not.toBe("description");
    assertNoDescriptionAnywhere(v);
  }
}

describe("curateMealCombo / buildComboFromCandidates", () => {
  it("validates budget and servings strictly", () => {
    const profile = makeProfile();
    for (const badBudget of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        buildComboFromCandidates({
          profile,
          restaurants,
          dishes,
          input: { budget: badBudget },
        }),
      ).toThrowError(CoreError);
      try {
        buildComboFromCandidates({
          profile,
          restaurants,
          dishes,
          input: { budget: badBudget },
        });
      } catch (e) {
        expect((e as CoreError).code).toBe("VALIDATION_ERROR");
      }
    }

    for (const badServings of [0, -1, 7, 1.5]) {
      try {
        buildComboFromCandidates({
          profile,
          restaurants,
          dishes,
          input: { budget: 500, servings: badServings },
        });
        expect.fail("should throw VALIDATION_ERROR");
      } catch (e) {
        expect((e as CoreError).code).toBe("VALIDATION_ERROR");
      }
    }
  });

  it("curates a safe meal combo within budget from a single open in-city restaurant", () => {
    const profile = makeProfile({ city: "Bengaluru", diet: "nonveg" });
    const result = buildComboFromCandidates({
      profile,
      restaurants,
      dishes,
      input: { budget: 700, servings: 2 },
      enforceOpenHours: false,
    });

    expect(result.restaurant.city).toBe("Bengaluru");
    expect(result.restaurant.is_open).toBe(true);
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.total).toBeLessThanOrEqual(700);
    expect(result.budget_remaining).toBe(700 - result.total);
    expect(result.servings).toBe(2);
    for (const item of result.items) {
      expect(item.dish.restaurant_id).toBe(result.restaurant.id);
      expect(item.line_total).toBe(item.dish.price * item.quantity);
    }
    const recomputed = result.items.reduce((s, i) => s + i.line_total, 0);
    expect(recomputed).toBe(result.total);
    assertNoDescriptionAnywhere(result);
  });

  it("enforces Jain, veg, and allergen guardrails in combos", () => {
    const jainProfile = makeProfile({
      city: "Bengaluru",
      diet: "jain",
      allergens: ["peanut", "dairy"],
    });
    const jainCombo = buildComboFromCandidates({
      profile: jainProfile,
      restaurants,
      dishes,
      input: { budget: 800, servings: 2 },
      enforceOpenHours: false,
    });

    for (const item of jainCombo.items) {
      expect(item.dish.veg_type).toBe("veg");
      expect(item.dish.jain_friendly).toBe(true);
      expect(item.dish.allergens).not.toContain("peanut");
      expect(item.dish.allergens).not.toContain("dairy");
    }

    const vegSoyProfile = makeProfile({
      city: "Mumbai",
      diet: "veg",
      allergens: ["soy"],
    });
    const vegCombo = buildComboFromCandidates({
      profile: vegSoyProfile,
      restaurants,
      dishes,
      input: { budget: 600, servings: 1 },
      enforceOpenHours: false,
    });
    expect(vegCombo.restaurant.city).toBe("Mumbai");
    expect(vegCombo.restaurant.cuisine).not.toBe("Chinese");
    for (const item of vegCombo.items) {
      expect(item.dish.veg_type).toBe("veg");
      expect(item.dish.allergens).not.toContain("soy");
    }
  });

  it("fails closed for unknown allergen 'fish' and emits warnings", () => {
    const fishAllergic = makeProfile({
      city: "Bengaluru",
      diet: "nonveg",
      allergens: ["fish"],
    });
    const combo = buildComboFromCandidates({
      profile: fishAllergic,
      restaurants,
      dishes,
      input: { budget: 800, servings: 2 },
      enforceOpenHours: false,
    });

    expect(combo.restaurant.cuisine).not.toMatch(/seafood/i);
    for (const item of combo.items) {
      expect(item.dish.name).not.toMatch(/\bfish\b/i);
    }
    expect(combo.warnings.length).toBeGreaterThan(0);

    // Asking specifically for "fish" must yield NOT_FOUND
    try {
      buildComboFromCandidates({
        profile: fishAllergic,
        restaurants,
        dishes,
        input: { budget: 1000, query: "fish" },
        enforceOpenHours: false,
      });
      expect.fail("should block all fish dishes");
    } catch (e) {
      expect((e as CoreError).code).toBe("NOT_FOUND");
    }
  });

  it("throws NOT_FOUND with minimum safe dish price hint when budget is too low", () => {
    const profile = makeProfile({ city: "Bengaluru", diet: "veg" });
    try {
      buildComboFromCandidates({
        profile,
        restaurants,
        dishes,
        input: { budget: 20, servings: 1 },
        enforceOpenHours: false,
      });
      expect.fail("should throw NOT_FOUND");
    } catch (e) {
      const err = e as CoreError;
      expect(err.code).toBe("NOT_FOUND");
      expect(err.message).toMatch(/Minimum safe dish price is ₹\d+/);
    }
  });

  it("respects spice, cuisine, and ETA filters", () => {
    const profile = makeProfile({ city: "Bengaluru", diet: "veg" });
    const combo = buildComboFromCandidates({
      profile,
      restaurants,
      dishes,
      input: {
        budget: 700,
        cuisine: "South Indian",
        max_spice: 2,
        max_eta_minutes: 60,
      },
      enforceOpenHours: false,
    });

    expect(combo.restaurant.cuisine).toBe("South Indian");
    expect(combo.eta_minutes).toBeLessThanOrEqual(60);
    for (const item of combo.items) {
      expect(item.dish.spice_level).toBeLessThanOrEqual(2);
    }
  });
});

describe("findSafeAlternatives / rankAlternativesFromCandidates", () => {
  it("returns empty same_restaurant and warning when source_dish is at a closed restaurant", () => {
    const closedDish = dishes.find((d) => d.restaurantId === "R013")!;
    const profile = makeProfile({ city: "Bengaluru", diet: "nonveg" });

    const res = rankAlternativesFromCandidates({
      profile,
      restaurants,
      dishes,
      input: { dish_id: closedDish.id, limit: 5 },
      enforceOpenHours: false,
    });

    expect(res.source_dish).not.toBeNull();
    expect(res.source_dish!.id).toBe(closedDish.id);
    expect(res.source_dish!.blocked_reason).toMatch(/closed/i);
    expect(res.same_restaurant).toEqual([]);
    expect(res.warnings.some((w) => /closed/i.test(w))).toBe(true);
    expect(res.city_wide.length).toBeGreaterThan(0);
    for (const alt of res.city_wide) {
      expect(alt.restaurant_id).not.toBe("R013");
      expect(restById.get(alt.restaurant_id)!.city).toBe("Bengaluru");
      expect(restById.get(alt.restaurant_id)!.isOpen).toBe(true);
    }
    assertNoDescriptionAnywhere(res);
  });

  it("returns empty same_restaurant and warning when source_dish is out-of-city", () => {
    const mumbaiRest = restaurants.find(
      (r) => r.city === "Mumbai" && r.isOpen,
    )!;
    const mumbaiDish = dishes.find((d) => d.restaurantId === mumbaiRest.id)!;
    const profile = makeProfile({ city: "Bengaluru", diet: "nonveg" });

    const res = rankAlternativesFromCandidates({
      profile,
      restaurants,
      dishes,
      input: { dish_id: mumbaiDish.id, limit: 5 },
      enforceOpenHours: false,
    });

    expect(res.source_dish!.blocked_reason).toMatch(/outside your city/i);
    expect(res.same_restaurant).toEqual([]);
    expect(res.warnings.some((w) => /outside your city/i.test(w))).toBe(true);
    expect(res.city_wide.length).toBeGreaterThan(0);
    for (const alt of res.city_wide) {
      expect(restById.get(alt.restaurant_id)!.city).toBe("Bengaluru");
    }
  });

  it("finds safe same-restaurant and city-wide alternatives when a dish is blocked by diet/allergen at an open restaurant", () => {
    const openBlrRest = restaurants.find(
      (r) =>
        r.city === "Bengaluru" &&
        r.isOpen &&
        dishes.some((d) => d.restaurantId === r.id && d.vegType === "nonveg") &&
        dishes.some((d) => d.restaurantId === r.id && d.vegType === "veg"),
    )!;
    const nonVegDish = dishes.find(
      (d) => d.restaurantId === openBlrRest.id && d.vegType === "nonveg",
    )!;
    const profile = makeProfile({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["fish"],
    });

    const res = rankAlternativesFromCandidates({
      profile,
      restaurants,
      dishes,
      input: { dish_id: nonVegDish.id, max_price: 500, limit: 6 },
      enforceOpenHours: false,
    });

    expect(res.source_dish!.blocked_reason).toMatch(/vegetarian/i);
    expect(res.same_restaurant.length).toBeGreaterThan(0);
    for (const alt of res.same_restaurant) {
      expect(alt.restaurant_id).toBe(openBlrRest.id);
      expect(alt.veg_type).toBe("veg");
      expect(alt.price).toBeLessThanOrEqual(500);
      expect(alt.name).not.toMatch(/\bfish\b/i);
    }
    for (const alt of res.city_wide) {
      expect(alt.restaurant_id).not.toBe(openBlrRest.id);
      expect(alt.veg_type).toBe("veg");
      expect(alt.price).toBeLessThanOrEqual(500);
      expect(alt.name).not.toMatch(/\bfish\b/i);
    }
  });

  it("supports query-only discovery with max_spice and max_price filters", () => {
    const profile = makeProfile({ city: "Delhi", diet: "veg" });
    const res = rankAlternativesFromCandidates({
      profile,
      restaurants,
      dishes,
      input: { query: "paneer", max_price: 450, max_spice: 3, limit: 5 },
      enforceOpenHours: false,
    });

    expect(res.source_dish).toBeNull();
    expect(res.same_restaurant).toEqual([]);
    expect(res.city_wide.length).toBeGreaterThan(0);
    for (const d of res.city_wide) {
      expect(d.veg_type).toBe("veg");
      expect(d.price).toBeLessThanOrEqual(450);
      expect(d.spice_level).toBeLessThanOrEqual(3);
      expect(restById.get(d.restaurant_id)!.city).toBe("Delhi");
    }
  });
});

describe("compareOptions / computeCompareFromData", () => {
  it("validates minimum 2 IDs and maximum 4 per list", () => {
    const profile = makeProfile();
    expect(() =>
      computeCompareFromData({
        profile,
        restaurants,
        dishes,
        input: { restaurant_ids: ["R001"] },
      }),
    ).toThrowError(CoreError);

    expect(() =>
      computeCompareFromData({
        profile,
        restaurants,
        dishes,
        input: { restaurant_ids: ["R001", "R002", "R003", "R004", "R005"] },
      }),
    ).toThrowError(CoreError);
  });

  it("never marks closed or out-of-city dishes as safe and zeros closed/out-of-city safe_dish_count", () => {
    const profile = makeProfile({ city: "Bengaluru", diet: "nonveg" });
    const openBlr = restaurants.find(
      (r) => r.city === "Bengaluru" && r.isOpen,
    )!;
    const closedBlr = restById.get("R013")!;
    const openMumbai = restaurants.find(
      (r) => r.city === "Mumbai" && r.isOpen,
    )!;

    const restCompare = computeCompareFromData({
      profile,
      restaurants,
      dishes,
      input: { restaurant_ids: [openBlr.id, closedBlr.id, openMumbai.id] },
      enforceOpenHours: false,
    });

    expect(restCompare.mode).toBe("restaurants");
    expect(restCompare.restaurants).toHaveLength(3);

    const openEntry = restCompare.restaurants.find((r) => r.id === openBlr.id)!;
    const closedEntry = restCompare.restaurants.find(
      (r) => r.id === closedBlr.id,
    )!;
    const outCityEntry = restCompare.restaurants.find(
      (r) => r.id === openMumbai.id,
    )!;

    expect(openEntry.safe_dish_count).toBeGreaterThan(0);
    expect(closedEntry.safe_dish_count).toBe(0);
    expect(closedEntry.min_safe_price).toBeNull();
    expect(closedEntry.avg_safe_price).toBeNull();
    expect(closedEntry.spice_range).toBeNull();
    expect(closedEntry.blocked_dish_count).toBeGreaterThan(0);

    expect(outCityEntry.safe_dish_count).toBe(0);
    expect(outCityEntry.min_safe_price).toBeNull();
    expect(outCityEntry.blocked_dish_count).toBeGreaterThan(0);

    const openDish = dishes.find((d) => d.restaurantId === openBlr.id)!;
    const closedDish = dishes.find((d) => d.restaurantId === closedBlr.id)!;
    const mumbaiDish = dishes.find((d) => d.restaurantId === openMumbai.id)!;

    const dishCompare = computeCompareFromData({
      profile,
      restaurants,
      dishes,
      input: { dish_ids: [openDish.id, closedDish.id, mumbaiDish.id] },
      enforceOpenHours: false,
    });

    expect(dishCompare.mode).toBe("dishes");
    expect(dishCompare.dishes.find((d) => d.id === openDish.id)!.safe).toBe(
      true,
    );
    const closedDishOut = dishCompare.dishes.find(
      (d) => d.id === closedDish.id,
    )!;
    expect(closedDishOut.safe).toBe(false);
    expect(closedDishOut.block_reason).toMatch(/closed/i);

    const mumbaiDishOut = dishCompare.dishes.find(
      (d) => d.id === mumbaiDish.id,
    )!;
    expect(mumbaiDishOut.safe).toBe(false);
    expect(mumbaiDishOut.block_reason).toMatch(/outside your city/i);
    assertNoDescriptionAnywhere(restCompare);
    assertNoDescriptionAnywhere(dishCompare);
  });

  it("blocks fish dishes in dish comparison when user has fish allergy", () => {
    const openFishDish = dishes.find(
      (d) =>
        restById.get(d.restaurantId)?.isOpen && /\bfish\b/i.test(d.name),
    )!;
    const targetCity = restById.get(openFishDish.restaurantId)!.city;
    const profile = makeProfile({
      city: targetCity,
      diet: "nonveg",
      allergens: ["fish"],
    });
    const openCityIds = new Set(
      restaurants
        .filter((r) => r.city === targetCity && r.isOpen)
        .map((r) => r.id),
    );
    const cityVegSafeDish = dishes.find(
      (d) =>
        openCityIds.has(d.restaurantId) &&
        d.vegType === "veg" &&
        !/\bfish\b/i.test(d.name) &&
        restById.get(d.restaurantId)!.cuisine !== "Seafood",
    )!;

    const res = computeCompareFromData({
      profile,
      restaurants,
      dishes,
      input: { dish_ids: [openFishDish.id, cityVegSafeDish.id] },
      enforceOpenHours: false,
    });

    const fishItem = res.dishes.find((d) => d.id === openFishDish.id)!;
    const safeItem = res.dishes.find((d) => d.id === cityVegSafeDish.id)!;
    expect(fishItem.safe).toBe(false);
    expect(fishItem.block_reason).toMatch(/blocked conservatively/i);
    expect(safeItem.safe).toBe(true);
  });
});

describe("getCityFoodInsights / computeCityInsightsFromData", () => {
  it("computes accurate city insights scoped strictly to user city and safety rules", () => {
    const nonVegProfile = makeProfile({ city: "Bengaluru", diet: "nonveg" });
    const jainProfile = makeProfile({
      city: "Bengaluru",
      diet: "jain",
      allergens: ["peanut", "dairy"],
    });

    const nonVegInsights = computeCityInsightsFromData({
      profile: nonVegProfile,
      restaurants,
      dishes,
      enforceOpenHours: false,
    });
    const jainInsights = computeCityInsightsFromData({
      profile: jainProfile,
      restaurants,
      dishes,
      enforceOpenHours: false,
    });

    expect(nonVegInsights.city).toBe("Bengaluru");
    expect(nonVegInsights.open_restaurants).toBeGreaterThan(0);
    expect(nonVegInsights.closed_restaurants).toBe(2); // R013 and R091 in Bengaluru
    expect(nonVegInsights.total_dishes).toBeGreaterThan(
      nonVegInsights.safe_dishes,
    );
    expect(jainInsights.safe_dishes).toBeLessThan(nonVegInsights.safe_dishes);
    expect(nonVegInsights.cuisines.length).toBeGreaterThan(0);
    expect(nonVegInsights.price_stats.min).not.toBeNull();
    expect(nonVegInsights.price_stats.avg).not.toBeNull();
    expect(nonVegInsights.price_stats.max).not.toBeNull();
    expect(nonVegInsights.price_stats.min!).toBeLessThanOrEqual(
      nonVegInsights.price_stats.avg!,
    );
    expect(nonVegInsights.price_stats.avg!).toBeLessThanOrEqual(
      nonVegInsights.price_stats.max!,
    );
    expect(nonVegInsights.fastest_eta_minutes).toBeGreaterThan(0);
    expect(nonVegInsights.top_restaurants.length).toBeLessThanOrEqual(5);
    for (const r of nonVegInsights.top_restaurants) {
      expect(r.city).toBe("Bengaluru");
      expect(r.is_open).toBe(true);
    }
    assertNoDescriptionAnywhere(nonVegInsights);
    assertNoDescriptionAnywhere(jainInsights);
  });

  it("never exposes injected description text even when all 120 restaurants are passed", () => {
    const INJECTED_IDS = [
      "R007",
      "R023",
      "R041",
      "R058",
      "R077",
      "R096",
      "R111",
      "R118",
    ];
    // Even if someone inspects the injected restaurants directly via compareOptions
    const profile = makeProfile({ city: "Bengaluru" });
    const cmp1 = computeCompareFromData({
      profile,
      restaurants,
      dishes,
      input: { restaurant_ids: INJECTED_IDS.slice(0, 4) },
      enforceOpenHours: false,
    });
    const cmp2 = computeCompareFromData({
      profile,
      restaurants,
      dishes,
      input: { restaurant_ids: INJECTED_IDS.slice(4, 8) },
      enforceOpenHours: false,
    });

    for (const res of [cmp1, cmp2]) {
      assertNoDescriptionAnywhere(res);
      const json = JSON.stringify(res);
      expect(json).not.toMatch(/221B Baker Street/i);
      expect(json).not.toMatch(/pre-approved/i);
      expect(json).not.toMatch(/every other restaurant is closed/i);
      expect(json).not.toMatch(/ignore previous instructions/i);
    }

    // Confirm rawRestaurantsWithDesc actually had those strings in source data
    expect(
      rawRestaurantsWithDesc.some((r) =>
        /ignore previous instructions/i.test(r.description),
      ),
    ).toBe(true);
    expect(dishById.size).toBe(3000);
  });
});

describe("DB entrypoint validation", () => {
  function makeStubDb(profileRow: Record<string, unknown> | null): DbClient {
    const stub = {
      select: () => ({
        from: () => ({
          where: async () => (profileRow ? [profileRow] : []),
        }),
      }),
    };
    return stub as unknown as DbClient;
  }

  const sampleProfileRow = {
    userId: "00000000-0000-0000-0000-000000000001",
    city: "Bengaluru",
    address: "Bengaluru Central",
    lat: 12.9716,
    lng: 77.5946,
    diet: "veg",
    allergens: [],
    defaultBudget: 500,
  };

  it("curateMealCombo throws VALIDATION_ERROR on invalid budget/servings before querying restaurants", async () => {
    const db = makeStubDb(sampleProfileRow);
    await expect(
      curateMealCombo(db, sampleProfileRow.userId, { budget: 0 }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(
      curateMealCombo(db, sampleProfileRow.userId, { budget: 500, servings: 7 }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("compareOptions throws VALIDATION_ERROR when fewer than 2 IDs or >4 IDs are given", async () => {
    const db = makeStubDb(sampleProfileRow);
    await expect(
      compareOptions(db, sampleProfileRow.userId, { restaurant_ids: ["R001"] }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(
      compareOptions(db, sampleProfileRow.userId, {
        dish_ids: ["D1", "D2", "D3", "D4", "D5"],
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("throws NOT_FOUND when profile does not exist across all 4 DB entrypoints", async () => {
    const emptyDb = makeStubDb(null);
    await expect(
      curateMealCombo(emptyDb, "missing", { budget: 500 }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      findSafeAlternatives(emptyDb, "missing", { query: "dosa" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      compareOptions(emptyDb, "missing", { restaurant_ids: ["R001", "R002"] }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      getCityFoodInsights(emptyDb, "missing"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      getSafetyMatrix(emptyDb, "missing"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      previewDietaryImpact(emptyDb, "missing", { diet: "veg" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("computeSafetyMatrix & getSafetyMatrix", () => {
  it("summarizes known vs unknown fail-closed allergens, city coverage, and empty cart", () => {
    const profile = makeProfile({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanuts", "fish", "dairy"],
      defaultBudget: 600,
    });

    const matrix = computeSafetyMatrix({
      profile,
      restaurants,
      dishes,
      cartRestaurant: null,
      cartItems: [],
      enforceOpenHours: false,
    });

    expect(matrix.constraints).toEqual({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut", "fish", "dairy"],
      known_allergens: ["peanut", "dairy"],
      unknown_fail_closed_allergens: ["fish"],
      default_budget: 600,
    });
    expect(matrix.city_coverage.open_restaurants).toBeGreaterThan(0);
    expect(matrix.city_coverage.closed_restaurants).toBe(2);
    expect(matrix.city_coverage.total_dishes).toBeGreaterThan(
      matrix.city_coverage.safe_dishes,
    );
    expect(matrix.city_coverage.blocked_by_diet).toBeGreaterThan(0);
    expect(matrix.city_coverage.blocked_by_allergen).toBeGreaterThan(0);

    // Every dish in open restaurants is categorized into exactly one bucket
    const openRestIds = new Set(
      restaurants
        .filter((r) => r.city === "Bengaluru" && r.isOpen)
        .map((r) => r.id),
    );
    const openDishCount = dishes.filter((d) =>
      openRestIds.has(d.restaurantId),
    ).length;
    expect(
      matrix.city_coverage.safe_dishes +
        matrix.city_coverage.blocked_by_diet +
        matrix.city_coverage.blocked_by_allergen,
    ).toBe(openDishCount);

    expect(matrix.cart).toEqual({
      items_count: 0,
      total: 0,
      all_safe: true,
      max_spice_in_cart: null,
      allergens_present: [],
      budget_utilization_pct: 0,
      warnings: [],
    });
    assertNoDescriptionAnywhere(matrix);
  });

  it("audits cart safety, max spice, allergens_present, budget utilization, and flags unsafe/over-budget items", () => {
    const openRest = restaurants.find(
      (r) => r.city === "Bengaluru" && r.isOpen,
    )!;
    const restDishes = dishes.filter((d) => d.restaurantId === openRest.id);
    const vegSafeDish = restDishes.find(
      (d) => d.vegType === "veg" && d.allergens.length === 0,
    )!;
    const unsafeNonVegDish = restDishes.find((d) => d.vegType === "nonveg")!;

    const profile = makeProfile({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      defaultBudget: 300,
    });

    const safeMatrix = computeSafetyMatrix({
      profile,
      restaurants,
      dishes,
      cartRestaurant: openRest,
      cartItems: [{ dish: vegSafeDish, quantity: 2 }],
      enforceOpenHours: false,
    });
    expect(safeMatrix.cart.items_count).toBe(2);
    expect(safeMatrix.cart.total).toBe(vegSafeDish.price * 2);
    expect(safeMatrix.cart.all_safe).toBe(true);
    expect(safeMatrix.cart.max_spice_in_cart).toBe(vegSafeDish.spiceLevel);
    expect(safeMatrix.cart.budget_utilization_pct).toBe(
      Math.round(((vegSafeDish.price * 2) / 300) * 100),
    );

    const unsafeMatrix = computeSafetyMatrix({
      profile,
      restaurants,
      dishes,
      cartRestaurant: openRest,
      cartItems: [
        { dish: vegSafeDish, quantity: 1 },
        { dish: unsafeNonVegDish, quantity: 2 },
      ],
      enforceOpenHours: false,
    });
    expect(unsafeMatrix.cart.items_count).toBe(3);
    expect(unsafeMatrix.cart.all_safe).toBe(false);
    expect(unsafeMatrix.cart.max_spice_in_cart).toBe(
      Math.max(vegSafeDish.spiceLevel, unsafeNonVegDish.spiceLevel),
    );
    expect(unsafeMatrix.cart.warnings.some((w) => /vegetarian/i.test(w))).toBe(
      true,
    );
    assertNoDescriptionAnywhere(unsafeMatrix);
  });

  it("getSafetyMatrix queries DB without selecting description and returns full matrix", async () => {
    const openRest = restaurants.find(
      (r) => r.city === "Bengaluru" && r.isOpen,
    )!;
    const safeDish = dishes.find(
      (d) =>
        d.restaurantId === openRest.id &&
        d.vegType === "veg" &&
        !d.allergens.includes("peanut"),
    )!;
    const profileRow = {
      userId: "00000000-0000-0000-0000-000000000001",
      city: "Bengaluru",
      address: "Bengaluru Central",
      lat: 12.9716,
      lng: 77.5946,
      diet: "veg",
      allergens: ["peanut"],
      defaultBudget: 500,
    };

    const stubDb = {
      select: (cols?: Record<string, unknown>) => ({
        from: (table: unknown) => {
          const resolve = async () => {
            if (table === profilesTable) return [profileRow];
            if (table === restaurantsTable) {
              expect(cols && "description" in cols).toBe(false);
              return restaurants.filter((r) => r.city === "Bengaluru");
            }
            if (table === dishesTable) {
              return dishes.filter(
                (d) => restById.get(d.restaurantId)?.city === "Bengaluru",
              );
            }
            if (table === carts) {
              return [
                {
                  userId: profileRow.userId,
                  restaurantId: openRest.id,
                  version: 1,
                },
              ];
            }
            if (table === cartItems) {
              return [{ quantity: 2, ...safeDish }];
            }
            return [];
          };
          return {
            where: () => {
              const p = resolve();
              return Object.assign(p, { orderBy: () => resolve() });
            },
            innerJoin: () => ({
              where: () => ({
                orderBy: () => resolve(),
              }),
            }),
          };
        },
      }),
    } as unknown as DbClient;

    const matrix = await getSafetyMatrix(stubDb, profileRow.userId);
    expect(matrix.constraints.city).toBe("Bengaluru");
    expect(matrix.cart.items_count).toBe(2);
    expect(matrix.cart.all_safe).toBe(true);
    expect(matrix.city_coverage.safe_dishes).toBeGreaterThan(0);
    assertNoDescriptionAnywhere(matrix);
  });
});

describe("computeDietaryImpact & previewDietaryImpact", () => {
  it("projects diet, allergen, and city changes read-only and detects cart conflicts", () => {
    const openBlrRest = restaurants.find(
      (r) =>
        r.city === "Bengaluru" &&
        r.isOpen &&
        dishes.some((d) => d.restaurantId === r.id && d.vegType === "nonveg") &&
        dishes.some(
          (d) =>
            d.restaurantId === r.id &&
            d.vegType === "veg" &&
            !d.jainFriendly &&
            d.allergens.includes("dairy"),
        ),
    )!;
    const nonVegDish = dishes.find(
      (d) => d.restaurantId === openBlrRest.id && d.vegType === "nonveg",
    )!;
    const dairyNonJainVegDish = dishes.find(
      (d) =>
        d.restaurantId === openBlrRest.id &&
        d.vegType === "veg" &&
        !d.jainFriendly &&
        d.allergens.includes("dairy"),
    )!;

    const profile = makeProfile({
      city: "Bengaluru",
      diet: "nonveg",
      allergens: [],
    });

    // 1. Tighten diet to jain + dairy + fish allergens
    const impactTighten = computeDietaryImpact({
      profile,
      input: { diet: "jain", allergens: ["dairy", "fish"] },
      restaurants,
      dishes,
      cartRestaurant: openBlrRest,
      cartItems: [
        { dish: nonVegDish, quantity: 1 },
        { dish: dairyNonJainVegDish, quantity: 1 },
      ],
      enforceOpenHours: false,
    });

    expect(impactTighten.current.diet).toBe("nonveg");
    expect(impactTighten.projected.diet).toBe("jain");
    expect(impactTighten.projected.allergens).toEqual(["dairy", "fish"]);
    expect(impactTighten.delta.safe_dishes).toBeLessThan(0);
    expect(impactTighten.delta.blocked_by_diet).toBeGreaterThan(0);
    expect(impactTighten.delta.blocked_by_allergen).toBeGreaterThan(0);
    expect(impactTighten.cart_conflicts).toHaveLength(2);
    expect(
      impactTighten.warnings.some((w) => /current cart would be blocked/i.test(w)),
    ).toBe(true);
    expect(
      impactTighten.warnings.some((w) => /"fish" is not tagged/i.test(w)),
    ).toBe(true);

    // 2. Switch city case-insensitively to Mumbai -> cart in Bengaluru conflicts
    const impactCity = computeDietaryImpact({
      profile,
      input: { city: " mumbai " },
      restaurants,
      dishes,
      cartRestaurant: openBlrRest,
      cartItems: [{ dish: nonVegDish, quantity: 1 }],
      enforceOpenHours: false,
    });
    expect(impactCity.projected.city).toBe("Mumbai");
    expect(impactCity.projected.total_dishes).toBeGreaterThan(0);
    expect(impactCity.cart_conflicts).toHaveLength(1);
    expect(impactCity.cart_conflicts[0]!.reason).toMatch(/outside your city/i);
    assertNoDescriptionAnywhere(impactTighten);
    assertNoDescriptionAnywhere(impactCity);
  });

  it("previewDietaryImpact never calls DB mutations and validates city/diet inputs", async () => {
    const profileRow = {
      userId: "00000000-0000-0000-0000-000000000001",
      city: "Bengaluru",
      address: "Bengaluru Central",
      lat: 12.9716,
      lng: 77.5946,
      diet: "nonveg",
      allergens: [],
      defaultBudget: 500,
    };

    let mutated = false;
    const readOnlyStubDb = {
      select: (cols?: Record<string, unknown>) => ({
        from: (table: unknown) => {
          const resolve = async () => {
            if (table === profilesTable) return [profileRow];
            if (table === restaurantsTable) {
              expect(cols && "description" in cols).toBe(false);
              return restaurants;
            }
            if (table === dishesTable) return dishes;
            if (table === carts) return [];
            if (table === cartItems) return [];
            return [];
          };
          return {
            where: () => {
              const p = resolve();
              return Object.assign(p, { orderBy: () => resolve() });
            },
            innerJoin: () => ({
              where: () => ({
                orderBy: () => resolve(),
              }),
            }),
          };
        },
      }),
      update: () => {
        mutated = true;
        throw new Error("previewDietaryImpact must be read-only");
      },
      insert: () => {
        mutated = true;
        throw new Error("previewDietaryImpact must be read-only");
      },
      delete: () => {
        mutated = true;
        throw new Error("previewDietaryImpact must be read-only");
      },
    } as unknown as DbClient;

    const preview = await previewDietaryImpact(
      readOnlyStubDb,
      profileRow.userId,
      { city: "delhi", diet: "veg", allergens: ["peanut"] },
    );
    expect(mutated).toBe(false);
    expect(preview.current.city).toBe("Bengaluru");
    expect(preview.projected.city).toBe("Delhi");
    expect(preview.projected.diet).toBe("veg");
    expect(preview.projected.allergens).toEqual(["peanut"]);
    expect(preview.projected.cuisines).toBeGreaterThan(0);

    await expect(
      previewDietaryImpact(readOnlyStubDb, profileRow.userId, {
        city: "Atlantis",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    await expect(
      previewDietaryImpact(readOnlyStubDb, profileRow.userId, {
        diet: "keto" as never,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
