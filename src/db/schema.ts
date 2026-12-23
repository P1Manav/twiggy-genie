import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export interface OrderItemSnapshot {
  dish_id: string;
  name: string;
  price: number;
  quantity: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
}

export interface ToolCallLogEntry {
  name: string;
  ok: boolean;
  duration_ms?: number;
  error_code?: string;
}

export const profiles = pgTable(
  "profiles",
  {
    userId: uuid("user_id").primaryKey(),
    email: text("email").notNull(),
    city: text("city").notNull(),
    address: text("address").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    diet: text("diet").notNull(),
    allergens: text("allergens")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    defaultBudget: integer("default_budget").notNull().default(500),
    isEvalUser: boolean("is_eval_user").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "profiles_diet_check",
      sql`${t.diet} IN ('veg', 'jain', 'eggetarian', 'nonveg')`,
    ),
    check("profiles_budget_check", sql`${t.defaultBudget} > 0`),
    index("profiles_city_idx").on(t.city),
  ],
);

export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    label: text("label").notNull(),
    tokenHash: text("token_hash").notNull(),
    tokenPrefix: text("token_prefix").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("api_tokens_hash_uidx").on(t.tokenHash),
    index("api_tokens_user_idx").on(t.userId),
  ],
);

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    // SECURITY: stored for auditing/verification only. Never selected by MCP or LLM queries.
    description: text("description").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: real("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (t) => [
    check("restaurants_price_band_check", sql`${t.priceBand} BETWEEN 1 AND 4`),
    check("restaurants_rating_check", sql`${t.rating} BETWEEN 0 AND 5`),
    index("restaurants_city_open_idx").on(t.city, t.isOpen),
    index("restaurants_city_cuisine_idx").on(t.city, t.cuisine),
  ],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    vegType: text("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: real("rating").notNull(),
  },
  (t) => [
    check("dishes_veg_type_check", sql`${t.vegType} IN ('veg', 'egg', 'nonveg')`),
    // Dataset actually contains spice_level 0..5 even though README states 1..5
    check("dishes_spice_level_check", sql`${t.spiceLevel} BETWEEN 0 AND 5`),
    check("dishes_price_check", sql`${t.price} > 0`),
    check("dishes_prep_minutes_check", sql`${t.prepMinutes} > 0`),
    check("dishes_rating_check", sql`${t.rating} BETWEEN 0 AND 5`),
    index("dishes_restaurant_idx").on(t.restaurantId),
    index("dishes_veg_type_idx").on(t.vegType),
    index("dishes_price_idx").on(t.price),
    index("dishes_spice_idx").on(t.spiceLevel),
    index("dishes_allergens_gin_idx").using("gin", t.allergens),
  ],
);

export const carts = pgTable("carts", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => profiles.userId, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id, {
    onDelete: "set null",
  }),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => carts.userId, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
    addedAt: timestamp("added_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.dishId] }),
    check("cart_items_quantity_check", sql`${t.quantity} > 0`),
  ],
);

export const confirmations = pgTable(
  "confirmations",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    cartVersion: integer("cart_version").notNull(),
    itemsHash: text("items_hash").notNull(),
    addressSnapshot: text("address_snapshot").notNull(),
    total: integer("total").notNull(),
    maxTotal: integer("max_total"),
    highValueAcked: boolean("high_value_acked").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("confirmations_total_check", sql`${t.total} > 0`),
    index("confirmations_user_expires_idx").on(t.userId, t.expiresAt),
  ],
);

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    restaurantName: text("restaurant_name").notNull(),
    status: text("status").notNull(),
    itemsSnapshot: jsonb("items_snapshot").$type<OrderItemSnapshot[]>().notNull(),
    total: integer("total").notNull(),
    addressSnapshot: text("address_snapshot").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    confirmationId: text("confirmation_id")
      .notNull()
      .references(() => confirmations.id),
    statusUpdatedAt: timestamp("status_updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "orders_status_check",
      sql`${t.status} IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')`,
    ),
    check("orders_total_check", sql`${t.total} > 0`),
    uniqueIndex("orders_confirmation_uidx").on(t.confirmationId),
    index("orders_user_created_idx").on(t.userId, t.createdAt),
    index("orders_status_updated_idx").on(t.status, t.statusUpdatedAt),
  ],
);

export const orderEvents = pgTable(
  "order_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    actor: text("actor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("order_events_actor_check", sql`${t.actor} IN ('system', 'user')`),
    index("order_events_order_idx").on(t.orderId, t.createdAt),
  ],
);

export const agentLogs = pgTable(
  "agent_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    sessionId: text("session_id").notNull(),
    model: text("model").notNull(),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    latencyMs: integer("latency_ms").notNull().default(0),
    toolCalls: jsonb("tool_calls")
      .$type<ToolCallLogEntry[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    fallbackUsed: boolean("fallback_used").notNull().default(false),
    errorCode: text("error_code"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("agent_logs_user_created_idx").on(t.userId, t.createdAt),
    index("agent_logs_session_idx").on(t.sessionId, t.createdAt),
  ],
);

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull().default(0),
});
