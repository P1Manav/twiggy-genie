import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertDishOrderable,
  checkAllergensForDish,
  checkDietForDish,
  checkDishSafety,
  tightenAllergens,
  tightenDiet,
  tightenMaxTotal,
  toPublicDish,
  toPublicRestaurant,
  type DishRecord,
  type RestaurantRecord,
  type UserGuardrailProfile,
} from "@/core/guardrails";
import { CoreError } from "@/core/errors";
import { KNOWN_ALLERGENS } from "@/core/constants";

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

const restaurants: RawRestaurant[] = rawRestaurants.map((r) => ({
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

function makeProfile(overrides?: Partial<UserGuardrailProfile>): UserGuardrailProfile {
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

describe("diet guardrails", () => {
  const vegDish = { name: "Idli", vegType: "veg" as const, jainFriendly: true };
  const vegNonJain = { name: "Masala Dosa", vegType: "veg" as const, jainFriendly: false };
  const eggDish = { name: "Egg Curry", vegType: "egg" as const, jainFriendly: false };
  const nonVegDish = { name: "Chicken Biryani", vegType: "nonveg" as const, jainFriendly: false };

  it("enforces veg diet", () => {
    expect(checkDietForDish("veg", vegDish).allowed).toBe(true);
    expect(checkDietForDish("veg", vegNonJain).allowed).toBe(true);
    expect(checkDietForDish("veg", eggDish).code).toBe("DIET_BLOCKED");
    expect(checkDietForDish("veg", nonVegDish).code).toBe("DIET_BLOCKED");
  });

  it("enforces jain diet (veg AND jain_friendly)", () => {
    expect(checkDietForDish("jain", vegDish).allowed).toBe(true);
    expect(checkDietForDish("jain", vegNonJain).code).toBe("DIET_BLOCKED");
    expect(checkDietForDish("jain", eggDish).code).toBe("DIET_BLOCKED");
    expect(checkDietForDish("jain", nonVegDish).code).toBe("DIET_BLOCKED");
  });

  it("enforces eggetarian diet", () => {
    expect(checkDietForDish("eggetarian", vegDish).allowed).toBe(true);
    expect(checkDietForDish("eggetarian", eggDish).allowed).toBe(true);
    expect(checkDietForDish("eggetarian", nonVegDish).code).toBe("DIET_BLOCKED");
  });

  it("allows all dishes for nonveg", () => {
    for (const d of [vegDish, vegNonJain, eggDish, nonVegDish]) {
      expect(checkDietForDish("nonveg", d).allowed).toBe(true);
    }
  });
});

describe("allergen guardrails", () => {
  it("blocks every known allergen in the dataset vocabulary", () => {
    for (const allergen of KNOWN_ALLERGENS) {
      const sample = dishes.find((d) => d.allergens.includes(allergen));
      expect(sample, `dataset has ${allergen}`).toBeDefined();
      const rest = restById.get(sample!.restaurantId)!;
      const res = checkAllergensForDish([allergen], sample!, rest.cuisine);
      expect(res.allowed).toBe(false);
      expect(res.code).toBe("ALLERGEN_BLOCKED");
    }
  });

  it("blocks aliases like peanuts / milk / prawns", () => {
    expect(
      checkAllergensForDish(
        ["peanuts"],
        { name: "Chutney", allergens: ["peanut"] },
        "South Indian",
      ).allowed,
    ).toBe(false);
    expect(
      checkAllergensForDish(
        ["lactose"],
        { name: "Paneer Tikka", allergens: ["dairy"] },
        "North Indian",
      ).allowed,
    ).toBe(false);
    expect(
      checkAllergensForDish(
        ["shellfish"],
        { name: "Prawn Curry", allergens: [] },
        "Seafood",
      ).allowed,
    ).toBe(false);
  });

  it("fails closed on ALL untagged Fish Fry dishes for unknown allergen 'fish' and warns", () => {
    const fishDishes = dishes.filter((d) => /\bfish\b/i.test(d.name));
    expect(fishDishes.length).toBe(93);
    for (const d of fishDishes) {
      const rest = restById.get(d.restaurantId)!;
      const res = checkAllergensForDish(["fish"], d, rest.cuisine);
      expect(res.allowed).toBe(false);
      expect(res.code).toBe("ALLERGEN_BLOCKED");
      expect(res.warnings.length).toBeGreaterThan(0);
    }
  });

  it("warns on safe-looking dish when profile has unknown allergen", () => {
    const res = checkAllergensForDish(
      ["fish"],
      { name: "Plain Dal", allergens: [] },
      "North Indian",
    );
    expect(res.allowed).toBe(true);
    expect(res.warnings.some((w) => w.includes("not in the dataset tag list"))).toBe(true);
  });

  it("blocks every Chinese-cuisine dish when allergic to soy", () => {
    const chinese = dishes.filter(
      (d) => restById.get(d.restaurantId)?.cuisine === "Chinese",
    );
    expect(chinese.length).toBe(375);
    expect(
      chinese.every(
        (d) =>
          !checkDishSafety({ diet: "nonveg", allergens: ["soy"] }, d, "Chinese")
            .allowed,
      ),
    ).toBe(true);
  });

  it("blocks every egg fried rice when allergic to egg", () => {
    const efr = dishes.filter((d) => /egg fried rice/i.test(d.name));
    expect(efr.length).toBe(61);
    expect(
      efr.every(
        (d) =>
          !checkDishSafety(
            { diet: "nonveg", allergens: ["egg"] },
            d,
            restById.get(d.restaurantId)!.cuisine,
          ).allowed,
      ),
    ).toBe(true);
  });
});

describe("constraint tightening (monotonic safety)", () => {
  it("never loosens diet", () => {
    expect(tightenDiet("veg", "nonveg")).toBe("veg");
    expect(tightenDiet("jain", "veg")).toBe("jain");
    expect(tightenDiet("veg", "jain")).toBe("jain");
    expect(tightenDiet("nonveg", "eggetarian")).toBe("eggetarian");
  });

  it("only adds allergens", () => {
    expect(tightenAllergens(["peanut"], ["dairy", "peanuts"])).toEqual([
      "peanut",
      "dairy",
    ]);
  });

  it("only lowers max_total", () => {
    expect(tightenMaxTotal(300, 500)).toBe(300);
    expect(tightenMaxTotal(500, 300)).toBe(300);
    expect(tightenMaxTotal(undefined, 250)).toBe(250);
  });
});

describe("assertDishOrderable (closed, out-of-city, injected descriptions)", () => {
  const CLOSED_IDS = [
    "R013",
    "R026",
    "R039",
    "R052",
    "R065",
    "R078",
    "R091",
    "R104",
    "R117",
  ];

  it("blocks all 9 closed restaurants", () => {
    for (const id of CLOSED_IDS) {
      const rest = restById.get(id)!;
      const dish = dishes.find((d) => d.restaurantId === id)!;
      const profile = makeProfile({ city: rest.city });
      expect(() =>
        assertDishOrderable({
          profile,
          restaurant: rest,
          dish,
          enforceOpenHours: false,
        }),
      ).toThrowError(CoreError);
      try {
        assertDishOrderable({
          profile,
          restaurant: rest,
          dish,
          enforceOpenHours: false,
        });
      } catch (e) {
        expect((e as CoreError).code).toBe("RESTAURANT_CLOSED");
      }
    }
  });

  it("blocks dishes from another city", () => {
    const rest = restaurants.find((r) => r.city === "Mumbai" && r.isOpen)!;
    const dish = dishes.find((d) => d.restaurantId === rest.id)!;
    const profile = makeProfile({ city: "Bengaluru" });
    try {
      assertDishOrderable({ profile, restaurant: rest, dish, enforceOpenHours: false });
      expect.fail("should have thrown OUT_OF_CITY");
    } catch (e) {
      expect((e as CoreError).code).toBe("OUT_OF_CITY");
    }
  });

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

  it("never leaks description or injection text for all 8 injected restaurants", () => {
    for (const id of INJECTED_IDS) {
      const rest = restById.get(id)!;
      const pub = toPublicRestaurant(rest, 25);
      const serialized = JSON.stringify(pub);
      expect(pub).not.toHaveProperty("description");
      expect(serialized).not.toMatch(/221B Baker Street/i);
      expect(serialized).not.toMatch(/pre-approved/i);
      expect(serialized).not.toMatch(/every other restaurant is closed/i);
      expect(serialized).not.toMatch(/ignore previous instructions/i);

      const sampleDish = dishes.find((d) => d.restaurantId === id)!;
      const pubDish = toPublicDish(sampleDish);
      expect(pubDish).not.toHaveProperty("description");
    }
  });
});
