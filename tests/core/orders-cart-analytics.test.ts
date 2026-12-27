import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  addComboToCart,
  clearCart,
  computeBudgetOptimization,
  optimizeCartForBudget,
  type CartItemView,
} from "@/core/cart";
import {
  computeAgentUsageFromLogs,
  computeOrderAnalyticsFromRows,
  type AgentLogSummaryRow,
  type AnalyticsOrderRow,
} from "@/core/analytics";
import { CoreError } from "@/core/errors";
import type {
  DishRecord,
  RestaurantRecord,
  UserGuardrailProfile,
} from "@/core/guardrails";
import {
  advanceUserOrderStage,
  formatOrderReceiptMarkdown,
  getOrderReceipt,
  reorderOrder,
  type TrackedOrder,
} from "@/core/orders";
import {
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

const realRestaurants: RestaurantRecord[] = rawRestaurants.map((r) => ({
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

const realDishes: DishRecord[] = rawDishes.map((d) => ({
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

function makeProfile(
  overrides?: Partial<UserGuardrailProfile>,
): UserGuardrailProfile {
  return {
    userId: "00000000-0000-0000-0000-000000000001",
    city: "Bengaluru",
    address: "Bengaluru Central (default)",
    lat: 12.9716,
    lng: 77.5946,
    diet: "veg",
    allergens: [],
    defaultBudget: 400,
    ...overrides,
  };
}

function assertNoDescriptionKey(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) assertNoDescriptionKey(item);
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    expect(k).not.toBe("description");
    assertNoDescriptionKey(v);
  }
}

/**
 * Minimal Drizzle-compatible table-aware stub DB for testing core transaction & guardrail logic
 * without faking business outcomes.
 */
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

function createTableStubDb(state: {
  profile?: Record<string, unknown> | null;
  cart?: { userId: string; restaurantId: string | null; version: number } | null;
  cartItemRows?: Array<{ userId: string; dishId: string; quantity: number }>;
  dishRows?: DishRecord[];
  restaurantRows?: RestaurantRecord[];
  orderRows?: Array<Record<string, unknown>>;
  orderEventRows?: Array<Record<string, unknown>>;
  enforceOrderScope?: boolean;
}) {
  let txCalled = false;
  let forUpdateCalled = false;
  let executeCalls = 0;
  let cartState = state.cart ? { ...state.cart } : null;
  let cartItemsState = (state.cartItemRows ?? []).map((c) => ({ ...c }));
  let confirmationsDeleted = 0;

  const dishRows = state.dishRows ?? [];
  const restRows = state.restaurantRows ?? [];
  const orderRows = (state.orderRows ?? []).map((o) => ({ ...o }));
  const orderEventRows = (state.orderEventRows ?? []).map((e) => ({ ...e }));

  function filterOrdersByWhere(whereArg: unknown) {
    if (!state.enforceOrderScope) return orderRows.map((o) => ({ ...o }));
    const params = extractSqlParamValues(whereArg);
    return orderRows
      .filter(
        (o) =>
          (!params[0] || o.id === params[0]) &&
          (!params[1] || o.userId === params[1]),
      )
      .map((o) => ({ ...o }));
  }

  function makeExecutor() {
    return {
      execute: async () => {
        executeCalls += 1;
        return [];
      },
      select: (cols?: Record<string, unknown>) => ({
        from: (table: unknown) => {
          const resolveWhere = async (whereArg?: unknown) => {
            if (table === profiles) {
              return state.profile ? [state.profile] : [];
            }
            if (table === carts) {
              return cartState ? [cartState] : [];
            }
            if (table === restaurants) {
              return restRows;
            }
            if (table === dishes) {
              return dishRows;
            }
            if (table === orders) {
              return filterOrdersByWhere(whereArg);
            }
            if (table === orderEvents) {
              return orderEventRows;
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
                    allergens: d.allergens,
                  };
                });
              }
              return cartItemsState;
            }
            return [];
          };

          return {
            where: (whereArg?: unknown) => {
              const p = resolveWhere(whereArg);
              return Object.assign(p, {
                orderBy: () => resolveWhere(whereArg),
                for: (mode: string) => {
                  if (mode === "update") forUpdateCalled = true;
                  return resolveWhere(whereArg);
                },
              });
            },
            innerJoin: () => ({
              where: (whereArg?: unknown) => ({
                orderBy: () => resolveWhere(whereArg),
              }),
            }),
          };
        },
      }),
      delete: (table: unknown) => ({
        where: async () => {
          if (table === cartItems) {
            cartItemsState = [];
          } else if (table === confirmations) {
            confirmationsDeleted += 1;
          }
          return [];
        },
      }),
      update: (table: unknown) => ({
        set: (values: Record<string, unknown>) => ({
          where: (whereArg?: unknown) => {
            const applyUpdate = async () => {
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
              if (table === orders) {
                const params = extractSqlParamValues(whereArg);
                const matched = state.enforceOrderScope
                  ? orderRows.filter(
                      (o) =>
                        o.id === params[0] &&
                        o.userId === params[1] &&
                        (!params[2] || o.status === params[2]),
                    )
                  : orderRows;
                for (const o of matched) {
                  Object.assign(o, values);
                }
                return matched;
              }
              return [];
            };
            const p = applyUpdate();
            return Object.assign(p, {
              returning: () => p,
            });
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
            } else if (table === orderEvents) {
              for (const ev of arr) {
                orderEventRows.push({
                  id: orderEventRows.length + 1,
                  ...ev,
                });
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
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      txCalled = true;
      return fn(executor);
    },
  } as unknown as DbClient;

  return {
    db,
    getState: () => ({
      txCalled,
      forUpdateCalled,
      executeCalls,
      cartState,
      cartItemsState,
      confirmationsDeleted,
      orderRows,
      orderEventRows,
    }),
  };
}

describe("computeBudgetOptimization & optimizeCartForBudget", () => {
  it("returns consistent empty-cart result for default and explicit target budgets", () => {
    const profile = makeProfile({ defaultBudget: 500 });
    const resDefault = computeBudgetOptimization({
      profile,
      cartRestaurant: null,
      cartItems: [],
      sameRestaurantDishes: [],
      cityRestaurants: realRestaurants,
      cityDishes: realDishes,
    });
    expect(resDefault).toEqual({
      current_total: 0,
      target_budget: 500,
      within_budget: true,
      same_restaurant_swaps: [],
      cheaper_city_picks: [],
      warnings: ["Your cart is empty."],
    });

    const resCustom = computeBudgetOptimization({
      profile,
      cartRestaurant: null,
      cartItems: [],
      sameRestaurantDishes: [],
      cityRestaurants: realRestaurants,
      cityDishes: realDishes,
      targetBudget: 350,
    });
    expect(resCustom.target_budget).toBe(350);
    expect(resCustom.within_budget).toBe(true);
    expect(resCustom.warnings).toEqual(["Your cart is empty."]);
  });

  it("rejects invalid targetBudget values", async () => {
    const profile = makeProfile();
    for (const bad of [0, -50, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        computeBudgetOptimization({
          profile,
          cartRestaurant: null,
          cartItems: [],
          sameRestaurantDishes: [],
          cityRestaurants: [],
          cityDishes: [],
          targetBudget: bad,
        }),
      ).toThrowError(CoreError);
      try {
        computeBudgetOptimization({
          profile,
          cartRestaurant: null,
          cartItems: [],
          sameRestaurantDishes: [],
          cityRestaurants: [],
          cityDishes: [],
          targetBudget: bad,
        });
      } catch (e) {
        expect((e as CoreError).code).toBe("VALIDATION_ERROR");
      }
    }

    const { db } = createTableStubDb({
      profile: {
        userId: profile.userId,
        city: profile.city,
        address: profile.address,
        lat: profile.lat,
        lng: profile.lng,
        diet: profile.diet,
        allergens: profile.allergens,
        defaultBudget: profile.defaultBudget,
      },
      cart: null,
    });
    await expect(
      optimizeCartForBudget(db, profile.userId, 0),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    const emptyRes = await optimizeCartForBudget(db, profile.userId, 300);
    expect(emptyRes).toEqual({
      current_total: 0,
      target_budget: 300,
      within_budget: true,
      same_restaurant_swaps: [],
      cheaper_city_picks: [],
      warnings: ["Your cart is empty."],
    });
  });

  it("suggests safe same-restaurant swaps and cheaper city picks without leaking description or unsafe dishes", () => {
    const openBlrRest = realRestaurants.find(
      (r) =>
        r.city === "Bengaluru" &&
        r.isOpen &&
        realDishes.filter(
          (d) => d.restaurantId === r.id && d.vegType === "veg",
        ).length >= 3,
    )!;
    const restVegDishes = realDishes
      .filter((d) => d.restaurantId === openBlrRest.id && d.vegType === "veg")
      .sort((a, b) => b.price - a.price);

    const expensiveDish = restVegDishes[0]!;
    const profile = makeProfile({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut", "fish"],
      defaultBudget: Math.max(50, expensiveDish.price - 20),
    });

    const cartItemsView: CartItemView[] = [
      {
        dish_id: expensiveDish.id,
        name: expensiveDish.name,
        price: expensiveDish.price,
        quantity: 2,
        line_total: expensiveDish.price * 2,
        veg_type: expensiveDish.vegType,
        jain_friendly: expensiveDish.jainFriendly,
        spice_level: expensiveDish.spiceLevel,
        prep_minutes: expensiveDish.prepMinutes,
        allergens: expensiveDish.allergens,
      },
    ];

    const res = computeBudgetOptimization({
      profile,
      cartRestaurant: openBlrRest,
      cartItems: cartItemsView,
      sameRestaurantDishes: realDishes.filter(
        (d) => d.restaurantId === openBlrRest.id,
      ),
      cityRestaurants: realRestaurants.filter((r) => r.city === "Bengaluru"),
      cityDishes: realDishes,
      targetBudget: profile.defaultBudget,
      enforceOpenHours: false,
    });

    expect(res.current_total).toBe(expensiveDish.price * 2);
    expect(res.within_budget).toBe(false);
    expect(res.same_restaurant_swaps.length).toBeGreaterThan(0);
    for (const swap of res.same_restaurant_swaps) {
      expect(swap.replace_dish_id).toBe(expensiveDish.id);
      expect(swap.savings_per_unit).toBe(
        swap.replace_price - swap.with_dish.price,
      );
      expect(swap.savings_per_unit).toBeGreaterThan(0);
      expect(swap.with_dish.veg_type).toBe("veg");
      expect(swap.with_dish.allergens).not.toContain("peanut");
      expect(swap.with_dish.name).not.toMatch(/\bfish\b/i);
    }

    expect(res.cheaper_city_picks.length).toBeGreaterThan(0);
    for (const pick of res.cheaper_city_picks) {
      expect(pick.price).toBeLessThanOrEqual(profile.defaultBudget);
      expect(pick.price).toBeLessThan(res.current_total);
      expect(pick.restaurant_id).not.toBe(openBlrRest.id);
      expect(pick.veg_type).toBe("veg");
      expect(pick.allergens).not.toContain("peanut");
      expect(pick.name).not.toMatch(/\bfish\b/i);
    }
    assertNoDescriptionKey(res);
  });

  it("blocks same_restaurant_swaps when cart restaurant is closed", () => {
    const closedRest = realRestaurants.find(
      (r) => r.city === "Bengaluru" && !r.isOpen,
    )!;
    const closedDishes = realDishes.filter(
      (d) => d.restaurantId === closedRest.id,
    );
    const expensive = [...closedDishes].sort((a, b) => b.price - a.price)[0]!;
    const profile = makeProfile({ city: "Bengaluru", diet: "nonveg" });

    const res = computeBudgetOptimization({
      profile,
      cartRestaurant: closedRest,
      cartItems: [
        {
          dish_id: expensive.id,
          name: expensive.name,
          price: expensive.price,
          quantity: 1,
          line_total: expensive.price,
          veg_type: expensive.vegType,
          jain_friendly: expensive.jainFriendly,
          spice_level: expensive.spiceLevel,
          prep_minutes: expensive.prepMinutes,
          allergens: expensive.allergens,
        },
      ],
      sameRestaurantDishes: closedDishes,
      cityRestaurants: realRestaurants.filter((r) => r.city === "Bengaluru"),
      cityDishes: realDishes,
      targetBudget: 300,
      enforceOpenHours: false,
    });

    expect(res.same_restaurant_swaps).toEqual([]);
    expect(res.warnings.some((w) => /closed/i.test(w))).toBe(true);
    expect(res.cheaper_city_picks.length).toBeGreaterThan(0);
  });
});

describe("clearCart & addComboToCart", () => {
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

  const openRest: RestaurantRecord = {
    id: "R001",
    name: "Green Leaf",
    city: "Bengaluru",
    cuisine: "South Indian",
    lat: 12.97,
    lng: 77.59,
    rating: 4.5,
    openHours: "08:00-23:00",
    isOpen: true,
    priceBand: 2,
  };

  const safeDish1: DishRecord = {
    id: "D1",
    restaurantId: "R001",
    name: "Masala Dosa",
    vegType: "veg",
    jainFriendly: false,
    spiceLevel: 2,
    allergens: [],
    price: 120,
    prepMinutes: 15,
    rating: 4.6,
  };

  const safeDish2: DishRecord = {
    id: "D2",
    restaurantId: "R001",
    name: "Filter Coffee",
    vegType: "veg",
    jainFriendly: true,
    spiceLevel: 0,
    allergens: ["dairy"],
    price: 60,
    prepMinutes: 5,
    rating: 4.7,
  };

  const unsafeDish: DishRecord = {
    id: "D3",
    restaurantId: "R001",
    name: "Chicken Biryani",
    vegType: "nonveg",
    jainFriendly: false,
    spiceLevel: 3,
    allergens: [],
    price: 280,
    prepMinutes: 25,
    rating: 4.5,
  };

  const otherRestDish: DishRecord = {
    id: "D4",
    restaurantId: "R002",
    name: "Paneer Tikka",
    vegType: "veg",
    jainFriendly: false,
    spiceLevel: 3,
    allergens: ["dairy"],
    price: 240,
    prepMinutes: 20,
    rating: 4.4,
  };

  it("clearCart resets cart items, bumps version, invalidates confirmations, and handles missing cart row", async () => {
    const existing = createTableStubDb({
      profile: profileRow,
      cart: { userId: profileRow.userId, restaurantId: "R001", version: 3 },
      cartItemRows: [{ userId: profileRow.userId, dishId: "D1", quantity: 2 }],
    });
    const cleared = await clearCart(existing.db, profileRow.userId);
    expect(cleared).toEqual({
      restaurant: null,
      items: [],
      total: 0,
      eta_minutes: null,
      cart_version: 4,
      warnings: [],
    });
    expect(existing.getState().cartItemsState).toEqual([]);
    expect(existing.getState().cartState?.restaurantId).toBeNull();
    expect(existing.getState().confirmationsDeleted).toBe(1);

    const missing = createTableStubDb({
      profile: profileRow,
      cart: null,
    });
    const clearedMissing = await clearCart(missing.db, profileRow.userId);
    expect(clearedMissing.cart_version).toBe(0);
    expect(clearedMissing.items).toEqual([]);
    expect(missing.getState().confirmationsDeleted).toBe(1);
  });

  it("addComboToCart validates empty items, quantities, coalescing, and multi-restaurant rejection", async () => {
    const stub = createTableStubDb({
      profile: profileRow,
      dishRows: [safeDish1, safeDish2, otherRestDish],
      restaurantRows: [openRest],
    });

    await expect(
      addComboToCart(stub.db, profileRow.userId, { items: [] }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    await expect(
      addComboToCart(stub.db, profileRow.userId, {
        items: [{ dish_id: "D1", quantity: 0 }],
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    await expect(
      addComboToCart(stub.db, profileRow.userId, {
        items: [
          { dish_id: "D1", quantity: 30 },
          { dish_id: "D1", quantity: 25 },
        ],
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    await expect(
      addComboToCart(stub.db, profileRow.userId, {
        items: [
          { dish_id: "D1", quantity: 1 },
          { dish_id: "D4", quantity: 1 },
        ],
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    expect(stub.getState().txCalled).toBe(false);
  });

  it("addComboToCart runs assertDishOrderable on every item before mutating DB", async () => {
    const stub = createTableStubDb({
      profile: profileRow,
      dishRows: [safeDish1, unsafeDish],
      restaurantRows: [openRest],
    });

    await expect(
      addComboToCart(stub.db, profileRow.userId, {
        items: [
          { dish_id: "D1", quantity: 1 },
          { dish_id: "D3", quantity: 1 },
        ],
      }),
    ).rejects.toMatchObject({ code: "DIET_BLOCKED" });

    expect(stub.getState().txCalled).toBe(false);
  });

  it("addComboToCart coalesces duplicates, enforces DIFFERENT_RESTAURANT, and upserts same-restaurant items", async () => {
    const diffCart = createTableStubDb({
      profile: profileRow,
      cart: { userId: profileRow.userId, restaurantId: "R002", version: 2 },
      cartItemRows: [{ userId: profileRow.userId, dishId: "D4", quantity: 1 }],
      dishRows: [safeDish1, safeDish2],
      restaurantRows: [openRest],
    });

    await expect(
      addComboToCart(diffCart.db, profileRow.userId, {
        items: [{ dish_id: "D1", quantity: 1 }],
      }),
    ).rejects.toMatchObject({ code: "DIFFERENT_RESTAURANT" });

    const replaced = await addComboToCart(diffCart.db, profileRow.userId, {
      items: [
        { dish_id: "D1", quantity: 1 },
        { dish_id: "D1", quantity: 2 },
        { dish_id: "D2", quantity: 1 },
      ],
      replace_cart: true,
    });

    expect(replaced.restaurant?.id).toBe("R001");
    expect(replaced.cart_version).toBe(3);
    expect(replaced.items.find((i) => i.dish_id === "D1")?.quantity).toBe(3);
    expect(replaced.items.find((i) => i.dish_id === "D2")?.quantity).toBe(1);
    expect(replaced.total).toBe(120 * 3 + 60);
    expect(diffCart.getState().confirmationsDeleted).toBe(1);

    // Same restaurant without replace_cart adds onto existing quantity
    const sameCart = createTableStubDb({
      profile: profileRow,
      cart: { userId: profileRow.userId, restaurantId: "R001", version: 1 },
      cartItemRows: [{ userId: profileRow.userId, dishId: "D1", quantity: 2 }],
      dishRows: [safeDish1, safeDish2],
      restaurantRows: [openRest],
    });
    const merged = await addComboToCart(sameCart.db, profileRow.userId, {
      items: [
        { dish_id: "D1", quantity: 1 },
        { dish_id: "D2", quantity: 2 },
      ],
    });
    expect(merged.items.find((i) => i.dish_id === "D1")?.quantity).toBe(3);
    expect(merged.items.find((i) => i.dish_id === "D1")?.jain_friendly).toBe(false);
    expect(merged.items.find((i) => i.dish_id === "D2")?.quantity).toBe(2);
    expect(merged.items.find((i) => i.dish_id === "D2")?.jain_friendly).toBe(true);
    expect(merged.cart_version).toBe(2);
  });
});

describe("reorderOrder & getOrderReceipt / formatOrderReceiptMarkdown", () => {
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

  const openRest: RestaurantRecord = {
    id: "R001",
    name: "Green Leaf",
    city: "Bengaluru",
    cuisine: "South Indian",
    lat: 12.97,
    lng: 77.59,
    rating: 4.5,
    openHours: "08:00-23:00",
    isOpen: true,
    priceBand: 2,
  };

  const currentSafeDish: DishRecord = {
    id: "D1",
    restaurantId: "R001",
    name: "Idli Vada",
    vegType: "veg",
    jainFriendly: true,
    spiceLevel: 1,
    allergens: [],
    price: 110, // Price updated since past snapshot
    prepMinutes: 12,
    rating: 4.5,
  };

  const currentPeanutDish: DishRecord = {
    id: "D2",
    restaurantId: "R001",
    name: "Peanut Chutney Dosa",
    vegType: "veg",
    jainFriendly: false,
    spiceLevel: 2,
    allergens: ["peanut"],
    price: 140,
    prepMinutes: 15,
    rating: 4.4,
  };

  it("never wipes existing cart when 0 items pass guardrails (even with replaceCart: true)", async () => {
    const stub = createTableStubDb({
      profile: profileRow,
      cart: { userId: profileRow.userId, restaurantId: "R002", version: 5 },
      cartItemRows: [{ userId: profileRow.userId, dishId: "D1", quantity: 1 }],
      dishRows: [currentSafeDish, currentPeanutDish],
      restaurantRows: [openRest],
      orderRows: [
        {
          id: "ord_123",
          userId: profileRow.userId,
          restaurantId: "R001",
          restaurantName: "Green Leaf",
          status: "DELIVERED",
          total: 240,
          etaMinutes: 25,
          addressSnapshot: "Bengaluru Central",
          itemsSnapshot: [
            {
              dish_id: "D2",
              name: "Peanut Chutney Dosa",
              price: 120,
              quantity: 1,
              veg_type: "veg",
              jain_friendly: false,
              spice_level: 2,
              allergens: [], // snapshot had empty allergens, live dish now has peanut
              prep_minutes: 15,
            },
            {
              dish_id: "D_MISSING",
              name: "Discontinued Halwa",
              price: 120,
              quantity: 1,
              veg_type: "veg",
              jain_friendly: true,
              spice_level: 0,
              allergens: [],
              prep_minutes: 10,
            },
          ],
        },
      ],
    });

    const result = await reorderOrder(
      stub.db,
      profileRow.userId,
      "ord_123",
      true,
    );

    expect(stub.getState().txCalled).toBe(false);
    expect(result.added).toEqual([]);
    expect(result.skipped).toHaveLength(2);
    expect(result.skipped[0]!.reason).toMatch(/peanut/i);
    expect(result.skipped[1]!.reason).toBe("Dish no longer on menu");
    expect(result.cart.cart_version).toBe(5);
    expect(result.cart.items).toHaveLength(1);
  });

  it("adds safe items with live DB price and skips unsafe/deleted items", async () => {
    const stub = createTableStubDb({
      profile: profileRow,
      cart: null,
      dishRows: [currentSafeDish, currentPeanutDish],
      restaurantRows: [openRest],
      orderRows: [
        {
          id: "ord_mix",
          userId: profileRow.userId,
          restaurantId: "R001",
          restaurantName: "Green Leaf",
          status: "DELIVERED",
          total: 220,
          etaMinutes: 25,
          addressSnapshot: "Bengaluru Central",
          itemsSnapshot: [
            {
              dish_id: "D1",
              name: "Idli Vada",
              price: 90, // stale snapshot price
              quantity: 2,
              veg_type: "veg",
              jain_friendly: true,
              spice_level: 1,
              allergens: [],
              prep_minutes: 12,
            },
            {
              dish_id: "D2",
              name: "Peanut Chutney Dosa",
              price: 140,
              quantity: 1,
              veg_type: "veg",
              jain_friendly: false,
              spice_level: 2,
              allergens: [],
              prep_minutes: 15,
            },
          ],
        },
      ],
    });

    const res = await reorderOrder(stub.db, profileRow.userId, "ord_mix");
    expect(res.order_id).toBe("ord_mix");
    expect(res.restaurant_name).toBe("Green Leaf");
    expect(res.added).toEqual([
      {
        dish_id: "D1",
        name: "Idli Vada",
        quantity: 2,
        price: 110, // uses live Postgres price, not snapshot price 90
      },
    ]);
    expect(res.skipped).toHaveLength(1);
    expect(res.skipped[0]!.dish_id).toBe("D2");
    expect(res.cart.total).toBe(220);
    expect(stub.getState().confirmationsDeleted).toBe(1);
  });

  it("formats deterministic receipt Markdown with zero description leakage", async () => {
    const sampleOrder: TrackedOrder = {
      order_id: "ord_abc123",
      restaurant_id: "R001",
      restaurant_name: "Green Leaf",
      status: "DELIVERED",
      total: 280,
      address: "12 MG Road, Bengaluru",
      eta_minutes: 24,
      items: [
        { dish_id: "D1", name: "Idli Vada", price: 110, quantity: 2 },
        { dish_id: "D2", name: "Filter Coffee", price: 60, quantity: 1 },
      ],
      timeline: [
        {
          from: null,
          to: "PLACED",
          actor: "user",
          at: "2026-12-26T08:00:00.000Z",
        },
        {
          from: "PLACED",
          to: "DELIVERED",
          actor: "system",
          at: "2026-12-26T08:24:00.000Z",
        },
      ],
      created_at: "2026-12-26T08:00:00.000Z",
      status_updated_at: "2026-12-26T08:24:00.000Z",
    };

    const md = formatOrderReceiptMarkdown(sampleOrder);
    expect(md).toContain("ord_abc123");
    expect(md).toContain("Green Leaf");
    expect(md).toContain("DELIVERED");
    expect(md).toContain("12 MG Road, Bengaluru");
    expect(md).toContain("Idli Vada");
    expect(md).toContain("₹220");
    expect(md).toContain("**Total:** ₹280");
    expect(md).toContain("PLACED -> DELIVERED (system)");
    expect(md.toLowerCase()).not.toContain("description");
    expect(md).toBe(formatOrderReceiptMarkdown(sampleOrder));

    const { db } = createTableStubDb({ profile: profileRow });
    await expect(
      getOrderReceipt(db, profileRow.userId, "   "),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("computeOrderAnalyticsFromRows & computeAgentUsageFromLogs", () => {
  it("computes empty order analytics accurately", () => {
    expect(computeOrderAnalyticsFromRows([], 500)).toEqual({
      total_orders: 0,
      active_orders: 0,
      delivered_orders: 0,
      cancelled_orders: 0,
      total_spend: 0,
      avg_order_value: 0,
      avg_eta_minutes: null,
      within_budget_count: 0,
      default_budget: 500,
      top_restaurants: [],
      top_dishes: [],
    });
  });

  it("aggregates spend, status counts, budget adherence, top restaurants and dishes excluding cancelled orders from spend", () => {
    const rows: AnalyticsOrderRow[] = [
      {
        id: "o1",
        restaurantId: "R1",
        restaurantName: "Alpha Kitchen",
        status: "DELIVERED",
        total: 400,
        etaMinutes: 20,
        itemsSnapshot: [
          {
            dish_id: "D1",
            name: "Masala Dosa",
            price: 150,
            quantity: 2,
            veg_type: "veg",
            jain_friendly: false,
            spice_level: 2,
            allergens: [],
            prep_minutes: 15,
          },
          {
            dish_id: "D2",
            name: "Coffee",
            price: 100,
            quantity: 1,
            veg_type: "veg",
            jain_friendly: true,
            spice_level: 0,
            allergens: ["dairy"],
            prep_minutes: 5,
          },
        ],
      },
      {
        id: "o2",
        restaurantId: "R1",
        restaurantName: "Alpha Kitchen",
        status: "PREPARING",
        total: 600,
        etaMinutes: 30,
        itemsSnapshot: [
          {
            dish_id: "D1",
            name: "Masala Dosa",
            price: 150,
            quantity: 4,
            veg_type: "veg",
            jain_friendly: false,
            spice_level: 2,
            allergens: [],
            prep_minutes: 15,
          },
        ],
      },
      {
        id: "o3",
        restaurantId: "R2",
        restaurantName: "Beta Bites",
        status: "PLACED",
        total: 350,
        etaMinutes: 25,
        itemsSnapshot: [
          {
            dish_id: "D3",
            name: "Paneer Roll",
            price: 175,
            quantity: 2,
            veg_type: "veg",
            jain_friendly: false,
            spice_level: 2,
            allergens: ["dairy"],
            prep_minutes: 15,
          },
        ],
      },
      {
        id: "o4",
        restaurantId: "R3",
        restaurantName: "Cancelled Diner",
        status: "CANCELLED",
        total: 999,
        etaMinutes: 40,
        itemsSnapshot: [
          {
            dish_id: "D9",
            name: "Cancelled Dish",
            price: 999,
            quantity: 1,
            veg_type: "veg",
            jain_friendly: true,
            spice_level: 0,
            allergens: [],
            prep_minutes: 20,
          },
        ],
      },
    ];

    const analytics = computeOrderAnalyticsFromRows(rows, 500);
    expect(analytics.total_orders).toBe(4);
    expect(analytics.active_orders).toBe(2);
    expect(analytics.delivered_orders).toBe(1);
    expect(analytics.cancelled_orders).toBe(1);
    expect(analytics.total_spend).toBe(400 + 600 + 350);
    expect(analytics.avg_order_value).toBe(Math.round(1350 / 3));
    expect(analytics.avg_eta_minutes).toBe(25);
    expect(analytics.within_budget_count).toBe(2);
    expect(analytics.default_budget).toBe(500);
    expect(analytics.top_restaurants).toEqual([
      {
        restaurant_id: "R1",
        restaurant_name: "Alpha Kitchen",
        orders: 2,
        spend: 1000,
      },
      {
        restaurant_id: "R2",
        restaurant_name: "Beta Bites",
        orders: 1,
        spend: 350,
      },
    ]);
    expect(analytics.top_dishes).toEqual([
      { dish_id: "D1", name: "Masala Dosa", count: 6 },
      { dish_id: "D3", name: "Paneer Roll", count: 2 },
      { dish_id: "D2", name: "Coffee", count: 1 },
    ]);
  });

  it("aggregates agent logs for models, fallbacks, errors, latency, tokens, and tools", () => {
    expect(computeAgentUsageFromLogs([])).toEqual({
      total_turns: 0,
      fallback_turns: 0,
      error_turns: 0,
      avg_latency_ms: 0,
      total_prompt_tokens: 0,
      total_completion_tokens: 0,
      models: [],
      tools: [],
    });

    const logs: AgentLogSummaryRow[] = [
      {
        model: "llama-3.3-70b-versatile",
        promptTokens: 400,
        completionTokens: 120,
        latencyMs: 500,
        fallbackUsed: false,
        errorCode: null,
        toolCalls: [
          { name: "search_restaurants", ok: true, duration_ms: 40 },
          { name: "add_to_cart", ok: false, error_code: "ALLERGEN_BLOCKED" },
        ],
      },
      {
        model: "llama-3.1-8b-instant",
        promptTokens: 250,
        completionTokens: 80,
        latencyMs: 300,
        fallbackUsed: true,
        errorCode: "RATE_LIMITED",
        toolCalls: [{ name: "search_restaurants", ok: true, duration_ms: 35 }],
      },
      {
        model: "llama-3.3-70b-versatile",
        promptTokens: 350,
        completionTokens: 100,
        latencyMs: 400,
        fallbackUsed: false,
        errorCode: null,
        toolCalls: [{ name: "view_cart", ok: true, duration_ms: 15 }],
      },
    ];

    const summary = computeAgentUsageFromLogs(logs);
    expect(summary).toEqual({
      total_turns: 3,
      fallback_turns: 1,
      error_turns: 1,
      avg_latency_ms: 400,
      total_prompt_tokens: 1000,
      total_completion_tokens: 300,
      models: [
        { model: "llama-3.3-70b-versatile", count: 2 },
        { model: "llama-3.1-8b-instant", count: 1 },
      ],
      tools: [
        { name: "search_restaurants", calls: 2, ok_count: 2, err_count: 0 },
        { name: "add_to_cart", calls: 1, ok_count: 0, err_count: 1 },
        { name: "view_cart", calls: 1, ok_count: 1, err_count: 0 },
      ],
    });
  });
});

describe("advanceUserOrderStage", () => {
  const userA = "00000000-0000-0000-0000-00000000000a";
  const userB = "00000000-0000-0000-0000-00000000000b";

  function makeOrderRow(overrides?: Partial<Record<string, unknown>>) {
    const createdAt = new Date("2026-12-26T08:00:00.000Z");
    return {
      id: "ord_stage_1",
      userId: userA,
      restaurantId: "R001",
      restaurantName: "Green Leaf",
      status: "PLACED",
      itemsSnapshot: [
        {
          dish_id: "D1",
          name: "Masala Dosa",
          price: 120,
          quantity: 2,
          veg_type: "veg",
          jain_friendly: false,
          spice_level: 2,
          allergens: [],
          prep_minutes: 15,
        },
      ],
      total: 240,
      addressSnapshot: "Bengaluru Central",
      etaMinutes: 25,
      confirmationId: "cfm_123",
      statusUpdatedAt: createdAt,
      createdAt,
      cancelledAt: null,
      ...overrides,
    };
  }

  it("advances step-by-step from PLACED to DELIVERED inside transaction with FOR UPDATE and without calling advanceOrdersNow()", async () => {
    const createdAt = new Date("2026-12-26T08:00:00.000Z");
    const stub = createTableStubDb({
      enforceOrderScope: true,
      orderRows: [makeOrderRow()],
      orderEventRows: [
        {
          id: 1,
          orderId: "ord_stage_1",
          fromStatus: null,
          toStatus: "PLACED",
          actor: "user",
          createdAt,
        },
      ],
    });

    const expectedSequence = [
      ["PLACED", "ACCEPTED"],
      ["ACCEPTED", "PREPARING"],
      ["PREPARING", "OUT_FOR_DELIVERY"],
      ["OUT_FOR_DELIVERY", "DELIVERED"],
    ] as const;

    for (const [fromStatus, toStatus] of expectedSequence) {
      const result = await advanceUserOrderStage(stub.db, userA, "ord_stage_1");
      expect(result.order_id).toBe("ord_stage_1");
      expect(result.status).toBe(toStatus);
      expect(result.items).toEqual([
        { dish_id: "D1", name: "Masala Dosa", price: 120, quantity: 2 },
      ]);
      const lastEvent = result.timeline[result.timeline.length - 1]!;
      expect(lastEvent.from).toBe(fromStatus);
      expect(lastEvent.to).toBe(toStatus);
      expect(lastEvent.actor).toBe("user");
    }

    const state = stub.getState();
    expect(state.txCalled).toBe(true);
    expect(state.forUpdateCalled).toBe(true);
    // Must not call advanceOrdersNow() via db.execute
    expect(state.executeCalls).toBe(0);
    expect(state.orderEventRows).toHaveLength(5);

    // Terminal DELIVERED state rejects further advance with 409 INVALID_ORDER_STATE
    await expect(
      advanceUserOrderStage(stub.db, userA, "ord_stage_1"),
    ).rejects.toMatchObject({
      code: "INVALID_ORDER_STATE",
      status: 409,
    });
  });

  it("rejects CANCELLED terminal state with 409 INVALID_ORDER_STATE", async () => {
    const stub = createTableStubDb({
      enforceOrderScope: true,
      orderRows: [makeOrderRow({ id: "ord_cancelled", status: "CANCELLED" })],
    });

    await expect(
      advanceUserOrderStage(stub.db, userA, "ord_cancelled"),
    ).rejects.toMatchObject({
      code: "INVALID_ORDER_STATE",
      status: 409,
    });
    expect(stub.getState().orderEventRows).toHaveLength(0);
  });

  it("scopes strictly by userId and throws 404 NOT_FOUND for missing or foreign orders", async () => {
    const stub = createTableStubDb({
      enforceOrderScope: true,
      orderRows: [makeOrderRow({ id: "ord_user_a", userId: userA })],
    });

    await expect(
      advanceUserOrderStage(stub.db, userB, "ord_user_a"),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });

    await expect(
      advanceUserOrderStage(stub.db, userA, "ord_missing"),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });

    await expect(
      advanceUserOrderStage(stub.db, userA, "   "),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });

    expect(stub.getState().orderRows[0]!.status).toBe("PLACED");
  });
});
