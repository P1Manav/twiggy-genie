import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { DbClient } from "../db";
import {
  cartItems,
  carts,
  dishes,
  orderEvents,
  orders,
  restaurants,
  type OrderItemSnapshot,
} from "../db/schema";
import { viewCart, type CartView } from "./cart";
import {
  CANCELLABLE_STATUSES,
  getHighValueThreshold,
  getOrderStageSeconds,
  type Diet,
  type OrderStatus,
  type VegType,
} from "./constants";
import {
  computeItemsHash,
  consumeConfirmationAtomic,
  createConfirmationRecord,
  invalidatePendingConfirmations,
} from "./confirmation";
import { CoreError } from "./errors";
import { estimateEtaMinutes } from "./geo";
import {
  assertDishOrderable,
  tightenProfile,
  type TightenOverrides,
} from "./guardrails";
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

function generateOrderId(): string {
  return `ord_${crypto.randomBytes(8).toString("hex")}`;
}

export async function advanceOrdersNow(db: DbClient): Promise<void> {
  const stageSeconds = getOrderStageSeconds();
  try {
    await db.execute(sql`SELECT public.advance_orders(${stageSeconds})`);
  } catch {
    // Allow app to continue gracefully if SQL function hasn't been installed yet in a fresh DB
  }
}

export async function loadAndValidateCartSnapshot(
  executor: Pick<DbClient, "select">,
  userId: string,
  overrides?: TightenOverrides,
) {
  const baseProfile = await getProfileByUserId(executor as DbClient, userId);
  const profile = tightenProfile(baseProfile, overrides);

  const [cart] = await executor
    .select({
      userId: carts.userId,
      restaurantId: carts.restaurantId,
      version: carts.version,
    })
    .from(carts)
    .where(eq(carts.userId, userId));

  if (!cart || !cart.restaurantId) {
    throw new CoreError("EMPTY_CART", "Your cart is empty.", {
      hint: "Add at least one dish with add_to_cart before previewing or ordering.",
    });
  }

  const [rest] = await executor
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

  if (!rest) {
    throw new CoreError("NOT_FOUND", "Restaurant in cart no longer exists.");
  }

  const rows = await executor
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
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
    .orderBy(asc(cartItems.dishId));

  if (rows.length === 0) {
    throw new CoreError("EMPTY_CART", "Your cart is empty.", {
      hint: "Add at least one dish with add_to_cart before previewing or ordering.",
    });
  }

  const warnings = new Set<string>();
  const itemsSnapshot: OrderItemSnapshot[] = [];

  for (const r of rows) {
    const itemWarnings = assertDishOrderable({
      profile,
      restaurant: rest,
      dish: {
        id: r.dishId,
        restaurantId: rest.id,
        name: r.name,
        vegType: r.vegType as VegType,
        jainFriendly: r.jainFriendly,
        spiceLevel: r.spiceLevel,
        allergens: r.allergens,
        price: r.price,
        prepMinutes: r.prepMinutes,
        rating: r.rating,
      },
    });
    for (const w of itemWarnings) warnings.add(w);

    itemsSnapshot.push({
      dish_id: r.dishId,
      name: r.name,
      price: r.price,
      quantity: r.quantity,
      veg_type: r.vegType as VegType,
      jain_friendly: r.jainFriendly,
      spice_level: r.spiceLevel,
      allergens: [...r.allergens],
      prep_minutes: r.prepMinutes,
    });
  }

  const total = itemsSnapshot.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const maxPrep = Math.max(...itemsSnapshot.map((i) => i.prep_minutes));
  const etaMinutes = estimateEtaMinutes({
    maxPrepMinutes: maxPrep,
    userLat: profile.lat,
    userLng: profile.lng,
    restaurantLat: rest.lat,
    restaurantLng: rest.lng,
  });

  if (total > profile.defaultBudget) {
    warnings.add(
      `Order total (₹${total}) exceeds your default budget (₹${profile.defaultBudget}).`,
    );
  }

  const itemsHash = computeItemsHash(
    itemsSnapshot.map((i) => ({
      dish_id: i.dish_id,
      price: i.price,
      quantity: i.quantity,
    })),
  );

  return {
    profile,
    cart,
    rest,
    itemsSnapshot,
    total,
    etaMinutes,
    itemsHash,
    warnings: [...warnings],
  };
}

