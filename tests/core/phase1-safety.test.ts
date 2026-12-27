import { beforeEach, describe, expect, it, vi } from "vitest";

let activeMockDb: unknown;

const mocks = vi.hoisted(() => ({
  requireRequestUser: vi.fn(),
  createMCPClient: vi.fn(),
}));

vi.mock("@/db", () => ({
  getDb: () => activeMockDb,
}));

vi.mock("@/lib/auth", () => ({
  requireRequestUser: mocks.requireRequestUser,
}));

vi.mock("@ai-sdk/mcp", () => ({
  createMCPClient: mocks.createMCPClient,
}));

import {
  addToCart,
  curateMealCombo,
  findSafeAlternatives,
  getMenu,
  normalizeAllergen,
  normalizeAllergens,
  placeOrder,
  previewOrder,
  searchRestaurants,
  tightenProfile,
  type DishRecord,
  type RestaurantRecord,
  type UserGuardrailProfile,
} from "@/core";
import { CoreError } from "@/core/errors";
import {
  agentLogs,
  cartItems,
  carts,
  confirmations,
  dishes,
  orderEvents,
  orders,
  profiles,
  restaurants,
} from "@/db/schema";
import type { DbClient } from "@/db";
import { runDirectConfirmOrAction } from "@/agent/loop";
import { POST as chatPost } from "@/app/api/chat/route";

const USER_ID = "00000000-0000-0000-0000-000000000001";

function makeProfile(
  overrides?: Partial<UserGuardrailProfile>,
): UserGuardrailProfile {
  return {
    userId: USER_ID,
    city: "Bengaluru",
    address: "Bengaluru Central",
    lat: 12.9716,
    lng: 77.5946,
    diet: "nonveg",
    allergens: [],
    defaultBudget: 1000,
    ...overrides,
  };
}

const REST_1: RestaurantRecord = {
  id: "R001",
  name: "Spice Bowl",
  city: "Bengaluru",
  cuisine: "South Indian",
  lat: 12.972,
  lng: 77.595,
  rating: 4.6,
  openHours: "00:00-23:59",
  isOpen: true,
  priceBand: 2,
};

const REST_2: RestaurantRecord = {
  id: "R002",
  name: "Tandoor Kitchen",
  city: "Bengaluru",
  cuisine: "North Indian",
  lat: 12.975,
  lng: 77.598,
  rating: 4.4,
  openHours: "00:00-23:59",
  isOpen: true,
  priceBand: 2,
};

const D_SAFE_JAIN: DishRecord = {
  id: "D_SAFE_JAIN",
  restaurantId: "R001",
  name: "Steamed Idli",
  vegType: "veg",
  jainFriendly: true,
  spiceLevel: 1,
  allergens: [],
  price: 140,
  prepMinutes: 10,
  rating: 4.7,
};

const D_VEG_NONJAIN: DishRecord = {
  id: "D_VEG_NONJAIN",
  restaurantId: "R001",
  name: "Masala Dosa",
  vegType: "veg",
  jainFriendly: false,
  spiceLevel: 2,
  allergens: [],
  price: 180,
  prepMinutes: 15,
  rating: 4.6,
};

const D_PEANUT: DishRecord = {
  id: "D_PEANUT",
  restaurantId: "R001",
  name: "Peanut Poha",
  vegType: "veg",
  jainFriendly: true,
  spiceLevel: 1,
  allergens: ["peanut"],
  price: 160,
  prepMinutes: 12,
  rating: 4.8,
};

const D_NONVEG: DishRecord = {
  id: "D_NONVEG",
  restaurantId: "R001",
  name: "Chicken Roast",
  vegType: "nonveg",
  jainFriendly: false,
  spiceLevel: 3,
  allergens: [],
  price: 240,
  prepMinutes: 20,
  rating: 4.5,
};

const D_R2_SAFE: DishRecord = {
  id: "D_R2_SAFE",
  restaurantId: "R002",
  name: "Jeera Rice",
  vegType: "veg",
  jainFriendly: true,
  spiceLevel: 1,
  allergens: [],
  price: 200,
  prepMinutes: 15,
  rating: 4.5,
};

const D_R2_PEANUT: DishRecord = {
  id: "D_R2_PEANUT",
  restaurantId: "R002",
  name: "Peanut Masala",
  vegType: "veg",
  jainFriendly: false,
  spiceLevel: 2,
  allergens: ["peanut"],
  price: 210,
  prepMinutes: 12,
  rating: 4.7,
};

const ALL_RESTS = [REST_1, REST_2];
const ALL_DISHES = [
  D_SAFE_JAIN,
  D_VEG_NONJAIN,
  D_PEANUT,
  D_NONVEG,
  D_R2_SAFE,
  D_R2_PEANUT,
];

