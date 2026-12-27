import { describe, expect, it } from "vitest";
import { getMenu, searchRestaurants } from "@/core/search";
import type { DishRecord, RestaurantRecord, UserGuardrailProfile } from "@/core/guardrails";
import { dishes, profiles, restaurants } from "@/db/schema";
import type { DbClient } from "@/db";

const USER_ID = "00000000-0000-0000-0000-000000000044";

function makeProfile(
  overrides?: Partial<UserGuardrailProfile>,
): UserGuardrailProfile {
  return {
    userId: USER_ID,
    city: "Bengaluru",
    address: "Bengaluru Central",
    lat: 12.9716,
    lng: 77.5946,
    diet: "veg",
    allergens: ["peanut"],
    defaultBudget: 500,
    ...overrides,
  };
}

const TEST_RESTAURANTS: RestaurantRecord[] = [
  {
    id: "R_SOUTH",
    name: "Udupi Darshini",
    city: "Bengaluru",
    cuisine: "South Indian",
    lat: 12.972,
    lng: 77.595,
    rating: 4.7,
    openHours: "00:00-23:59",
    isOpen: true,
    priceBand: 1,
  },
  {
    id: "R_NORTH",
    name: "Royal Tandoor",
    city: "Bengaluru",
    cuisine: "North Indian",
    lat: 12.974,
    lng: 77.596,
    rating: 4.5,
    openHours: "00:00-23:59",
    isOpen: true,
    priceBand: 2,
  },
  {
    id: "R_CHINESE",
    name: "Wok Express",
    city: "Bengaluru",
    cuisine: "Chinese",
    lat: 12.976,
    lng: 77.597,
    rating: 4.4,
    openHours: "00:00-23:59",
    isOpen: true,
    priceBand: 2,
  },
  {
    id: "R_BIRYANI",
    name: "Nizam Pot",
    city: "Bengaluru",
    cuisine: "Biryani",
    lat: 12.978,
    lng: 77.599,
    rating: 4.6,
    openHours: "00:00-23:59",
    isOpen: true,
    priceBand: 2,
  },
];

const TEST_DISHES: DishRecord[] = [
  {
    id: "D_DOSA",
    restaurantId: "R_SOUTH",
    name: "Masala Dosa",
    vegType: "veg",
    jainFriendly: false,
    spiceLevel: 2,
    allergens: [],
    price: 120,
    prepMinutes: 12,
    rating: 4.7,
  },
  {
    id: "D_SPICY_IDLI",
    restaurantId: "R_SOUTH",
    name: "Guntur Chilli Idli",
    vegType: "veg",
    jainFriendly: false,
    spiceLevel: 4,
    allergens: [],
    price: 130,
    prepMinutes: 10,
    rating: 4.6,
  },
  {
    id: "D_PEANUT_CHUTNEY",
    restaurantId: "R_SOUTH",
    name: "Peanut Chutney Poha",
    vegType: "veg",
    jainFriendly: true,
    spiceLevel: 4,
    allergens: ["peanut"],
    price: 110,
    prepMinutes: 8,
    rating: 4.8,
  },
  {
    id: "D_CURRY",
    restaurantId: "R_NORTH",
    name: "Paneer Butter Curry",
    vegType: "veg",
    jainFriendly: false,
    spiceLevel: 2,
    allergens: ["dairy"],
    price: 240,
    prepMinutes: 18,
    rating: 4.5,
  },
  {
    id: "D_FRIES",
    restaurantId: "R_NORTH",
    name: "French Fries",
    vegType: "veg",
    jainFriendly: true,
    spiceLevel: 1,
    allergens: [],
    price: 110,
    prepMinutes: 10,
    rating: 4.3,
  },
  {
    id: "D_NOODLES",
    restaurantId: "R_CHINESE",
    name: "Veg Hakka Noodles",
    vegType: "veg",
    jainFriendly: false,
    spiceLevel: 2,
    allergens: ["gluten", "soy"],
    price: 180,
    prepMinutes: 14,
    rating: 4.4,
  },
  {
    id: "D_BIRYANI",
    restaurantId: "R_BIRYANI",
    name: "Veg Dum Biryani",
    vegType: "veg",
    jainFriendly: false,
    spiceLevel: 3,
    allergens: [],
    price: 220,
    prepMinutes: 20,
    rating: 4.6,
  },
  {
    id: "D_JAIN_IDLI",
    restaurantId: "R_SOUTH",
    name: "Jain Plain Idli",
    vegType: "veg",
    jainFriendly: true,
    spiceLevel: 1,
    allergens: [],
    price: 90,
    prepMinutes: 8,
    rating: 4.5,
  },
  {
    id: "D_HEALTHY_BOWL",
    restaurantId: "R_NORTH",
    name: "Healthy Millet Bowl",
    vegType: "veg",
    jainFriendly: true,
    spiceLevel: 1,
    allergens: [],
    price: 210,
    prepMinutes: 15,
    rating: 4.4,
  },
  {
    id: "D_CHICKEN_BIRYANI",
    restaurantId: "R_BIRYANI",
    name: "Chicken Dum Biryani",
    vegType: "nonveg",
    jainFriendly: false,
    spiceLevel: 4,
    allergens: [],
    price: 280,
    prepMinutes: 22,
    rating: 4.8,
  },
];