export async function previewOrder(
  db: DbClient,
  userId: string,
  input?: {
    max_total?: number;
    acknowledge_high_value?: boolean;
    exclude_allergens?: string[];
    require_diet?: Diet;
  },
) {
  // Guardrail check #2 (of 3)
  const snap = await loadAndValidateCartSnapshot(db, userId, {
    exclude_allergens: input?.exclude_allergens,
    require_diet: input?.require_diet,
  });

  if (input?.max_total !== undefined && snap.total > input.max_total) {
    throw new CoreError(
      "OVER_MAX_TOTAL",
      `Order total (₹${snap.total}) exceeds your limit of ₹${input.max_total}.`,
      { hint: "Remove items or swap for a lower-priced dish." },
    );
  }

  const threshold = getHighValueThreshold();
  if (snap.total > threshold && !input?.acknowledge_high_value) {
    return {
      status: "needs_high_value_confirmation" as const,
      confirmation_id: null,
      expires_at: null,
      restaurant_id: snap.rest.id,
      restaurant_name: snap.rest.name,
      items: snap.itemsSnapshot.map((i) => ({
        dish_id: i.dish_id,
        name: i.name,
        price: i.price,
        quantity: i.quantity,
        line_total: i.price * i.quantity,
      })),
      total: snap.total,
      address: snap.profile.address,
      eta_minutes: snap.etaMinutes,
      threshold,
      warnings: [
        ...snap.warnings,
        `Order total (₹${snap.total}) is above ₹${threshold}. Explicit high-value confirmation is required before a confirmation_id is issued.`,
      ],
    };
  }

  const { id, expiresAt } = await createConfirmationRecord(db, {
    userId,
    cartVersion: snap.cart.version,
    itemsHash: snap.itemsHash,
    addressSnapshot: snap.profile.address,
    total: snap.total,
    maxTotal: input?.max_total ?? null,
    highValueAcked: Boolean(input?.acknowledge_high_value),
  });

  return {
    status: "ready" as const,
    confirmation_id: id,
    expires_at: expiresAt.toISOString(),
    restaurant_id: snap.rest.id,
    restaurant_name: snap.rest.name,
    items: snap.itemsSnapshot.map((i) => ({
      dish_id: i.dish_id,
      name: i.name,
      price: i.price,
      quantity: i.quantity,
      line_total: i.price * i.quantity,
    })),
    total: snap.total,
    address: snap.profile.address,
    eta_minutes: snap.etaMinutes,
    warnings: snap.warnings,
  };
}

export async function placeOrder(
  db: DbClient,
  userId: string,
  confirmationId: string,
  overrides?: TightenOverrides,
) {
  const trimmedId = confirmationId.trim();
  if (!trimmedId) {
    throw new CoreError(
      "CONFIRMATION_INVALID",
      "A valid confirmation_id from preview_order is required.",
    );
  }

  return db.transaction(async (tx) => {
    // Lock cart row for this user to serialize concurrent double place_order attempts
    await tx.execute(
      sql`SELECT user_id FROM public.carts WHERE user_id = ${userId}::uuid FOR UPDATE`,
    );

    // Guardrail check #3 (of 3)
    const snap = await loadAndValidateCartSnapshot(tx, userId, overrides);

    // Atomically consume confirmation (checks user, unused, unexpired, cart_version, hash, address, total)
    const consumed = await consumeConfirmationAtomic(tx, {
      confirmationId: trimmedId,
      userId,
      cartVersion: snap.cart.version,
      itemsHash: snap.itemsHash,
      addressSnapshot: snap.profile.address,
      total: snap.total,
    });

    if (consumed.maxTotal !== null && snap.total > consumed.maxTotal) {
      throw new CoreError(
        "OVER_MAX_TOTAL",
        `Order total (₹${snap.total}) exceeds confirmed max_total (₹${consumed.maxTotal}).`,
      );
    }

    const threshold = getHighValueThreshold();
    if (snap.total > threshold && !consumed.highValueAcked) {
      throw new CoreError(
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `Order total (₹${snap.total}) exceeds ₹${threshold} and requires high-value acknowledgement.`,
      );
    }

    const orderId = generateOrderId();
    const now = new Date();

    await tx.insert(orders).values({
      id: orderId,
      userId,
      restaurantId: snap.rest.id,
      restaurantName: snap.rest.name,
      status: "PLACED",
      itemsSnapshot: snap.itemsSnapshot,
      total: snap.total,
      addressSnapshot: snap.profile.address,
      etaMinutes: snap.etaMinutes,
      confirmationId: consumed.id,
      statusUpdatedAt: now,
      createdAt: now,
    });

    await tx.insert(orderEvents).values({
      orderId,
      fromStatus: null,
      toStatus: "PLACED",
      actor: "user",
      createdAt: now,
    });

    await tx.delete(cartItems).where(eq(cartItems.userId, userId));
    await tx
      .update(carts)
      .set({
        restaurantId: null,
        version: snap.cart.version + 1,
        updatedAt: now,
      })
      .where(eq(carts.userId, userId));

    return {
      order_id: orderId,
      status: "PLACED" as OrderStatus,
      restaurant_id: snap.rest.id,
      restaurant_name: snap.rest.name,
      total: snap.total,
      address: snap.profile.address,
      eta_minutes: snap.etaMinutes,
      created_at: now.toISOString(),
    };
  });
}