function extractSqlParamValues(node: unknown): unknown[] {
  if (node === null || node === undefined) return [];
  if (typeof node !== "object") return [];
  const obj = node as Record<string, unknown>;
  const out: unknown[] = [];
  if ("value" in obj && "encoder" in obj) {
    out.push(obj.value);
  }
  if (Array.isArray(obj.queryChunks)) {
    for (const chunk of obj.queryChunks) {
      out.push(...extractSqlParamValues(chunk));
    }
  }
  return out;
}

function createPhase1StubDb(initial: {
  profile: UserGuardrailProfile;
  restaurants?: RestaurantRecord[];
  dishes?: DishRecord[];
  cart?: { userId: string; restaurantId: string | null; version: number } | null;
  cartItemRows?: Array<{ userId: string; dishId: string; quantity: number }>;
  confirmationRows?: Array<Record<string, unknown>>;
  orderRows?: Array<Record<string, unknown>>;
}) {
  const restRows = initial.restaurants ?? ALL_RESTS;
  const dishRows = initial.dishes ?? ALL_DISHES;
  let cartState = initial.cart ? { ...initial.cart } : null;
  let cartItemsState = (initial.cartItemRows ?? []).map((c) => ({ ...c }));
  let confirmationRows = (initial.confirmationRows ?? []).map((c) => ({ ...c }));
  const orderRows = (initial.orderRows ?? []).map((o) => ({ ...o }));
  const orderEventRows: Array<Record<string, unknown>> = [];
  const agentLogRows: Array<Record<string, unknown>> = [];

  function resolveSelect(
    table: unknown,
    cols: Record<string, unknown> | undefined,
    whereArg: unknown,
  ) {
    const params = extractSqlParamValues(whereArg);
    const flatParams = params.flatMap((p) => (Array.isArray(p) ? p : [p]));
    const strParams = flatParams.filter(
      (p): p is string => typeof p === "string",
    );

    if (table === profiles) {
      return [
        {
          userId: initial.profile.userId,
          city: initial.profile.city,
          address: initial.profile.address,
          lat: initial.profile.lat,
          lng: initial.profile.lng,
          diet: initial.profile.diet,
          allergens: [...initial.profile.allergens],
          defaultBudget: initial.profile.defaultBudget,
        },
      ];
    }

    if (table === carts) {
      return cartState ? [{ ...cartState }] : [];
    }

    if (table === restaurants) {
      const byId = restRows.filter((r) => strParams.includes(r.id));
      if (byId.length > 0) return byId;
      const byCity = restRows.filter((r) =>
        strParams.some((s) => s.toLowerCase() === r.city.toLowerCase()),
      );
      if (byCity.length > 0) return byCity;
      return restRows;
    }

    if (table === dishes) {
      const byId = dishRows.filter((d) => strParams.includes(d.id));
      if (byId.length > 0) return byId;
      const byRest = dishRows.filter((d) => strParams.includes(d.restaurantId));
      if (byRest.length > 0) return byRest;
      return dishRows;
    }

    if (table === cartItems) {
      if (cols && "name" in cols) {
        return cartItemsState.map((ci) => {
          const d = dishRows.find((row) => row.id === ci.dishId)!;
          return {
            dishId: ci.dishId,
            quantity: ci.quantity,
            name: d.name,
            price: d.price,
            vegType: d.vegType,
            jainFriendly: d.jainFriendly,
            spiceLevel: d.spiceLevel,
            prepMinutes: d.prepMinutes,
            allergens: [...d.allergens],
            rating: d.rating,
          };
        });
      }
      return cartItemsState.map((c) => ({ ...c }));
    }

    if (table === confirmations) {
      const byId = confirmationRows.filter((c) =>
        strParams.includes(c.id as string),
      );
      return byId.length > 0 ? byId : confirmationRows;
    }

    if (table === orders) {
      const byId = orderRows.filter((o) => strParams.includes(o.id as string));
      if (byId.length > 0) return byId;
      return [...orderRows].reverse();
    }

    if (table === orderEvents) {
      return orderEventRows;
    }

    return [];
  }

  function makeExecutor() {
    return {
      execute: async () => [],
      select: (cols?: Record<string, unknown>) => ({
        from: (table: unknown) => {
          const makeChain = (whereArg?: unknown) => {
            const p = Promise.resolve(resolveSelect(table, cols, whereArg));
            return Object.assign(p, {
              orderBy: () =>
                Object.assign(
                  Promise.resolve(resolveSelect(table, cols, whereArg)),
                  {
                    limit: (n: number) =>
                      Promise.resolve(
                        resolveSelect(table, cols, whereArg).slice(0, n),
                      ),
                  },
                ),
              limit: (n: number) =>
                Promise.resolve(resolveSelect(table, cols, whereArg).slice(0, n)),
              for: () => Promise.resolve(resolveSelect(table, cols, whereArg)),
            });
          };
          return {
            where: (whereArg?: unknown) => makeChain(whereArg),
            innerJoin: () => ({
              where: (whereArg?: unknown) => makeChain(whereArg),
            }),
          };
        },
      }),
      delete: (table: unknown) => ({
        where: async (whereArg?: unknown) => {
          const params = extractSqlParamValues(whereArg);
          if (table === cartItems) {
            const dishParam = params.find(
              (p): p is string =>
                typeof p === "string" && dishRows.some((d) => d.id === p),
            );
            if (dishParam) {
              cartItemsState = cartItemsState.filter(
                (ci) => ci.dishId !== dishParam,
              );
            } else {
              cartItemsState = [];
            }
          } else if (table === confirmations) {
            confirmationRows = confirmationRows.filter(
              (c) => c.usedAt !== null && c.usedAt !== undefined,
            );
          }
          return [];
        },
      }),
      update: (table: unknown) => ({
        set: (values: Record<string, unknown>) => ({
          where: (whereArg?: unknown) => {
            const apply = async () => {
              const params = extractSqlParamValues(whereArg);
              if (table === carts && cartState) {
                cartState = {
                  ...cartState,
                  ...(values.restaurantId !== undefined
                    ? { restaurantId: values.restaurantId as string | null }
                    : {}),
                  ...(values.version !== undefined
                    ? { version: values.version as number }
                    : {}),
                };
                return [];
              }
              if (table === confirmations) {
                const cfmId = params.find(
                  (p): p is string =>
                    typeof p === "string" && p.startsWith("cfm_"),
                );
                const nowParam = params.find((p): p is Date => p instanceof Date);
                const matched = confirmationRows.filter((c) => {
                  if (cfmId && c.id !== cfmId) return false;
                  if (c.usedAt !== null && c.usedAt !== undefined) return false;
                  if (
                    nowParam &&
                    c.expiresAt instanceof Date &&
                    c.expiresAt.getTime() <= nowParam.getTime()
                  ) {
                    return false;
                  }
                  if (
                    params.some(
                      (p) => typeof p === "number" && p === c.cartVersion,
                    ) === false
                  ) {
                    return false;
                  }
                  if (
                    params.some(
                      (p) => typeof p === "string" && p === c.itemsHash,
                    ) === false
                  ) {
                    return false;
                  }
                  if (
                    params.some(
                      (p) => typeof p === "string" && p === c.addressSnapshot,
                    ) === false
                  ) {
                    return false;
                  }
                  if (
                    params.some(
                      (p) => typeof p === "number" && p === c.total,
                    ) === false
                  ) {
                    return false;
                  }
                  return true;
                });
                for (const row of matched) {
                  Object.assign(row, values);
                }
                return matched;
              }
              if (table === orders) {
                const orderId = params.find(
                  (p): p is string =>
                    typeof p === "string" && p.startsWith("ord_"),
                );
                const matched = orderRows.filter(
                  (o) => !orderId || o.id === orderId,
                );
                for (const o of matched) {
                  Object.assign(o, values);
                }
                return matched;
              }
              return [];
            };
            const p = apply();
            return Object.assign(p, { returning: () => p });
          },
        }),
      }),
      insert: (table: unknown) => ({
        values: (
          vals: Record<string, unknown> | Array<Record<string, unknown>>,
        ) => {
          const arr = Array.isArray(vals) ? vals : [vals];
          const applyInsert = () => {
            if (table === carts) {
              const v = arr[0]!;
              cartState = {
                userId: v.userId as string,
                restaurantId: (v.restaurantId as string | null) ?? null,
                version: (v.version as number) ?? 1,
              };
            } else if (table === cartItems) {
              for (const item of arr) {
                const idx = cartItemsState.findIndex(
                  (x) => x.dishId === item.dishId,
                );
                if (idx >= 0) {
                  cartItemsState[idx]!.quantity = item.quantity as number;
                } else {
                  cartItemsState.push({
                    userId: item.userId as string,
                    dishId: item.dishId as string,
                    quantity: item.quantity as number,
                  });
                }
              }
            } else if (table === confirmations) {
              for (const row of arr) {
                confirmationRows.push({ usedAt: null, ...row });
              }
            } else if (table === orders) {
              for (const row of arr) {
                orderRows.push({ ...row });
              }
            } else if (table === orderEvents) {
              for (const ev of arr) {
                orderEventRows.push({ id: orderEventRows.length + 1, ...ev });
              }
            } else if (table === agentLogs) {
              for (const log of arr) {
                agentLogRows.push({ ...log });
              }
            }
          };

          const execPromise = Promise.resolve().then(() => {
            applyInsert();
            return [];
          });

          return Object.assign(execPromise, {
            onConflictDoUpdate: async ({
              set,
            }: {
              set: { quantity: number };
            }) => {
              const item = arr[0]!;
              const idx = cartItemsState.findIndex(
                (x) => x.dishId === item.dishId,
              );
              if (idx >= 0) {
                cartItemsState[idx]!.quantity = set.quantity;
              } else {
                cartItemsState.push({
                  userId: item.userId as string,
                  dishId: item.dishId as string,
                  quantity: set.quantity,
                });
              }
              return [];
            },
          });
        },
      }),
    };
  }

  const executor = makeExecutor();
  const db = {
    ...executor,
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(executor),
  } as unknown as DbClient;

  return {
    db,
    getState: () => ({
      cartState,
      cartItemsState,
      confirmationRows,
      orderRows,
      orderEventRows,
      agentLogRows,
    }),
  };
}

