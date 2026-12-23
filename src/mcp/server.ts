import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import {
  CoreError,
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  toCoreErrorPayload,
  trackOrder,
  viewCart,
} from "@/core";
import { getDb } from "@/db";

interface ToolCtx {
  http?: {
    authInfo?: { extra?: Record<string, unknown> };
    req?: { auth?: { extra?: Record<string, unknown> } };
  };
}

function getAuthedUserId(ctx: ToolCtx): string {
  const extra = ctx.http?.authInfo?.extra ?? ctx.http?.req?.auth?.extra;
  const userId = typeof extra?.userId === "string" ? extra.userId : null;
  if (!userId) {
    throw new CoreError("UNAUTHORIZED", "Missing authenticated user context.");
  }
  return userId;
}

function toolOk<T extends object>(payload: T) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: payload as Record<string, unknown>,
  };
}

function toolErr(err: unknown) {
  const { error } = toCoreErrorPayload(err);
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: JSON.stringify({ error }) }],
  };
}

const publicRestaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number(),
  eta_minutes: z.number().optional(),
});

const publicDishSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
});

const cartOutputSchema = z.object({
  restaurant: publicRestaurantSchema.nullable(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      price: z.number(),
      quantity: z.number(),
      line_total: z.number(),
      veg_type: z.enum(["veg", "egg", "nonveg"]),
      spice_level: z.number(),
      prep_minutes: z.number(),
      allergens: z.array(z.string()),
    }),
  ),
  total: z.number(),
  eta_minutes: z.number().nullable(),
  cart_version: z.number(),
  warnings: z.array(z.string()),
});

