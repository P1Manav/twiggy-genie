import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { DbClient } from "../db";
import { cartItems, carts, dishes, restaurants } from "../db/schema";
import {
  getHighValueThreshold,
  isEnforceOpenHoursEnabled,
  type Diet,
  type VegType,
} from "./constants";
import { invalidatePendingConfirmations } from "./confirmation";
import { CoreError } from "./errors";
import { estimateEtaMinutes } from "./geo";
import {
  assertDishOrderable,
  checkDishSafety,
  getUnknownAllergens,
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

export interface CartItemView {
  dish_id: string;
  name: string;
  price: number;
  quantity: number;
  line_total: number;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  prep_minutes: number;
  allergens: string[];
}

export interface CartView {
  restaurant: PublicRestaurant | null;
  items: CartItemView[];
  total: number;
  eta_minutes: number | null;
  cart_version: number;
  warnings: string[];
}

export async function viewCart(db: DbClient, userId: string): Promise<CartView> {
  const profile = await getProfileByUserId(db, userId);

  const [cart] = await db
    .select({
      userId: carts.userId,
      restaurantId: carts.restaurantId,
      version: carts.version,
    })
    .from(carts)
    .where(eq(carts.userId, userId));

  if (!cart || !cart.restaurantId) {
    return {
      restaurant: null,
      items: [],
      total: 0,
      eta_minutes: null,
      cart_version: cart?.version ?? 0,
      warnings: [],
    };
  }

  const [rest] = await db
    .select(restaurantPublicCols)
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId));

  const rows = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      name: dishes.name,
      price: dishes.price,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      spiceLevel: dishes.spiceLevel,
      prepMinutes: dishes.prepMinutes,
      allergens: dishes.allergens,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.userId, userId))
    .orderBy(asc(cartItems.addedAt), asc(cartItems.dishId));

  if (rows.length === 0 || !rest) {
    return {
      restaurant: null,
      items: [],
      total: 0,
      eta_minutes: null,
      cart_version: cart.version,
      warnings: [],
    };
  }

  const items: CartItemView[] = rows.map((r) => ({
    dish_id: r.dishId,
    name: r.name,
    price: r.price,
    quantity: r.quantity,
    line_total: r.price * r.quantity,
    veg_type: r.vegType as VegType,
    jain_friendly: Boolean(r.jainFriendly),
    spice_level: r.spiceLevel,
    prep_minutes: r.prepMinutes,
    allergens: [...r.allergens],
  }));

  const total = items.reduce((sum, i) => sum + i.line_total, 0);
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const eta = estimateEtaMinutes({
    maxPrepMinutes: maxPrep,
    userLat: profile.lat,
    userLng: profile.lng,
    restaurantLat: rest.lat,
    restaurantLng: rest.lng,
  });

  const warnings: string[] = [];
  for (const unknown of getUnknownAllergens(profile.allergens)) {
    warnings.push(
      `Allergen "${unknown}" is not tagged in the dataset; please verify with the restaurant.`,
    );
  }
  if (total > profile.defaultBudget) {
    warnings.push(
      `Cart total (₹${total}) exceeds your default budget (₹${profile.defaultBudget}).`,
    );
  }
  const threshold = getHighValueThreshold();
  if (total > threshold) {
    warnings.push(
      `High-value order: total (₹${total}) exceeds ₹${threshold} and requires extra confirmation.`,
    );
  }

  return {
    restaurant: toPublicRestaurant(rest, eta),
    items,
    total,
    eta_minutes: eta,
    cart_version: cart.version,
    warnings,
  };
}