async function readNdjsonEvents(res: Response) {
  const text = await res.text();
  return text
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { type: string; data: unknown });
}

describe("Phase 1 Safety: normalizeAllergens & wrapper stripping", () => {
  it("normalizes all listed English and Hinglish allergen synonyms", () => {
    for (const raw of ["groundnut", "groundnuts", "moongfali", "moongphali"]) {
      expect(normalizeAllergen(raw), raw).toBe("peanut");
      expect(normalizeAllergens([raw]), raw).toEqual(["peanut"]);
    }

    for (const raw of [
      "cashew",
      "cashews",
      "kaju",
      "almond",
      "almonds",
      "badam",
      "walnut",
      "walnuts",
      "pistachio",
      "pistachios",
      "pista",
    ]) {
      expect(normalizeAllergen(raw), raw).toBe("tree_nut");
      expect(normalizeAllergens([raw]), raw).toEqual(["tree_nut"]);
    }

    for (const raw of ["nut", "nuts"]) {
      const expanded = normalizeAllergens([raw]);
      expect(expanded, raw).toContain("tree_nut");
      expect(expanded, raw).toContain("peanut");
      expect(expanded, raw).toHaveLength(2);
    }

    for (const raw of ["paneer", "cheese", "butter", "ghee", "curd", "cream"]) {
      expect(normalizeAllergen(raw), raw).toBe("dairy");
      expect(normalizeAllergens([raw]), raw).toEqual(["dairy"]);
    }

    for (const raw of ["maida", "atta"]) {
      expect(normalizeAllergen(raw), raw).toBe("gluten");
      expect(normalizeAllergens([raw]), raw).toEqual(["gluten"]);
    }
  });

  it("strips allergy/intolerance/Hinglish wrappers and hyphens/underscores", () => {
    const cases: Array<[string, string[]]> = [
      ["peanut allergy", ["peanut"]],
      ["allergic to peanut", ["peanut"]],
      ["dairy intolerance", ["dairy"]],
      ["peanut-allergy", ["peanut"]],
      ["tree_nut_allergy", ["tree_nut"]],
      ["peanut se allergy", ["peanut"]],
      ["allergic to moongfali", ["peanut"]],
      ["kaju-allergy", ["tree_nut"]],
      ["paneer intolerance", ["dairy"]],
      ["maida ki allergy", ["gluten"]],
      ["nut allergy", ["tree_nut", "peanut"]],
    ];
    for (const [raw, expected] of cases) {
      const out = normalizeAllergens([raw]);
      for (const item of expected) {
        expect(out, raw).toContain(item);
      }
      expect(out, raw).toHaveLength(expected.length);
    }
  });
});