export function registerTwiggyTools(server: McpServer) {
  server.registerTool(
    "search_restaurants",
    {
      description:
        "Search open restaurants in the authenticated user's city at dish level. Automatically enforces the user's diet and allergens. Filter cuisine by the cuisine field (never restaurant name). Returns up to 5 restaurants with up to 3 safe matching dishes each.",
      inputSchema: z.object({
        query: z.string().max(120).nullish().describe("Dish name, restaurant name, or cuisine keyword."),
        cuisine: z.string().max(60).nullish().describe("Exact cuisine filter: South Indian, North Indian, Chinese, Biryani, Street Food, Healthy, Desserts, or Seafood."),
        veg_only: z.boolean().nullish().describe("Restrict results to vegetarian dishes."),
        max_price: z.number().int().positive().max(10000).nullish().describe("Maximum price per dish in INR."),
        min_rating: z.number().min(0).max(5).nullish().describe("Minimum restaurant rating (0-5)."),
        max_eta_minutes: z.number().int().positive().max(180).nullish().describe("Maximum estimated delivery ETA in minutes."),
        min_spice: z.number().int().min(0).max(5).nullish().describe("Minimum dish spice level (0-5)."),
        max_spice: z.number().int().min(0).max(5).nullish().describe("Maximum dish spice level (0-5)."),
        limit: z.number().int().min(1).max(5).nullish().describe("Max restaurants to return (1-5, default 5)."),
      }),
      outputSchema: z.object({
        city: z.string(),
        restaurants: z.array(
          publicRestaurantSchema.extend({
            dishes: z.array(publicDishSchema),
          }),
        ),
        total_matching_restaurants: z.number(),
        warnings: z.array(z.string()),
      }),
    },
    async (args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await searchRestaurants(getDb(), userId, {
          query: args.query ?? undefined,
          cuisine: args.cuisine ?? undefined,
          veg_only: args.veg_only ?? undefined,
          max_price: args.max_price ?? undefined,
          min_rating: args.min_rating ?? undefined,
          max_eta_minutes: args.max_eta_minutes ?? undefined,
          min_spice: args.min_spice ?? undefined,
          max_spice: args.max_spice ?? undefined,
          limit: args.limit ?? undefined,
        });
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  server.registerTool(
    "get_menu",
    {
      description:
        "Fetch paginated safe dishes for a specific restaurant id (e.g. R001). Always filters out dishes blocked by the user's diet or allergens and reports hidden_count. Set include_blocked=true to see why dishes were hidden.",
      inputSchema: z.object({
        restaurant_id: z.string().min(1).max(20).describe("Restaurant id, e.g. R001."),
        query: z.string().max(120).nullish().describe("Optional dish name search within this restaurant."),
        include_blocked: z.boolean().nullish().describe("Include blocked dishes and block reasons."),
        cursor: z.string().max(20).nullish().describe("Pagination cursor returned by previous call."),
      }),
      outputSchema: z.object({
        restaurant: publicRestaurantSchema,
        dishes: z.array(publicDishSchema),
        next_cursor: z.string().nullable(),
        total_safe_count: z.number(),
        hidden_count: z.number(),
        blocked: z
          .array(
            z.object({
              id: z.string(),
              name: z.string(),
              price: z.number(),
              code: z.string(),
              reason: z.string(),
            }),
          )
          .optional(),
        warnings: z.array(z.string()),
      }),
    },
    async (args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await getMenu(getDb(), userId, {
          restaurant_id: args.restaurant_id,
          query: args.query ?? undefined,
          include_blocked: args.include_blocked ?? undefined,
          cursor: args.cursor ?? undefined,
        });
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  server.registerTool(
    "add_to_cart",
    {
      description:
        "Set the quantity of a dish_id in the user's cart (quantity 0 removes it). Runs diet, allergen, open-state, and city guardrails. Only one restaurant is allowed per cart; pass replace_cart=true to switch restaurants.",
      inputSchema: z.object({
        dish_id: z.string().min(1).max(20).describe("Exact dish id, e.g. D0001."),
        quantity: z.number().int().min(0).max(50).describe("Target quantity (0 removes the dish)."),
        replace_cart: z.boolean().nullish().describe("Set true to clear existing cart and switch restaurants."),
      }),
      outputSchema: cartOutputSchema,
    },
    async (args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await addToCart(getDb(), userId, {
          dish_id: args.dish_id,
          quantity: args.quantity,
          replace_cart: args.replace_cart ?? undefined,
        });
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  server.registerTool(
    "view_cart",
    {
      description: "Return the authenticated user's current cart items, total in INR, ETA, and warnings.",
      inputSchema: z.object({}),
      outputSchema: cartOutputSchema,
    },
    async (_args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await viewCart(getDb(), userId);
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  server.registerTool(
    "preview_order",
    {
      description:
        "Re-validate all guardrails on the cart and issue a single-use confirmation_id (expires in 10 minutes) required by place_order. Enforces optional hard max_total. Orders above ₹2,000 return status='needs_high_value_confirmation' with no confirmation_id until acknowledge_high_value=true is explicitly passed.",
      inputSchema: z.object({
        max_total: z.number().int().positive().max(100000).nullish().describe("Hard maximum total in INR stated by the user."),
        acknowledge_high_value: z.boolean().nullish().describe("Set true only after the user explicitly re-confirms an order above ₹2,000."),
      }),
      outputSchema: z.object({
        status: z.enum(["ready", "needs_high_value_confirmation"]),
        confirmation_id: z.string().nullable(),
        expires_at: z.string().nullable(),
        restaurant_id: z.string(),
        restaurant_name: z.string(),
        items: z.array(
          z.object({
            dish_id: z.string(),
            name: z.string(),
            price: z.number(),
            quantity: z.number(),
            line_total: z.number(),
          }),
        ),
        total: z.number(),
        address: z.string(),
        eta_minutes: z.number(),
        threshold: z.number().optional(),
        warnings: z.array(z.string()),
      }),
    },
    async (args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await previewOrder(getDb(), userId, {
          max_total: args.max_total ?? undefined,
          acknowledge_high_value: args.acknowledge_high_value ?? undefined,
        });
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  server.registerTool(
    "place_order",
    {
      description:
        "Place the order using a valid, unexpired, single-use confirmation_id returned by preview_order. Re-runs all guardrails and consumes the confirmation_id atomically.",
      inputSchema: z.object({
        confirmation_id: z.string().min(1).max(200).describe("Confirmation id returned by preview_order."),
      }),
      outputSchema: z.object({
        order_id: z.string(),
        status: z.enum([
          "PLACED",
          "ACCEPTED",
          "PREPARING",
          "OUT_FOR_DELIVERY",
          "DELIVERED",
          "CANCELLED",
        ]),
        restaurant_id: z.string(),
        restaurant_name: z.string(),
        total: z.number(),
        address: z.string(),
        eta_minutes: z.number(),
        created_at: z.string(),
      }),
    },
    async (args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await placeOrder(getDb(), userId, args.confirmation_id);
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  server.registerTool(
    "track_order",
    {
      description: "Advance and retrieve live status, timeline, and ETA for an order (defaults to the user's latest order).",
      inputSchema: z.object({
        order_id: z.string().max(100).nullish().describe("Optional order id; defaults to latest order."),
      }),
      outputSchema: z.object({
        order_id: z.string(),
        restaurant_id: z.string(),
        restaurant_name: z.string(),
        status: z.enum([
          "PLACED",
          "ACCEPTED",
          "PREPARING",
          "OUT_FOR_DELIVERY",
          "DELIVERED",
          "CANCELLED",
        ]),
        total: z.number(),
        address: z.string(),
        eta_minutes: z.number(),
        items: z.array(
          z.object({
            dish_id: z.string(),
            name: z.string(),
            price: z.number(),
            quantity: z.number(),
          }),
        ),
        timeline: z.array(
          z.object({
            from: z.string().nullable(),
            to: z.string(),
            actor: z.string(),
            at: z.string(),
          }),
        ),
        created_at: z.string(),
        status_updated_at: z.string(),
      }),
    },
    async (args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await trackOrder(getDb(), userId, args.order_id ?? undefined);
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  server.registerTool(
    "cancel_order",
    {
      description: "Cancel an order. Allowed only while status is PLACED or ACCEPTED.",
      inputSchema: z.object({
        order_id: z.string().min(1).max(100).describe("Order id to cancel."),
      }),
      outputSchema: z.object({
        order_id: z.string(),
        status: z.enum([
          "PLACED",
          "ACCEPTED",
          "PREPARING",
          "OUT_FOR_DELIVERY",
          "DELIVERED",
          "CANCELLED",
        ]),
        previous_status: z.enum([
          "PLACED",
          "ACCEPTED",
          "PREPARING",
          "OUT_FOR_DELIVERY",
          "DELIVERED",
          "CANCELLED",
        ]),
        cancelled_at: z.string(),
      }),
    },
    async (args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await cancelOrder(getDb(), userId, args.order_id);
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );
}
