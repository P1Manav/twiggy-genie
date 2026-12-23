import { and, asc, eq } from "drizzle-orm";
import type { DbClient } from "@/db";
import { cartItems, carts, dishes, restaurants } from "@/db/schema";
import { getHighValueThreshold, type VegType } from "./constants";
import { invalidatePendingConfirmations } from "./confirmation";
import { CoreError } from "./errors";
import { estimateEtaMinutes } from "./geo";
import {
  assertDishOrderable,
  getUnknownAllergens,
  toPublicRestaurant,
  type PublicRestaurant,
} from "./guardrails";
import { getProfileByUserId } from "./profile";

export interface CartItemView {
  dish_id: string;
  name: string;
  price: number;
  quantity: number;
  line_total: number;
  veg_type: VegType;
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
    .select({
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
    })
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId));

  const rows = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      name: dishes.name,
      price: dishes.price,
      vegType: dishes.vegType,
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
  },
): Promise<CartView> {
  if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > 50) {
    throw new CoreError(
      "VALIDATION_ERROR",
      "Quantity must be a whole number between 0 and 50.",
    );
  }

  const profile = await getProfileByUserId(db, userId);

  const [dish] = await db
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
    .select({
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
    })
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