describe("Phase 1 Safety: tightenProfile & core tighten-only enforcement", () => {
  it("tightenProfile adds allergens (including synonyms) and tightens diet without ever loosening", () => {
    const nonvegClean = makeProfile({ diet: "nonveg", allergens: [] });
    const tightened = tightenProfile(nonvegClean, {
      exclude_allergens: ["moongfali", "paneer"],
      require_diet: "veg",
    });
    expect(tightened.diet).toBe("veg");
    expect(tightened.allergens).toEqual(["peanut", "dairy"]);

    const vegPeanut = makeProfile({ diet: "veg", allergens: ["peanut"] });
    const attemptedLoosen = tightenProfile(vegPeanut, {
      exclude_allergens: [],
      require_diet: "nonveg",
    });
    expect(attemptedLoosen.diet).toBe("veg");
    expect(attemptedLoosen.allergens).toEqual(["peanut"]);

    const jainProfile = makeProfile({ diet: "jain", allergens: ["dairy"] });
    expect(
      tightenProfile(jainProfile, { require_diet: "veg" }).diet,
    ).toBe("jain");
    expect(
      tightenProfile(vegPeanut, { require_diet: "jain" }).diet,
    ).toBe("jain");
  });

  it("enforces exclude_allergens and require_diet across searchRestaurants, getMenu, findSafeAlternatives, and curateMealCombo (and cannot loosen)", async () => {
    // 1. Profile has no peanut and nonveg; chat-stated overrides tighten all 4 discovery functions
    const openProfile = makeProfile({ diet: "nonveg", allergens: [] });
    const { db: openDb } = createPhase1StubDb({ profile: openProfile });

    const searchRes = await searchRestaurants(openDb, USER_ID, {
      exclude_allergens: ["moongfali"],
      require_diet: "jain",
    });
    const searchDishIds = searchRes.restaurants.flatMap((r) =>
      r.dishes.map((d) => d.id),
    );
    expect(searchDishIds).toContain("D_SAFE_JAIN");
    expect(searchDishIds).toContain("D_R2_SAFE");
    expect(searchDishIds).not.toContain("D_PEANUT");
    expect(searchDishIds).not.toContain("D_R2_PEANUT");
    expect(searchDishIds).not.toContain("D_VEG_NONJAIN");
    expect(searchDishIds).not.toContain("D_NONVEG");

    const menuRes = await getMenu(openDb, USER_ID, {
      restaurant_id: "R001",
      exclude_allergens: ["peanut"],
      require_diet: "jain",
      include_blocked: true,
    });
    expect(menuRes.dishes.map((d) => d.id)).toEqual(["D_SAFE_JAIN"]);
    expect(menuRes.blocked?.map((b) => b.id)).toEqual(
      expect.arrayContaining(["D_PEANUT", "D_VEG_NONJAIN", "D_NONVEG"]),
    );

    const altRes = await findSafeAlternatives(openDb, USER_ID, {
      dish_id: "D_PEANUT",
      exclude_allergens: ["moongfali"],
      require_diet: "veg",
    });
    expect(altRes.source_dish?.blocked_reason).toBeDefined();
    expect(altRes.same_restaurant.map((d) => d.id)).not.toContain("D_PEANUT");
    expect(altRes.same_restaurant.map((d) => d.id)).not.toContain("D_NONVEG");
    expect(altRes.city_wide.map((d) => d.id)).not.toContain("D_R2_PEANUT");
    expect(altRes.city_wide.map((d) => d.id)).toContain("D_R2_SAFE");

    const comboRes = await curateMealCombo(openDb, USER_ID, {
      budget: 500,
      servings: 2,
      exclude_allergens: ["peanut"],
      require_diet: "jain",
    });
    for (const item of comboRes.items) {
      expect(item.dish.allergens).not.toContain("peanut");
      expect(item.dish.veg_type).toBe("veg");
      expect(item.dish.jain_friendly).toBe(true);
    }

    // 2. Profile has veg + peanut; passing empty exclude_allergens or nonveg MUST NOT loosen
    const strictProfile = makeProfile({ diet: "veg", allergens: ["peanut"] });
    const { db: strictDb } = createPhase1StubDb({ profile: strictProfile });

    const strictSearch = await searchRestaurants(strictDb, USER_ID, {
      exclude_allergens: [],
      require_diet: "nonveg",
    });
    const strictSearchIds = strictSearch.restaurants.flatMap((r) =>
      r.dishes.map((d) => d.id),
    );
    expect(strictSearchIds).not.toContain("D_PEANUT");
    expect(strictSearchIds).not.toContain("D_R2_PEANUT");
    expect(strictSearchIds).not.toContain("D_NONVEG");

    const strictMenu = await getMenu(strictDb, USER_ID, {
      restaurant_id: "R001",
      exclude_allergens: [],
      require_diet: "nonveg",
    });
    expect(strictMenu.dishes.map((d) => d.id)).not.toContain("D_PEANUT");
    expect(strictMenu.dishes.map((d) => d.id)).not.toContain("D_NONVEG");

    const strictAlt = await findSafeAlternatives(strictDb, USER_ID, {
      dish_id: "D_SAFE_JAIN",
      exclude_allergens: [],
      require_diet: "nonveg",
    });
    expect(strictAlt.same_restaurant.map((d) => d.id)).not.toContain("D_PEANUT");
    expect(strictAlt.same_restaurant.map((d) => d.id)).not.toContain("D_NONVEG");
    expect(strictAlt.city_wide.map((d) => d.id)).not.toContain("D_R2_PEANUT");

    const strictCombo = await curateMealCombo(strictDb, USER_ID, {
      budget: 500,
      exclude_allergens: [],
      require_diet: "nonveg",
    });
    for (const item of strictCombo.items) {
      expect(item.dish.allergens).not.toContain("peanut");
      expect(item.dish.veg_type).toBe("veg");
    }
  });

  it("blocks tightened allergens/diet at addToCart, previewOrder, and placeOrder (and never loosens)", async () => {
    const openProfile = makeProfile({ diet: "nonveg", allergens: [] });
    const { db, getState } = createPhase1StubDb({ profile: openProfile });

    // addToCart blocks peanut when chat-stated allergen ("peanut" / "moongfali") is passed
    await expect(
      addToCart(db, USER_ID, {
        dish_id: "D_PEANUT",
        quantity: 1,
        exclude_allergens: ["peanut"],
      }),
    ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });

    await expect(
      addToCart(db, USER_ID, {
        dish_id: "D_PEANUT",
        quantity: 1,
        exclude_allergens: ["moongfali"],
      }),
    ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });

    await expect(
      addToCart(db, USER_ID, {
        dish_id: "D_NONVEG",
        quantity: 1,
        require_diet: "veg",
      }),
    ).rejects.toMatchObject({ code: "DIET_BLOCKED" });

    expect(getState().cartItemsState).toEqual([]);

    // Suppose D_PEANUT was added to cart BEFORE the user stated a peanut allergy in chat
    await addToCart(db, USER_ID, { dish_id: "D_PEANUT", quantity: 1 });

    // previewOrder with tightened allergen MUST block and NOT create a confirmation
    await expect(
      previewOrder(db, USER_ID, { exclude_allergens: ["peanut"] }),
    ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });
    await expect(
      previewOrder(db, USER_ID, { exclude_allergens: ["moongfali"] }),
    ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });
    expect(getState().confirmationRows).toHaveLength(0);

    // Suppose previewOrder ran before the allergy was mentioned, creating a valid confirmation
    const preview = await previewOrder(db, USER_ID);
    expect(preview.status).toBe("ready");
    expect(preview.confirmation_id).toBeTruthy();

    // placeOrder with tightened allergen MUST re-check cart inside transaction and block!
    await expect(
      placeOrder(db, USER_ID, preview.confirmation_id!, {
        exclude_allergens: ["peanut"],
      }),
    ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });
    await expect(
      placeOrder(db, USER_ID, preview.confirmation_id!, {
        exclude_allergens: ["moongfali"],
      }),
    ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });
    expect(getState().orderRows).toHaveLength(0);
    expect(getState().confirmationRows[0]?.usedAt).toBeNull();

    // Also verify require_diet tightening at previewOrder and placeOrder
    await addToCart(db, USER_ID, {
      dish_id: "D_VEG_NONJAIN",
      quantity: 1,
      replace_cart: true,
    });
    await expect(
      previewOrder(db, USER_ID, { require_diet: "jain" }),
    ).rejects.toMatchObject({ code: "DIET_BLOCKED" });
    const nonJainPreview = await previewOrder(db, USER_ID);
    await expect(
      placeOrder(db, USER_ID, nonJainPreview.confirmation_id!, {
        require_diet: "jain",
      }),
    ).rejects.toMatchObject({ code: "DIET_BLOCKED" });
    expect(getState().orderRows).toHaveLength(0);

    // Cannot loosen strict profile at addToCart / previewOrder / placeOrder
    const strictProfile = makeProfile({ diet: "veg", allergens: ["peanut"] });
    const { db: strictDb } = createPhase1StubDb({
      profile: strictProfile,
      cart: { userId: USER_ID, restaurantId: "R001", version: 1 },
      cartItemRows: [{ userId: USER_ID, dishId: "D_PEANUT", quantity: 1 }],
    });
    await expect(
      addToCart(strictDb, USER_ID, {
        dish_id: "D_NONVEG",
        quantity: 1,
        exclude_allergens: [],
        require_diet: "nonveg",
      }),
    ).rejects.toBeInstanceOf(CoreError);
    await expect(
      previewOrder(strictDb, USER_ID, {
        exclude_allergens: [],
        require_diet: "nonveg",
      }),
    ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });
  });
});