export async function trackOrder(
  db: DbClient,
  userId: string,
  orderId?: string,
) {
  await advanceOrdersNow(db);

  const [order] = orderId
    ? await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId.trim()), eq(orders.userId, userId)))
    : await db
        .select()
        .from(orders)
        .where(eq(orders.userId, userId))
        .orderBy(desc(orders.createdAt))
        .limit(1);

  if (!order) {
    throw new CoreError("NOT_FOUND", "Order not found.", {
      hint: orderId
        ? "Check the order_id and try again."
        : "You have not placed any orders yet.",
    });
  }

  const events = await db
    .select({
      fromStatus: orderEvents.fromStatus,
      toStatus: orderEvents.toStatus,
      actor: orderEvents.actor,
      createdAt: orderEvents.createdAt,
    })
    .from(orderEvents)
    .where(eq(orderEvents.orderId, order.id))
    .orderBy(asc(orderEvents.createdAt), asc(orderEvents.id));

  return {
    order_id: order.id,
    restaurant_id: order.restaurantId,
    restaurant_name: order.restaurantName,
    status: order.status as OrderStatus,
    total: order.total,
    address: order.addressSnapshot,
    eta_minutes: order.etaMinutes,
    items: order.itemsSnapshot.map((i) => ({
      dish_id: i.dish_id,
      name: i.name,
      price: i.price,
      quantity: i.quantity,
    })),
    timeline: events.map((e) => ({
      from: e.fromStatus,
      to: e.toStatus,
      actor: e.actor,
      at: e.createdAt.toISOString(),
    })),
    created_at: order.createdAt.toISOString(),
    status_updated_at: order.statusUpdatedAt.toISOString(),
  };
}

export async function listOrders(db: DbClient, userId: string, limit = 20) {
  await advanceOrdersNow(db);

  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.createdAt))
    .limit(Math.min(Math.max(limit, 1), 50));

  return rows.map((o) => ({
    order_id: o.id,
    restaurant_id: o.restaurantId,
    restaurant_name: o.restaurantName,
    status: o.status as OrderStatus,
    total: o.total,
    eta_minutes: o.etaMinutes,
    items: o.itemsSnapshot,
    address: o.addressSnapshot,
    created_at: o.createdAt.toISOString(),
  }));
}