interface ExtractedConstraint {
  column?: string;
  op?: string;
  value: unknown;
}

function collectQueryConstraints(node: unknown, out: ExtractedConstraint[] = []): ExtractedConstraint[] {
  if (!node || typeof node !== "object") return out;
  const obj = node as Record<string, unknown>;

  if (Array.isArray(obj.queryChunks)) {
    let lastCol: string | undefined;
    let lastOp: string | undefined;
    for (const chunk of obj.queryChunks) {
      if (typeof chunk === "string") {
        out.push({ column: lastCol, op: lastOp, value: chunk });
      } else if (chunk && typeof chunk === "object") {
        const c = chunk as Record<string, unknown>;
        if (typeof c.name === "string" && "table" in c) {
          lastCol = c.name;
        } else if (Array.isArray(c.value)) {
          const text = c.value.join("").trim().toLowerCase();
          if (text) lastOp = text;
        } else if ("value" in c && "encoder" in c) {
          out.push({ column: lastCol, op: lastOp, value: c.value });
        } else if (Array.isArray(c.queryChunks)) {
          collectQueryConstraints(c, out);
        }
      }
    }
  }
  return out;
}

function createSearchStubDb(profile: UserGuardrailProfile): DbClient {
  const executor = {
    select: () => ({
      from: (table: unknown) => {
        const resolve = async (whereArg?: unknown) => {
          const constraints = collectQueryConstraints(whereArg);

          if (table === profiles) {
            return [
              {
                userId: profile.userId,
                city: profile.city,
                address: profile.address,
                lat: profile.lat,
                lng: profile.lng,
                diet: profile.diet,
                allergens: [...profile.allergens],
                defaultBudget: profile.defaultBudget,
              },
            ];
          }

          if (table === restaurants) {
            let rows = [...TEST_RESTAURANTS];
            for (const c of constraints) {
              if (c.column === "city" && typeof c.value === "string") {
                const target = c.value.toLowerCase();
                rows = rows.filter((r) => r.city.toLowerCase() === target);
              } else if (c.column === "cuisine" && typeof c.value === "string") {
                const target = c.value.toLowerCase();
                rows = rows.filter((r) => r.cuisine.toLowerCase() === target);
              } else if (c.column === "id" && typeof c.value === "string") {
                const target = c.value;
                rows = rows.filter((r) => r.id === target);
              } else if (c.column === "rating" && typeof c.value === "number") {
                const minRating = c.value;
                rows = rows.filter((r) => r.rating >= minRating);
              }
            }
            return rows;
          }

          if (table === dishes) {
            let rows = [...TEST_DISHES];
            const restIds = constraints
              .filter((c) => c.column === "restaurant_id")
              .flatMap((c) => (Array.isArray(c.value) ? c.value : [c.value]))
              .filter((v): v is string => typeof v === "string");
            if (restIds.length > 0) {
              const set = new Set(restIds);
              rows = rows.filter((d) => set.has(d.restaurantId));
            }
            for (const c of constraints) {
              if (c.column === "price" && typeof c.value === "number") {
                const maxPrice = c.value;
                rows = rows.filter((d) => d.price <= maxPrice);
              } else if (c.column === "spice_level" && typeof c.value === "number") {
                const threshold = c.value;
                if (c.op?.includes(">=")) {
                  rows = rows.filter((d) => d.spiceLevel >= threshold);
                } else if (c.op?.includes("<=")) {
                  rows = rows.filter((d) => d.spiceLevel <= threshold);
                }
              } else if (c.column === "veg_type" && typeof c.value === "string") {
                rows = rows.filter((d) => d.vegType === c.value);
              } else if (c.column === "jain_friendly" && typeof c.value === "boolean") {
                rows = rows.filter((d) => d.jainFriendly === c.value);
              }
            }
            return rows;
          }

          return [];
        };

        return {
          where: (whereArg?: unknown) =>
            Object.assign(resolve(whereArg), {
              orderBy: () => resolve(whereArg),
            }),
        };
      },
    }),
  };

  return executor as unknown as DbClient;
}