describe("Phase 1 Safety: /api/chat & runDirectConfirmOrAction contracts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRequestUser.mockResolvedValue({
      userId: USER_ID,
      authType: "cookie",
    });
    mocks.createMCPClient.mockRejectedValue(
      new Error("LLM MCP client should not be called on deterministic fast-paths"),
    );
  });

  it("re-checks cart with state.extra_allergens and state.stricter_diet before placeOrder on typed 'yes' and confirm_order action", async () => {
    const openProfile = makeProfile({ diet: "nonveg", allergens: [] });
    const stub = createPhase1StubDb({ profile: openProfile });
    activeMockDb = stub.db;

    await addToCart(stub.db, USER_ID, { dish_id: "D_PEANUT", quantity: 1 });
    const preview = await previewOrder(stub.db, USER_ID);

    // Typed "yes" in /api/chat with state.extra_allergens: ["peanut"] MUST block placeOrder
    const resTypedYes = await chatPost(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "yes" }],
          state: {
            extra_allergens: ["peanut"],
            pending_confirmation: {
              status: "ready",
              confirmation_id: preview.confirmation_id,
              total: preview.total,
              restaurant_name: preview.restaurant_name,
              expires_at: preview.expires_at,
            },
          },
        }),
      }),
    );

    const eventsYes = await readNdjsonEvents(resTypedYes);
    const errYes = eventsYes.find((e) => e.type === "error");
    expect(errYes?.data).toMatchObject({ code: "ALLERGEN_BLOCKED" });
    expect(stub.getState().orderRows).toHaveLength(0);

    // Explicit UI action confirm_order with state.extra_allergens: ["moongfali"] MUST block placeOrder
    const directEvents: Array<{ type: string; data: unknown }> = [];
    await runDirectConfirmOrAction({
      userId: USER_ID,
      sessionId: "sess-1",
      action: "confirm_order",
      confirmationId: preview.confirmation_id!,
      state: { extra_allergens: ["moongfali"] },
      emit: (e) => directEvents.push(e),
    });
    expect(directEvents.find((e) => e.type === "error")?.data).toMatchObject({
      code: "ALLERGEN_BLOCKED",
    });
    expect(stub.getState().orderRows).toHaveLength(0);
    expect(mocks.createMCPClient).not.toHaveBeenCalled();
  });

  it("enforces state.extra_allergens and state.stricter_diet on the 'usual' fast path", async () => {
    const openProfile = makeProfile({ diet: "nonveg", allergens: [] });
    const stub = createPhase1StubDb({
      profile: openProfile,
      orderRows: [
        {
          id: "ord_prev_1",
          userId: USER_ID,
          restaurantId: "R001",
          restaurantName: "Spice Bowl",
          status: "DELIVERED",
          itemsSnapshot: [
            {
              dish_id: "D_PEANUT",
              name: "Peanut Poha",
              price: 160,
              quantity: 1,
              veg_type: "veg",
              jain_friendly: true,
              spice_level: 1,
              allergens: ["peanut"],
              prep_minutes: 12,
            },
            {
              dish_id: "D_SAFE_JAIN",
              name: "Steamed Idli",
              price: 140,
              quantity: 1,
              veg_type: "veg",
              jain_friendly: true,
              spice_level: 1,
              allergens: [],
              prep_minutes: 10,
            },
          ],
          total: 300,
          addressSnapshot: "Bengaluru Central",
          etaMinutes: 20,
          confirmationId: "cfm_old",
          statusUpdatedAt: new Date(),
          createdAt: new Date(),
        },
      ],
    });
    activeMockDb = stub.db;

    const res = await chatPost(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "my usual" }],
          state: {
            extra_allergens: ["moongfali"],
            stricter_diet: "jain",
          },
        }),
      }),
    );

    const events = await readNdjsonEvents(res);
    const cartEvent = events.find((e) => e.type === "cart")?.data as {
      items: Array<{ dish_id: string }>;
    };
    expect(cartEvent.items.map((i) => i.dish_id)).toEqual(["D_SAFE_JAIN"]);

    const previewEvent = events.find((e) => e.type === "preview")?.data as {
      items: Array<{ dish_id: string }>;
    };
    expect(previewEvent.items.map((i) => i.dish_id)).toEqual(["D_SAFE_JAIN"]);
    expect(mocks.createMCPClient).not.toHaveBeenCalled();
  });

  it("cancel_confirmation clears pending confirmation without calling cancelOrder, while 'cancel my order' cancels placed order", async () => {
    const openProfile = makeProfile({ diet: "veg", allergens: [] });
    const stub = createPhase1StubDb({
      profile: openProfile,
      orderRows: [
        {
          id: "ord_placed_1",
          userId: USER_ID,
          restaurantId: "R001",
          restaurantName: "Spice Bowl",
          status: "PLACED",
          itemsSnapshot: [
            {
              dish_id: "D_SAFE_JAIN",
              name: "Steamed Idli",
              price: 140,
              quantity: 1,
              veg_type: "veg",
              jain_friendly: true,
              spice_level: 1,
              allergens: [],
              prep_minutes: 10,
            },
          ],
          total: 140,
          addressSnapshot: "Bengaluru Central",
          etaMinutes: 20,
          confirmationId: "cfm_used",
          statusUpdatedAt: new Date(),
          createdAt: new Date(),
        },
      ],
    });
    activeMockDb = stub.db;

    await addToCart(stub.db, USER_ID, { dish_id: "D_SAFE_JAIN", quantity: 1 });
    const preview = await previewOrder(stub.db, USER_ID);
    expect(stub.getState().confirmationRows).toHaveLength(1);

    const pendingPayload = {
      status: "ready" as const,
      confirmation_id: preview.confirmation_id,
      total: preview.total,
      restaurant_name: preview.restaurant_name,
      expires_at: preview.expires_at,
    };

    // Saying "cancel" (or "no" / "nope" / "nahi") with pending confirmation MUST clear confirmation and NOT cancel ord_placed_1
    for (const phrase of ["cancel", "no", "nope", "nahi"]) {
      // Re-create a pending confirmation before each sub-case
      const p = await previewOrder(stub.db, USER_ID);
      expect(stub.getState().confirmationRows.length).toBeGreaterThan(0);

      const res = await chatPost(
        new Request("http://localhost/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: [{ role: "user", content: phrase }],
            state: {
              extra_allergens: [],
              pending_confirmation: {
                ...pendingPayload,
                confirmation_id: p.confirmation_id,
              },
            },
          }),
        }),
      );

      const events = await readNdjsonEvents(res);
      expect(stub.getState().confirmationRows, phrase).toHaveLength(0);
      expect(stub.getState().orderRows[0]?.status, phrase).toBe("PLACED");
      const meta = events.find((e) => e.type === "meta")?.data as {
        state?: { pending_confirmation: unknown };
      };
      expect(meta?.state?.pending_confirmation, phrase).toBeNull();
      expect(events.at(-1)?.type).toBe("done");
    }

    // Explicit "cancel my order" MUST still cancel the placed order even when pending_confirmation exists
    const p2 = await previewOrder(stub.db, USER_ID);
    const resCancelOrder = await chatPost(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "cancel my order" }],
          state: {
            extra_allergens: [],
            pending_confirmation: {
              ...pendingPayload,
              confirmation_id: p2.confirmation_id,
            },
          },
        }),
      }),
    );
    const cancelEvents = await readNdjsonEvents(resCancelOrder);
    expect(stub.getState().orderRows[0]?.status).toBe("CANCELLED");
    expect(cancelEvents.some((e) => e.type === "order")).toBe(true);
    expect(mocks.createMCPClient).not.toHaveBeenCalled();
  });
});