export async function cancelOrder(
  db: DbClient,
  userId: string,
  orderId: string,
) {
  await advanceOrdersNow(db);

  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId.trim()), eq(orders.userId, userId)));

    if (!order) {
      throw new CoreError("NOT_FOUND", "Order not found.");
    }

    if (!CANCELLABLE_STATUSES.includes(order.status as OrderStatus)) {
      throw new CoreError(
        "INVALID_ORDER_STATE",
        `Order cannot be cancelled while in status ${order.status}.`,
        { hint: "Orders can only be cancelled in PLACED or ACCEPTED status." },
      );
    }

    const now = new Date();
    const [updated] = await tx
      .update(orders)
      .set({
        status: "CANCELLED",
        statusUpdatedAt: now,
        cancelledAt: now,
      })
      .where(
        and(
          eq(orders.id, order.id),
          eq(orders.userId, userId),
          sql`${orders.status} IN ('PLACED', 'ACCEPTED')`,
        ),
      )
      .returning();

    if (!updated) {
      throw new CoreError(
        "INVALID_ORDER_STATE",
        "Order status changed and can no longer be cancelled.",
      );
    }

    await tx.insert(orderEvents).values({
      orderId: order.id,
      fromStatus: order.status,
      toStatus: "CANCELLED",
      actor: "user",
      createdAt: now,
    });

    return {
      order_id: order.id,
      status: "CANCELLED" as OrderStatus,
      previous_status: order.status as OrderStatus,
      cancelled_at: now.toISOString(),
    };
  });
}

/**
 * G2: Preference memory — find the user's most recent order (optionally matching restaurant).
 * Callers MUST re-run guardrails via addToCart before adding items to cart.
 */
export async function getUsualOrder(
  db: DbClient,
  userId: string,
  restaurantQuery?: string,
) {
  const rows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.userId, userId), sql`${orders.status} <> 'CANCELLED'`))
    .orderBy(desc(orders.createdAt))
    .limit(10);

  const q = restaurantQuery?.trim().toLowerCase() ?? "";
  const match = q
    ? rows.find(
        (r) =>
          r.restaurantName.toLowerCase().includes(q) ||
          r.restaurantId.toLowerCase() === q,
      )
    : rows[0];

  if (!match) return null;

  return {
    order_id: match.id,
    restaurant_id: match.restaurantId,
    restaurant_name: match.restaurantName,
    items: match.itemsSnapshot.map((i) => ({
      dish_id: i.dish_id,
      name: i.name,
      quantity: i.quantity,
      price: i.price,
    })),
    total: match.total,
    created_at: match.createdAt.toISOString(),
  };
}

export interface ReorderAddedItem {
  dish_id: string;
  name: string;
  quantity: number;
  price: number;
}

export interface ReorderSkippedItem {
  dish_id: string;
  name: string;
  reason: string;
}

export interface ReorderResult {
  order_id: string;
  restaurant_name: string;
  added: ReorderAddedItem[];
  skipped: ReorderSkippedItem[];
  cart: CartView;
}