describe("Phase 4 search quality (plurals, filler words, cuisine normalization)", () => {
  it("matches plural dish queries without breaking natural plural dish names", async () => {
    const db = createSearchStubDb(makeProfile());

    const dosas = await searchRestaurants(db, USER_ID, { query: "dosas" });
    expect(dosas.restaurants.flatMap((r) => r.dishes.map((d) => d.id))).toContain("D_DOSA");

    const biryanis = await searchRestaurants(db, USER_ID, { query: "biryanis" });
    const biryaniIds = biryanis.restaurants.flatMap((r) => r.dishes.map((d) => d.id));
    expect(biryaniIds).toContain("D_BIRYANI");
    expect(biryaniIds).not.toContain("D_CHICKEN_BIRYANI");

    const curries = await searchRestaurants(db, USER_ID, { query: "curries" });
    expect(curries.restaurants.flatMap((r) => r.dishes.map((d) => d.id))).toContain("D_CURRY");

    const noodles = await searchRestaurants(db, USER_ID, { query: "noodles" });
    expect(noodles.restaurants.flatMap((r) => r.dishes.map((d) => d.id))).toContain("D_NOODLES");

    const fries = await searchRestaurants(db, USER_ID, { query: "fries" });
    expect(fries.restaurants.flatMap((r) => r.dishes.map((d) => d.id))).toContain("D_FRIES");
  });

  it("strips filler words and strips 'spicy' when spice filters are active while enforcing safety", async () => {
    const db = createSearchStubDb(makeProfile());

    const spicyFiltered = await searchRestaurants(db, USER_ID, {
      query: "something spicy please",
      min_spice: 3,
    });
    const ids = spicyFiltered.restaurants.flatMap((r) => r.dishes.map((d) => d.id));
    expect(ids).toContain("D_SPICY_IDLI");
    expect(ids).toContain("D_BIRYANI");
    expect(ids).not.toContain("D_PEANUT_CHUTNEY");
    expect(ids).not.toContain("D_CHICKEN_BIRYANI");
    expect(ids).not.toContain("D_DOSA");

    const fillerOnly = await searchRestaurants(db, USER_ID, {
      query: "some food dish please",
    });
    expect(fillerOnly.restaurants.length).toBeGreaterThan(0);
  });

  it("normalizes cuisine strings like 'south indian food' and 'chinese dishes'", async () => {
    const db = createSearchStubDb(makeProfile());

    const south = await searchRestaurants(db, USER_ID, {
      cuisine: "south indian food",
    });
    expect(south.restaurants.map((r) => r.id)).toEqual(["R_SOUTH"]);
    expect(south.restaurants[0]?.dishes.map((d) => d.id)).not.toContain(
      "D_PEANUT_CHUTNEY",
    );

    const chinese = await searchRestaurants(db, USER_ID, {
      cuisine: "chinese dishes",
    });
    expect(chinese.restaurants.map((r) => r.id)).toEqual(["R_CHINESE"]);
  });

  it("Fix 2: handles meal filler words and inline diet/spice constraints in searchRestaurants and getMenu without loosening explicit args", async () => {
    const nonvegDb = createSearchStubDb(
      makeProfile({ diet: "nonveg", allergens: ["peanut"] }),
    );

    const spicy = await searchRestaurants(nonvegDb, USER_ID, { query: "spicy" });
    const spicyIds = spicy.restaurants.flatMap((r) => r.dishes.map((d) => d.id));
    expect(spicyIds).toContain("D_SPICY_IDLI");
    expect(spicyIds).toContain("D_CHICKEN_BIRYANI");
    expect(spicyIds).not.toContain("D_DOSA");

    const lunch = await searchRestaurants(nonvegDb, USER_ID, { query: "lunch" });
    expect(lunch.restaurants.length).toBeGreaterThan(0);

    const jainLunch = await searchRestaurants(nonvegDb, USER_ID, { query: "jain lunch" });
    const jainIds = jainLunch.restaurants.flatMap((r) => r.dishes.map((d) => d.id));
    expect(jainIds).toContain("D_JAIN_IDLI");
    expect(jainIds).not.toContain("D_DOSA");
    expect(jainIds).not.toContain("D_CHICKEN_BIRYANI");

    const lightLunch = await searchRestaurants(nonvegDb, USER_ID, { query: "light lunch" });
    expect(lightLunch.restaurants.length).toBeGreaterThan(0);

    const vegDinner = await searchRestaurants(nonvegDb, USER_ID, { query: "vegetarian dinner" });
    const vegDinnerIds = vegDinner.restaurants.flatMap((r) => r.dishes.map((d) => d.id));
    expect(vegDinnerIds).toContain("D_DOSA");
    expect(vegDinnerIds).not.toContain("D_CHICKEN_BIRYANI");

    const mild = await searchRestaurants(nonvegDb, USER_ID, { query: "not spicy" });
    const mildIds = mild.restaurants.flatMap((r) => r.dishes.map((d) => d.id));
    expect(mildIds).toContain("D_DOSA");
    expect(mildIds).not.toContain("D_SPICY_IDLI");

    const teekha = await searchRestaurants(nonvegDb, USER_ID, { query: "teekha meal" });
    const teekhaIds = teekha.restaurants.flatMap((r) => r.dishes.map((d) => d.id));
    expect(teekhaIds).toContain("D_SPICY_IDLI");
    expect(teekhaIds).not.toContain("D_DOSA");

    // Non-veg / not vegetarian MUST NOT turn on veg_only
    for (const q of ["non veg", "non-veg", "not vegetarian"]) {
      const res = await searchRestaurants(nonvegDb, USER_ID, { query: q });
      const ids = res.restaurants.flatMap((r) => r.dishes.map((d) => d.id));
      expect(ids, q).toContain("D_CHICKEN_BIRYANI");
    }

    // Explicit stricter argument must NOT be loosened by query
    const stricterSpice = await searchRestaurants(nonvegDb, USER_ID, {
      query: "spicy",
      min_spice: 4,
    });
    const stricterIds = stricterSpice.restaurants.flatMap((r) => r.dishes.map((d) => d.id));
    expect(stricterIds).toContain("D_SPICY_IDLI");
    expect(stricterIds).not.toContain("D_BIRYANI");

    const stricterMild = await searchRestaurants(nonvegDb, USER_ID, {
      query: "mild",
      max_spice: 1,
    });
    const stricterMildIds = stricterMild.restaurants.flatMap((r) => r.dishes.map((d) => d.id));
    expect(stricterMildIds).toContain("D_JAIN_IDLI");
    expect(stricterMildIds).not.toContain("D_DOSA");

    // Keep cuisine/meaningful words like "healthy"
    const healthy = await searchRestaurants(nonvegDb, USER_ID, { query: "healthy lunch" });
    const healthyIds = healthy.restaurants.flatMap((r) => r.dishes.map((d) => d.id));
    expect(healthyIds).toEqual(["D_HEALTHY_BOWL"]);

    // Same handling in getMenu
    const menuJain = await getMenu(nonvegDb, USER_ID, {
      restaurant_id: "R_SOUTH",
      query: "jain lunch",
    });
    expect(menuJain.dishes.map((d) => d.id)).toContain("D_JAIN_IDLI");
    expect(menuJain.dishes.map((d) => d.id)).not.toContain("D_DOSA");

    const menuSpicy = await getMenu(nonvegDb, USER_ID, {
      restaurant_id: "R_SOUTH",
      query: "spicy",
    });
    expect(menuSpicy.dishes.map((d) => d.id)).toEqual(["D_SPICY_IDLI"]);

    const menuMild = await getMenu(nonvegDb, USER_ID, {
      restaurant_id: "R_SOUTH",
      query: "less spicy",
    });
    expect(menuMild.dishes.map((d) => d.id)).toContain("D_DOSA");
    expect(menuMild.dishes.map((d) => d.id)).not.toContain("D_SPICY_IDLI");
  });
});