export async function addToCart(
  db: DbClient,
  userId: string,
  input: {
    dish_id: string;
    quantity: number;
    replace_cart?: boolean;
    exclude_allergens?: string[];
    require_diet?: Diet;
  },
): Promise<CartView> {
  if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > 50) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "Quantity must be a whole number between 0 and 50.",
    );
  }

  const baseProfile = await getProfileByUserId(db, userId);
  const profile = tightenProfile(baseProfile, {
    exclude_allergens: input.exclude_allergens,
    require_diet: input.require_diet,
  });

  const [dish] = await db
    .select(dishPublicCols)
    .from(dishes)
    .where(eq(dishes.id, input.dish_id.trim()));

  if (!dish) {
    throw new CoreError(
      "NOT_FOUND",
      `Dish "${input.dish_id}" was not found.`,
      { hint: "Use search_restaurants or get_menu to find valid dish ids." },
    );
  }

  // Removal path (quantity === 0)
  if (input.quantity === 0) {
    await db
      .delete(cartItems)
      .where(and(eq(cartItems.userId, userId), eq(cartItems.dishId, dish.id)));

    const remaining = await db
      .select({ dishId: cartItems.dishId })
      .from(cartItems)
      .where(eq(cartItems.userId, userId));

    const [existingCart] = await db
      .select({ version: carts.version })
      .from(carts)
      .where(eq(carts.userId, userId));

    if (existingCart) {
      await db
        .update(carts)
        .set({
          restaurantId: remaining.length === 0 ? null : undefined,
          version: existingCart.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(carts.userId, userId));
    }

    await invalidatePendingConfirmations(db, userId);
    return viewCart(db, userId);
  }

  const [rest] = await db
    .select(restaurantPublicCols)
    .from(restaurants)
    .where(eq(restaurants.id, dish.restaurantId));

  if (!rest) {
    throw new CoreError("NOT_FOUND", "Restaurant for this dish was not found.");
  }

  // Guardrail check #1 (of 3: add_to_cart, preview_order, place_order)
  assertDishOrderable({
    profile,
    restaurant: rest,
    dish: {
      ...dish,
      vegType: dish.vegType as VegType,
    },
  });

  await db.transaction(async (tx) => {
    const [existingCart] = await tx
      .select({
        userId: carts.userId,
        restaurantId: carts.restaurantId,
        version: carts.version,
      })
      .from(carts)
      .where(eq(carts.userId, userId));

    if (!existingCart) {
      await tx.insert(carts).values({
        userId,
        restaurantId: rest.id,
        version: 1,
        updatedAt: new Date(),
      });
    } else if (
      existingCart.restaurantId &&
      existingCart.restaurantId !== rest.id
    ) {
      if (!input.replace_cart) {
        throw new CoreError(
          "DIFFERENT_RESTAURANT",
          "Your cart already has items from another restaurant.",
          { hint: "Pass replace_cart: true to clear the current cart and switch restaurants." },
        );
      }
      await tx.delete(cartItems).where(eq(cartItems.userId, userId));
      await tx
        .update(carts)
        .set({
          restaurantId: rest.id,
          version: existingCart.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(carts.userId, userId));
    } else {
      await tx
        .update(carts)
        .set({
          restaurantId: rest.id,
          version: existingCart.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(carts.userId, userId));
    }

    await tx
      .insert(cartItems)
      .values({
        userId,
        dishId: dish.id,
        quantity: input.quantity,
      })
      .onConflictDoUpdate({
        target: [cartItems.userId, cartItems.dishId],
        set: { quantity: input.quantity },
      });
  });

  // Any cart mutation invalidates pending confirmations.
  await invalidatePendingConfirmations(db, userId);

  return viewCart(db, userId);
}

export async function clearCart(db: DbClient, userId: string): Promise<CartView> {
  await getProfileByUserId(db, userId);

  const nextVersion = await db.transaction(async (tx) => {
    await tx.delete(cartItems).where(eq(cartItems.userId, userId));

    const [existingCart] = await tx
      .select({ version: carts.version })
      .from(carts)
      .where(eq(carts.userId, userId));

    let version = 0;
    if (existingCart) {
      version = existingCart.version + 1;
      await tx
        .update(carts)
        .set({
          restaurantId: null,
          version,
          updatedAt: new Date(),
        })
        .where(eq(carts.userId, userId));
    }

    await invalidatePendingConfirmations(tx as unknown as DbClient, userId);
    return version;
  });

  return {
    restaurant: null,
    items: [],
    total: 0,
    eta_minutes: null,
    cart_version: nextVersion,
    warnings: [],
  };
}

export async function addComboToCart(
  db: DbClient,
  userId: string,
  input: {
    items: Array<{ dish_id: string; quantity: number }>;
    replace_cart?: boolean;
  },
): Promise<CartView> {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "Combo items list cannot be empty.",
    );
  }

  const coalesced = new Map<string, number>();
  for (const entry of input.items) {
    const dishId = typeof entry.dish_id === "string" ? entry.dish_id.trim() : "";
    if (!dishId) {
      throw new CoreError(
        "VALIDATION_ERROR",
        "Each combo item must specify a valid dish_id.",
      );
    }
    if (!Number.isInteger(entry.quantity) || entry.quantity < 1 || entry.quantity > 50) {
      throw new CoreError(
        "VALIDATION_ERROR",
        "Each combo item quantity must be a whole number between 1 and 50.",
      );
    }
    const combined = (coalesced.get(dishId) ?? 0) + entry.quantity;
    if (combined > 50) {
      throw new CoreError(
        "VALIDATION_ERROR",
        `Combined quantity for dish "${dishId}" cannot exceed 50.`,
      );
    }
    coalesced.set(dishId, combined);
  }

  const profile = await getProfileByUserId(db, userId);
  const uniqueDishIds = [...coalesced.keys()];

  const dishRows = await db
    .select(dishPublicCols)
    .from(dishes)
    .where(inArray(dishes.id, uniqueDishIds));

  const dishById = new Map(dishRows.map((d) => [d.id, d]));
  for (const dishId of uniqueDishIds) {
    if (!dishById.has(dishId)) {
      throw new CoreError(
        "NOT_FOUND",
        `Dish "${dishId}" was not found.`,
        { hint: "Use search_restaurants or get_menu to find valid dish ids." },
      );
    }
  }

  const restIds = new Set(dishRows.map((d) => d.restaurantId));
  if (restIds.size !== 1) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "All combo items must belong to the same restaurant.",
    );
  }

  const [targetRestId] = [...restIds];
  const [rest] = await db
    .select(restaurantPublicCols)
    .from(restaurants)
    .where(eq(restaurants.id, targetRestId!));

  if (!rest) {
    throw new CoreError("NOT_FOUND", "Restaurant for combo items was not found.");
  }

  // Guardrail check #1 on EVERY combo item BEFORE mutating DB
  for (const dish of dishRows) {
    assertDishOrderable({
      profile,
      restaurant: rest,
      dish: {
        ...dish,
        vegType: dish.vegType as VegType,
      },
    });
  }

  await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT user_id FROM public.carts WHERE user_id = ${userId}::uuid FOR UPDATE`,
    );

    const [existingCart] = await tx
      .select({
        userId: carts.userId,
        restaurantId: carts.restaurantId,
        version: carts.version,
      })
      .from(carts)
      .where(eq(carts.userId, userId));

    const now = new Date();
    const entries = [...coalesced.entries()];

    if (!existingCart) {
      await tx.insert(carts).values({
        userId,
        restaurantId: rest.id,
        version: 1,
        updatedAt: now,
      });
      await tx.insert(cartItems).values(
        entries.map(([dishId, quantity]) => ({
          userId,
          dishId,
          quantity,
        })),
      );
    } else if (
      existingCart.restaurantId &&
      existingCart.restaurantId !== rest.id
    ) {
      if (!input.replace_cart) {
        throw new CoreError(
          "DIFFERENT_RESTAURANT",
          "Your cart already has items from another restaurant.",
          { hint: "Pass replace_cart: true to clear the current cart and switch restaurants." },
        );
      }
      await tx.delete(cartItems).where(eq(cartItems.userId, userId));
      await tx
        .update(carts)
        .set({
          restaurantId: rest.id,
          version: existingCart.version + 1,
          updatedAt: now,
        })
        .where(eq(carts.userId, userId));
      await tx.insert(cartItems).values(
        entries.map(([dishId, quantity]) => ({
          userId,
          dishId,
          quantity,
        })),
      );
    } else {
      if (input.replace_cart) {
        await tx.delete(cartItems).where(eq(cartItems.userId, userId));
        await tx.insert(cartItems).values(
          entries.map(([dishId, quantity]) => ({
            userId,
            dishId,
            quantity,
          })),
        );
      } else {
        const existingItems = await tx
          .select({
            dishId: cartItems.dishId,
            quantity: cartItems.quantity,
          })
          .from(cartItems)
          .where(eq(cartItems.userId, userId));

        const existingQtyByDish = new Map(
          existingItems.map((i) => [i.dishId, i.quantity]),
        );

        for (const [dishId, addQty] of entries) {
          const nextQty = (existingQtyByDish.get(dishId) ?? 0) + addQty;
          if (nextQty > 50) {
            throw new CoreError(
              "VALIDATION_ERROR",
              `Combined quantity for dish "${dishId}" cannot exceed 50.`,
            );
          }
          await tx
            .insert(cartItems)
            .values({
              userId,
              dishId,
              quantity: nextQty,
            })
            .onConflictDoUpdate({
              target: [cartItems.userId, cartItems.dishId],
              set: { quantity: nextQty },
            });
        }
      }

      await tx
        .update(carts)
        .set({
          restaurantId: rest.id,
          version: existingCart.version + 1,
          updatedAt: now,
        })
        .where(eq(carts.userId, userId));
    }

    await invalidatePendingConfirmations(tx as unknown as DbClient, userId);
  });

  return viewCart(db, userId);
}

export interface BudgetSwapSuggestion {
  replace_dish_id: string;
  replace_dish_name: string;
  replace_price: number;
  with_dish: PublicDish;
  savings_per_unit: number;
}

export interface CheaperCityPick extends PublicDish {
  restaurant_name: string;
  eta_minutes: number;
}

export interface BudgetOptimizationResult {
  current_total: number;
  target_budget: number;
  within_budget: boolean;
  same_restaurant_swaps: BudgetSwapSuggestion[];
  cheaper_city_picks: CheaperCityPick[];
  warnings: string[];
}

export function computeBudgetOptimization(params: {
  profile: UserGuardrailProfile;
  cartRestaurant: RestaurantRecord | null;
  cartItems: CartItemView[];
  sameRestaurantDishes: DishRecord[];
  cityRestaurants: RestaurantRecord[];
  cityDishes: DishRecord[];
  targetBudget?: number;
  enforceOpenHours?: boolean;
  now?: Date;
}): BudgetOptimizationResult {
  const { profile, cartRestaurant, cartItems: items } = params;

  if (
    params.targetBudget !== undefined &&
    (!Number.isFinite(params.targetBudget) || Math.floor(params.targetBudget) < 1)
  ) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "target_budget must be at least ₹1.",
    );
  }

  const targetBudget =
    params.targetBudget !== undefined
      ? Math.floor(params.targetBudget)
      : profile.defaultBudget;

  if (items.length === 0 || !cartRestaurant) {
    return {
      current_total: 0,
      target_budget: targetBudget,
      within_budget: true,
      same_restaurant_swaps: [],
      cheaper_city_picks: [],
      warnings: ["Your cart is empty."],
    };
  }

  const enforceOpenHours = params.enforceOpenHours ?? isEnforceOpenHoursEnabled();
  const now = params.now ?? new Date();
  const currentTotal = items.reduce((sum, i) => sum + i.line_total, 0);
  const withinBudget = currentTotal <= targetBudget;
  const warnings = new Set<string>();

  for (const unknown of getUnknownAllergens(profile.allergens)) {
    warnings.add(
      `Allergen "${unknown}" is not tagged in the dataset; matching names/cuisines are blocked conservatively.`,
    );
  }

  if (!withinBudget) {
    warnings.add(
      `Cart total (₹${currentTotal}) exceeds target budget (₹${targetBudget}) by ₹${currentTotal - targetBudget}.`,
    );
  }

  const cartInCity =
    cartRestaurant.city.toLowerCase() === profile.city.toLowerCase();
  const cartOpenCheck = evaluateRestaurantOpen({
    isOpenFlag: cartRestaurant.isOpen,
    openHours: cartRestaurant.openHours,
    enforceOpenHours,
    now,
  });

  const swaps: Array<{ suggestion: BudgetSwapSuggestion; totalSavings: number }> = [];
  if (!cartInCity) {
    warnings.add(
      `Current cart restaurant "${cartRestaurant.name}" is in ${cartRestaurant.city}, outside your city (${profile.city}).`,
    );
  } else if (!cartOpenCheck.open) {
    warnings.add(
      `Current cart restaurant "${cartRestaurant.name}" is closed (${cartOpenCheck.reason}).`,
    );
  } else {
    const safeSameRest = params.sameRestaurantDishes.filter(
      (d) =>
        d.restaurantId === cartRestaurant.id &&
        checkDishSafety(profile, d, cartRestaurant.cuisine).allowed,
    );

    const seenPairs = new Set<string>();
    const sortedCartItems = [...items].sort((a, b) => b.price - a.price);

    for (const cartItem of sortedCartItems) {
      const cheaperCandidates = safeSameRest
        .filter((d) => d.id !== cartItem.dish_id && d.price < cartItem.price)
        .sort(
          (a, b) =>
            a.price - b.price ||
            b.rating - a.rating ||
            a.id.localeCompare(b.id),
        )
        .slice(0, 2);

      for (const cand of cheaperCandidates) {
        const key = `${cartItem.dish_id}->${cand.id}`;
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);

        const savingsPerUnit = cartItem.price - cand.price;
        swaps.push({
          suggestion: {
            replace_dish_id: cartItem.dish_id,
            replace_dish_name: cartItem.name,
            replace_price: cartItem.price,
            with_dish: toPublicDish(cand),
            savings_per_unit: savingsPerUnit,
          },
          totalSavings: savingsPerUnit * cartItem.quantity,
        });
      }
    }
  }

  swaps.sort(
    (a, b) =>
      b.totalSavings - a.totalSavings ||
      b.suggestion.savings_per_unit - a.suggestion.savings_per_unit ||
      b.suggestion.with_dish.rating - a.suggestion.with_dish.rating ||
      a.suggestion.with_dish.id.localeCompare(b.suggestion.with_dish.id),
  );

  const openCityRests = new Map<string, RestaurantRecord>();
  for (const r of params.cityRestaurants) {
    if (r.city.toLowerCase() !== profile.city.toLowerCase()) continue;
    if (r.id === cartRestaurant.id) continue;
    const openState = evaluateRestaurantOpen({
      isOpenFlag: r.isOpen,
      openHours: r.openHours,
      enforceOpenHours,
      now,
    });
    if (!openState.open) continue;
    openCityRests.set(r.id, r);
  }

  const cityPickCandidates: Array<{
    pick: CheaperCityPick;
    restRating: number;
  }> = [];

  for (const d of params.cityDishes) {
    const rest = openCityRests.get(d.restaurantId);
    if (!rest) continue;
    if (d.price > targetBudget || d.price >= currentTotal) continue;

    const safety = checkDishSafety(profile, d, rest.cuisine);
    if (!safety.allowed) continue;

    const eta = estimateEtaMinutes({
      maxPrepMinutes: d.prepMinutes,
      userLat: profile.lat,
      userLng: profile.lng,
      restaurantLat: rest.lat,
      restaurantLng: rest.lng,
    });

    cityPickCandidates.push({
      pick: {
        ...toPublicDish(d),
        restaurant_name: rest.name,
        eta_minutes: eta,
      },
      restRating: rest.rating,
    });
  }

  cityPickCandidates.sort(
    (a, b) =>
      b.pick.rating - a.pick.rating ||
      b.restRating - a.restRating ||
      a.pick.price - b.pick.price ||
      a.pick.eta_minutes - b.pick.eta_minutes ||
      a.pick.id.localeCompare(b.pick.id),
  );

  const sameRestaurantSwaps = swaps.slice(0, 6).map((s) => s.suggestion);
  const cheaperCityPicks = cityPickCandidates.slice(0, 6).map((c) => c.pick);

  if (!withinBudget && sameRestaurantSwaps.length === 0 && cheaperCityPicks.length === 0) {
    warnings.add(
      `No cheaper safe alternatives within ₹${targetBudget} were found in ${profile.city}.`,
    );
  }

  return {
    current_total: currentTotal,
    target_budget: targetBudget,
    within_budget: withinBudget,
    same_restaurant_swaps: sameRestaurantSwaps,
    cheaper_city_picks: cheaperCityPicks,
    warnings: [...warnings],
  };
}

export async function optimizeCartForBudget(
  db: DbClient,
  userId: string,
  targetBudget?: number,
): Promise<BudgetOptimizationResult> {
  if (
    targetBudget !== undefined &&
    (!Number.isFinite(targetBudget) || Math.floor(targetBudget) < 1)
  ) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "target_budget must be at least ₹1.",
    );
  }

  const profile = await getProfileByUserId(db, userId);
  const effectiveTarget =
    targetBudget !== undefined
      ? Math.floor(targetBudget)
      : profile.defaultBudget;

  const [cart] = await db
    .select({
      userId: carts.userId,
      restaurantId: carts.restaurantId,
      version: carts.version,
    })
    .from(carts)
    .where(eq(carts.userId, userId));

  if (!cart || !cart.restaurantId) {
    return {
      current_total: 0,
      target_budget: effectiveTarget,
      within_budget: true,
      same_restaurant_swaps: [],
      cheaper_city_picks: [],
      warnings: ["Your cart is empty."],
    };
  }

  const [cartRest] = await db
    .select(restaurantPublicCols)
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId));

  const itemRows = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      name: dishes.name,
      price: dishes.price,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      spiceLevel: dishes.spiceLevel,
      prepMinutes: dishes.prepMinutes,
      allergens: dishes.allergens,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.userId, userId))
    .orderBy(asc(cartItems.addedAt), asc(cartItems.dishId));

  if (!cartRest || itemRows.length === 0) {
    return {
      current_total: 0,
      target_budget: effectiveTarget,
      within_budget: true,
      same_restaurant_swaps: [],
      cheaper_city_picks: [],
      warnings: ["Your cart is empty."],
    };
  }

  const currentItems: CartItemView[] = itemRows.map((r) => ({
    dish_id: r.dishId,
    name: r.name,
    price: r.price,
    quantity: r.quantity,
    line_total: r.price * r.quantity,
    veg_type: r.vegType as VegType,
    jain_friendly: Boolean(r.jainFriendly),
    spice_level: r.spiceLevel,
    prep_minutes: r.prepMinutes,
    allergens: [...r.allergens],
  }));

  const sameRestDishRows = await db
    .select(dishPublicCols)
    .from(dishes)
    .where(eq(dishes.restaurantId, cartRest.id))
    .orderBy(asc(dishes.price), asc(dishes.id));

  const cityRestRows = await db
    .select(restaurantPublicCols)
    .from(restaurants)
    .where(sql`lower(${restaurants.city}) = lower(${profile.city})`)
    .orderBy(sql`${restaurants.rating} DESC`, asc(restaurants.id));

  const cityRestIds = cityRestRows.map((r) => r.id);
  const cityDishRows =
    cityRestIds.length > 0
      ? await db
          .select(dishPublicCols)
          .from(dishes)
          .where(inArray(dishes.restaurantId, cityRestIds))
          .orderBy(sql`${dishes.rating} DESC`, asc(dishes.price), asc(dishes.id))
      : [];

  return computeBudgetOptimization({
    profile,
    cartRestaurant: cartRest,
    cartItems: currentItems,
    sameRestaurantDishes: sameRestDishRows.map((d) => ({
      ...d,
      vegType: d.vegType as VegType,
    })),
    cityRestaurants: cityRestRows,
    cityDishes: cityDishRows.map((d) => ({
      ...d,
      vegType: d.vegType as VegType,
    })),
    targetBudget: effectiveTarget,
  });
}