export async function reorderOrder(
  db: DbClient,
  userId: string,
  orderId: string,
  replaceCart?: boolean,
): Promise<ReorderResult> {
  const trimmedOrderId = orderId.trim();
  if (!trimmedOrderId) {
    throw new CoreError("NOT_FOUND", "Order not found.", {
      hint: "Provide a valid order_id to reorder.",
    });
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, trimmedOrderId), eq(orders.userId, userId)));

  if (!order) {
    throw new CoreError("NOT_FOUND", "Order not found.", {
      hint: "Check the order_id and try again.",
    });
  }

  const profile = await getProfileByUserId(db, userId);

  const [rest] = await db
    .select(restaurantPublicCols)
    .from(restaurants)
    .where(eq(restaurants.id, order.restaurantId));

  // Coalesce snapshot items by dish_id preserving order
  const coalescedSnapshot: Array<{
    dish_id: string;
    name: string;
    quantity: number;
  }> = [];
  const snapshotIndexByDish = new Map<string, number>();

  for (const snapItem of order.itemsSnapshot) {
    const existingIdx = snapshotIndexByDish.get(snapItem.dish_id);
    if (existingIdx !== undefined) {
      coalescedSnapshot[existingIdx]!.quantity += snapItem.quantity;
    } else {
      snapshotIndexByDish.set(snapItem.dish_id, coalescedSnapshot.length);
      coalescedSnapshot.push({
        dish_id: snapItem.dish_id,
        name: snapItem.name,
        quantity: snapItem.quantity,
      });
    }
  }

  const snapshotDishIds = coalescedSnapshot.map((i) => i.dish_id);
  const currentDishes =
    snapshotDishIds.length > 0
      ? await db
          .select(dishPublicCols)
          .from(dishes)
          .where(inArray(dishes.id, snapshotDishIds))
      : [];

  const currentDishById = new Map(currentDishes.map((d) => [d.id, d]));

  const added: ReorderAddedItem[] = [];
  const skipped: ReorderSkippedItem[] = [];

  for (const snapItem of coalescedSnapshot) {
    const currentDish = currentDishById.get(snapItem.dish_id);
    if (!currentDish) {
      skipped.push({
        dish_id: snapItem.dish_id,
        name: snapItem.name,
        reason: "Dish no longer on menu",
      });
      continue;
    }

    if (!rest) {
      skipped.push({
        dish_id: currentDish.id,
        name: currentDish.name,
        reason: "Restaurant no longer available",
      });
      continue;
    }

    if (!Number.isInteger(snapItem.quantity) || snapItem.quantity < 1 || snapItem.quantity > 50) {
      skipped.push({
        dish_id: currentDish.id,
        name: currentDish.name,
        reason: "Quantity must be between 1 and 50",
      });
      continue;
    }

    try {
      assertDishOrderable({
        profile,
        restaurant: rest,
        dish: {
          ...currentDish,
          vegType: currentDish.vegType as VegType,
        },
      });
    } catch (err) {
      const reason =
        err instanceof CoreError
          ? err.message
          : "Dish failed current safety guardrails";
      skipped.push({
        dish_id: currentDish.id,
        name: currentDish.name,
        reason,
      });
      continue;
    }

    added.push({
      dish_id: currentDish.id,
      name: currentDish.name,
      quantity: snapItem.quantity,
      price: currentDish.price,
    });
  }

  // NEVER wipe an existing cart (even if replaceCart is true) if 0 items pass guardrails.
  if (added.length === 0 || !rest) {
    const currentCart = await viewCart(db, userId);
    return {
      order_id: order.id,
      restaurant_name: rest?.name ?? order.restaurantName,
      added: [],
      skipped,
      cart: currentCart,
    };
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

    if (!existingCart) {
      await tx.insert(carts).values({
        userId,
        restaurantId: rest.id,
        version: 1,
        updatedAt: now,
      });
      await tx.insert(cartItems).values(
        added.map((item) => ({
          userId,
          dishId: item.dish_id,
          quantity: item.quantity,
        })),
      );
    } else if (
      existingCart.restaurantId &&
      existingCart.restaurantId !== rest.id
    ) {
      if (!replaceCart) {
        throw new CoreError(
          "DIFFERENT_RESTAURANT",
          "Your cart already has items from another restaurant.",
          {
            hint: "Pass replace_cart: true to clear the current cart and reorder from this restaurant.",
          },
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
        added.map((item) => ({
          userId,
          dishId: item.dish_id,
          quantity: item.quantity,
        })),
      );
    } else {
      if (replaceCart) {
        await tx.delete(cartItems).where(eq(cartItems.userId, userId));
        await tx.insert(cartItems).values(
          added.map((item) => ({
            userId,
            dishId: item.dish_id,
            quantity: item.quantity,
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

        for (const item of added) {
          const nextQty = (existingQtyByDish.get(item.dish_id) ?? 0) + item.quantity;
          if (nextQty > 50) {
            throw new CoreError(
              "VALIDATION_ERROR",
              `Combined quantity for dish "${item.dish_id}" cannot exceed 50.`,
            );
          }
          await tx
            .insert(cartItems)
            .values({
              userId,
              dishId: item.dish_id,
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

  const cart = await viewCart(db, userId);
  return {
    order_id: order.id,
    restaurant_name: rest.name,
    added,
    skipped,
    cart,
  };
}

export type TrackedOrder = Awaited<ReturnType<typeof trackOrder>>;

export function formatOrderReceiptMarkdown(order: TrackedOrder): string {
  const lines: string[] = [
    `# Twiggy Genie Receipt — ${order.order_id}`,
    "",
    `- **Restaurant:** ${order.restaurant_name} (${order.restaurant_id})`,
    `- **Status:** ${order.status}`,
    `- **Placed At:** ${order.created_at}`,
    `- **Last Updated:** ${order.status_updated_at}`,
    `- **Estimated ETA:** ${order.eta_minutes} mins`,
    `- **Delivery Address:** ${order.address}`,
    "",
    "## Items",
    "",
    "| Item | Qty | Unit Price | Line Total |",
    "| --- | ---: | ---: | ---: |",
  ];

  for (const item of order.items) {
    const safeName = item.name.replace(/\|/g, "\\|");
    const lineTotal = item.price * item.quantity;
    lines.push(
      `| ${safeName} | ${item.quantity} | ₹${item.price} | ₹${lineTotal} |`,
    );
  }

  lines.push("", `**Total:** ₹${order.total}`, "", "## Timeline", "");

  if (order.timeline.length === 0) {
    lines.push("- No status events recorded.");
  } else {
    for (const ev of order.timeline) {
      const transition = ev.from ? `${ev.from} -> ${ev.to}` : ev.to;
      lines.push(`- ${ev.at} — ${transition} (${ev.actor})`);
    }
  }

  return lines.join("\n");
}

export async function getOrderReceipt(
  db: DbClient,
  userId: string,
  orderId: string,
): Promise<{
  order: TrackedOrder;
  receipt_markdown: string;
}> {
  const trimmed = orderId.trim();
  if (!trimmed) {
    throw new CoreError("VALIDATION_ERROR", "order_id is required.");
  }
  const order = await trackOrder(db, userId, trimmed);
  return {
    order,
    receipt_markdown: formatOrderReceiptMarkdown(order),
  };
}

const ORDER_NEXT_STAGE: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: "ACCEPTED",
  ACCEPTED: "PREPARING",
  PREPARING: "OUT_FOR_DELIVERY",
  OUT_FOR_DELIVERY: "DELIVERED",
};

export async function advanceUserOrderStage(
  db: DbClient,
  userId: string,
  orderId: string,
): Promise<TrackedOrder> {
  const trimmedId = orderId.trim();
  if (!trimmedId) {
    throw new CoreError("NOT_FOUND", "Order not found.", {
      hint: "Provide a valid order_id.",
    });
  }

  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, trimmedId), eq(orders.userId, userId)))
      .for("update");

    if (!order) {
      throw new CoreError("NOT_FOUND", "Order not found.", {
        hint: "Check the order_id and try again.",
      });
    }

    const previousStatus = order.status;
    const currentStatus = previousStatus as OrderStatus;
    const nextStatus = ORDER_NEXT_STAGE[currentStatus];
    if (!nextStatus) {
      throw new CoreError(
        "INVALID_ORDER_STATE",
        `Order cannot advance from terminal status ${previousStatus}.`,
        { hint: "Only active orders (PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY) can advance." },
      );
    }

    const now = new Date();
    const [updated] = await tx
      .update(orders)
      .set({
        status: nextStatus,
        statusUpdatedAt: now,
      })
      .where(
        and(
          eq(orders.id, order.id),
          eq(orders.userId, userId),
          eq(orders.status, previousStatus),
        ),
      )
      .returning();

    if (!updated) {
      throw new CoreError(
        "INVALID_ORDER_STATE",
        "Order status changed concurrently and could not be advanced.",
      );
    }

    await tx.insert(orderEvents).values({
      orderId: order.id,
      fromStatus: previousStatus,
      toStatus: nextStatus,
      actor: "user",
      createdAt: now,
    });

    const events = await tx
      .select({
        fromStatus: orderEvents.fromStatus,
        toStatus: orderEvents.toStatus,
        actor: orderEvents.actor,
        createdAt: orderEvents.createdAt,
      })
      .from(orderEvents)
      .where(eq(orderEvents.orderId, order.id))
      .orderBy(asc(orderEvents.createdAt), asc(orderEvents.id));

    return {
      order_id: updated.id,
      restaurant_id: updated.restaurantId,
      restaurant_name: updated.restaurantName,
      status: updated.status as OrderStatus,
      total: updated.total,
      address: updated.addressSnapshot,
      eta_minutes: updated.etaMinutes,
      items: updated.itemsSnapshot.map((i) => ({
        dish_id: i.dish_id,
        name: i.name,
        price: i.price,
        quantity: i.quantity,
      })),
      timeline: events.map((e) => ({
        from: e.fromStatus,
        to: e.toStatus,
        actor: e.actor,
        at: e.createdAt.toISOString(),
      })),
      created_at: updated.createdAt.toISOString(),
      status_updated_at: updated.statusUpdatedAt.toISOString(),
    };
  });
}