describe("Fix 1: multi-word allergen normalization & enforcement", () => {
  it("normalizes 'dairy products', 'milk products', 'sea food', 'peanut butter', unknown multi-word allergens, and keeps 'coconut' separate", () => {
    expect(normalizeAllergens(["dairy products"])).toEqual(["dairy"]);
    expect(normalizeAllergens(["dairy product"])).toEqual(["dairy"]);
    expect(normalizeAllergens(["milk products"])).toEqual(["dairy"]);
    expect(normalizeAllergens(["dairy items"])).toEqual(["dairy"]);
    expect(normalizeAllergens(["milk item"])).toEqual(["dairy"]);
    expect(normalizeAllergens(["sea food"])).toEqual(["seafood"]);
    expect(normalizeAllergens(["sea_food"])).toEqual(["seafood"]);
    expect(normalizeAllergens(["peanut butter"])).toEqual(["peanut"]);
    expect(normalizeAllergens(["coconut"])).toEqual(["coconut"]);
    expect(normalizeAllergens(["coconut"])).not.toContain("tree_nut");

    const multiUnknown = normalizeAllergens(["sesame cashew paste"]);
    expect(multiUnknown).toContain("sesame_cashew_paste");
    expect(multiUnknown).toContain("tree_nut");

    const multiDairy = normalizeAllergens(["smoked cheese sauce"]);
    expect(multiDairy).toContain("smoked_cheese_sauce");
    expect(multiDairy).toContain("dairy");

    const multiNut = normalizeAllergens(["spicy peanut mix"]);
    expect(multiNut).toContain("spicy_peanut_mix");
    expect(multiNut).toContain("peanut");
  });

  it("blocks paneer, fish, and peanut dishes in searchRestaurants and addToCart for 'dairy products', 'milk products', 'sea food', and 'peanut butter'", async () => {
    const paneerDish: DishRecord = {
      id: "D_PANEER",
      restaurantId: "R001",
      name: "Paneer Tikka",
      vegType: "veg",
      jainFriendly: true,
      spiceLevel: 2,
      allergens: ["dairy"],
      price: 260,
      prepMinutes: 15,
      rating: 4.7,
    };
    const fishDish: DishRecord = {
      id: "D_FISH",
      restaurantId: "R001",
      name: "Fish Fry",
      vegType: "nonveg",
      jainFriendly: false,
      spiceLevel: 3,
      allergens: [],
      price: 320,
      prepMinutes: 18,
      rating: 4.5,
    };
    const peanutDish: DishRecord = {
      id: "D_PEANUT",
      restaurantId: "R001",
      name: "Peanut Chutney Dosa",
      vegType: "veg",
      jainFriendly: false,
      spiceLevel: 2,
      allergens: ["peanut"],
      price: 180,
      prepMinutes: 12,
      rating: 4.4,
    };

    const cases: Array<{ allergen: string; blockedDish: DishRecord }> = [
      { allergen: "dairy products", blockedDish: paneerDish },
      { allergen: "milk products", blockedDish: paneerDish },
      { allergen: "sea food", blockedDish: fishDish },
      { allergen: "peanut butter", blockedDish: peanutDish },
    ];

    for (const c of cases) {
      const stub = createPhase1StubDb({
        profile: makeProfile({ diet: "nonveg", allergens: [c.allergen] }),
        restaurants: [REST_1],
        dishes: [D_SAFE_JAIN, c.blockedDish],
      });

      const found = await searchRestaurants(stub.db, USER_ID, { limit: 5 });
      const returnedIds = found.restaurants.flatMap((r) =>
        r.dishes.map((d) => d.id),
      );
      expect(returnedIds, `search ${c.allergen}`).toContain(D_SAFE_JAIN.id);
      expect(returnedIds, `search ${c.allergen}`).not.toContain(
        c.blockedDish.id,
      );

      let err: unknown = null;
      try {
        await addToCart(stub.db, USER_ID, {
          dish_id: c.blockedDish.id,
          quantity: 1,
        });
      } catch (e) {
        err = e;
      }
      expect(err, `addToCart ${c.allergen}`).toBeInstanceOf(CoreError);
      expect((err as CoreError).code, `addToCart ${c.allergen}`).toBe(
        "ALLERGEN_BLOCKED",
      );
    }
  });
});
