import { z } from "zod";
import {
  ProtocolError,
  ProtocolErrorCode,
  ResourceNotFoundError,
  ResourceTemplate,
  type McpServer,
} from "@modelcontextprotocol/server";
import {
  CoreError,
  addToCart,
  cancelOrder,
  clearCart,
  compareOptions,
  curateMealCombo,
  findSafeAlternatives,
  getCityFoodInsights,
  getMenu,
  getPublicProfile,
  getSafetyMatrix,
  listOrders,
  optimizeCartForBudget,
  placeOrder,
  previewOrder,
  reorderOrder,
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

function mapResourceError(uri: URL, err: unknown): never {
  if (err instanceof ProtocolError) {
    throw err;
  }
  if (err instanceof CoreError) {
    if (err.code === "NOT_FOUND") {
      throw new ResourceNotFoundError(uri.href, err.message);
    }
    if (err.code === "UNAUTHORIZED") {
      throw new ProtocolError(
        ProtocolErrorCode.InvalidRequest,
        `${err.code}: ${err.message}`,
        { code: err.code },
      );
    }
    throw new ProtocolError(
      ProtocolErrorCode.InvalidParams,
      `${err.code}: ${err.message}`,
      { code: err.code, ...(err.hint ? { hint: err.hint } : {}) },
    );
  }
  const msg = err instanceof Error ? err.message : "Failed to read resource.";
  throw new ProtocolError(ProtocolErrorCode.InternalError, msg);
}

function jsonResourceResult(uri: URL, payload: unknown) {
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: "application/json",
        text: JSON.stringify(payload),
      },
    ],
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
      jain_friendly: z.boolean(),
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

const excludeAllergensInput = z
  .array(z.string().min(1).max(40))
  .max(20)
  .nullish()
  .describe("Additional allergens to exclude beyond the user's saved profile (tighten-only).");

const requireDietInput = z
  .enum(["veg", "jain", "eggetarian", "nonveg"])
  .nullish()
  .describe("Optional stricter diet requirement (tighten-only; never loosens profile diet).");

export function registerTwiggyTools(server: McpServer) {
  server.registerTool(
    "search_restaurants",
    {
      description:
        "Search open restaurants in the authenticated user's city at dish level. Automatically enforces the user's diet and allergens. Filter cuisine by the cuisine field (never restaurant name). Returns up to 5 restaurants with up to 3 safe matching dishes each.",
      annotations: {
        title: "Search Restaurants",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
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
        exclude_allergens: excludeAllergensInput,
        require_diet: requireDietInput,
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
          exclude_allergens: args.exclude_allergens ?? undefined,
          require_diet: args.require_diet ?? undefined,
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
      annotations: {
        title: "Get Restaurant Menu",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.object({
        restaurant_id: z.string().min(1).max(20).describe("Restaurant id, e.g. R001."),
        query: z.string().max(120).nullish().describe("Optional dish name search within this restaurant."),
        include_blocked: z.boolean().nullish().describe("Include blocked dishes and block reasons."),
        cursor: z.string().max(20).nullish().describe("Pagination cursor returned by previous call."),
        exclude_allergens: excludeAllergensInput,
        require_diet: requireDietInput,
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
          exclude_allergens: args.exclude_allergens ?? undefined,
          require_diet: args.require_diet ?? undefined,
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
      annotations: {
        title: "Update Cart Item",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.object({
        dish_id: z.string().min(1).max(20).describe("Exact dish id, e.g. D0001."),
        quantity: z.number().int().min(0).max(50).nullish().describe("Target quantity (default 1; 0 removes the dish)."),
        replace_cart: z.boolean().nullish().describe("Set true to clear existing cart and switch restaurants."),
        exclude_allergens: excludeAllergensInput,
        require_diet: requireDietInput,
      }),
      outputSchema: cartOutputSchema,
    },
    async (args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await addToCart(getDb(), userId, {
          dish_id: args.dish_id,
          quantity: args.quantity ?? 1,
          replace_cart: args.replace_cart ?? undefined,
          exclude_allergens: args.exclude_allergens ?? undefined,
          require_diet: args.require_diet ?? undefined,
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
      annotations: {
        title: "View Cart",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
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
      annotations: {
        title: "Preview Order",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: z.object({
        max_total: z.number().int().positive().max(100000).nullish().describe("Hard maximum total in INR stated by the user."),
        acknowledge_high_value: z.boolean().nullish().describe("Set true only after the user explicitly re-confirms an order above ₹2,000."),
        exclude_allergens: excludeAllergensInput,
        require_diet: requireDietInput,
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
          exclude_allergens: args.exclude_allergens ?? undefined,
          require_diet: args.require_diet ?? undefined,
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
      annotations: {
        title: "Place Order",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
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
      annotations: {
        title: "Track Order",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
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
      annotations: {
        title: "Cancel Order",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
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

  server.registerTool(
    "curate_meal_combo",
    {
      description:
        "Curate a balanced, dietary-safe and allergen-safe multi-dish meal combo from a single open restaurant in the authenticated user's city within the specified budget and servings count.",
      annotations: {
        title: "Curate Meal Combo",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.object({
        budget: z.number().int().positive().max(100000).describe("Target total budget in INR."),
        servings: z.number().int().min(1).max(6).nullish().describe("Number of servings (1-6, default 1)."),
        cuisine: z.string().max(60).nullish().describe("Optional exact cuisine filter."),
        query: z.string().max(120).nullish().describe("Optional dish or keyword preference."),
        min_spice: z.number().int().min(0).max(5).nullish().describe("Minimum dish spice level (0-5)."),
        max_spice: z.number().int().min(0).max(5).nullish().describe("Maximum dish spice level (0-5)."),
        max_eta_minutes: z.number().int().positive().max(180).nullish().describe("Maximum estimated delivery ETA in minutes."),
        prefer_jain: z.boolean().nullish().describe("Prefer Jain-friendly dishes."),
        exclude_allergens: excludeAllergensInput,
        require_diet: requireDietInput,
      }),
      outputSchema: z.object({
        restaurant: publicRestaurantSchema,
        items: z.array(
          z.object({
            dish: publicDishSchema,
            quantity: z.number(),
            line_total: z.number(),
          }),
        ),
        total: z.number(),
        budget: z.number(),
        budget_remaining: z.number(),
        servings: z.number(),
        eta_minutes: z.number(),
        warnings: z.array(z.string()),
      }),
    },
    async (args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await curateMealCombo(getDb(), userId, {
          budget: args.budget,
          servings: args.servings ?? undefined,
          cuisine: args.cuisine ?? undefined,
          query: args.query ?? undefined,
          min_spice: args.min_spice ?? undefined,
          max_spice: args.max_spice ?? undefined,
          max_eta_minutes: args.max_eta_minutes ?? undefined,
          prefer_jain: args.prefer_jain ?? undefined,
          exclude_allergens: args.exclude_allergens ?? undefined,
          require_diet: args.require_diet ?? undefined,
        });
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  server.registerTool(
    "find_safe_alternatives",
    {
      description:
        "Find safe, compliant dish alternatives at the same open restaurant and across open restaurants in the user's city for a blocked dish_id or craving query.",
      annotations: {
        title: "Find Safe Alternatives",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.object({
        dish_id: z.string().min(1).max(20).nullish().describe("Blocked or unavailable dish id (e.g. D0001)."),
        query: z.string().max(120).nullish().describe("Craving or dish keyword to match safe alternatives."),
        cuisine: z.string().max(60).nullish().describe("Optional exact cuisine filter."),
        max_price: z.number().int().positive().max(10000).nullish().describe("Maximum price per dish in INR."),
        max_spice: z.number().int().min(0).max(5).nullish().describe("Maximum dish spice level (0-5)."),
        max_eta_minutes: z.number().int().positive().max(180).nullish().describe("Maximum estimated delivery ETA in minutes."),
        limit: z.number().int().min(1).max(20).nullish().describe("Max alternatives per section (1-20, default 8)."),
        exclude_allergens: excludeAllergensInput,
        require_diet: requireDietInput,
      }),
      outputSchema: z.object({
        source_dish: publicDishSchema
          .extend({
            restaurant_name: z.string(),
            blocked_reason: z.string().optional(),
          })
          .nullable(),
        same_restaurant: z.array(
          publicDishSchema.extend({
            restaurant_name: z.string(),
            eta_minutes: z.number(),
          }),
        ),
        city_wide: z.array(
          publicDishSchema.extend({
            restaurant_name: z.string(),
            cuisine: z.string(),
            eta_minutes: z.number(),
            rating: z.number(),
          }),
        ),
        warnings: z.array(z.string()),
      }),
    },
    async (args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await findSafeAlternatives(getDb(), userId, {
          dish_id: args.dish_id ?? undefined,
          query: args.query ?? undefined,
          cuisine: args.cuisine ?? undefined,
          max_price: args.max_price ?? undefined,
          max_spice: args.max_spice ?? undefined,
          max_eta_minutes: args.max_eta_minutes ?? undefined,
          limit: args.limit ?? undefined,
          exclude_allergens: args.exclude_allergens ?? undefined,
          require_diet: args.require_diet ?? undefined,
        });
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  server.registerTool(
    "compare_options",
    {
      description:
        "Compare 2 to 4 restaurants or dishes side by side on safety pass/fail, ETA, rating, cuisine, price range, safe dish counts, and spice range.",
      annotations: {
        title: "Compare Restaurants or Dishes",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.object({
        restaurant_ids: z.array(z.string().min(1).max(20)).max(4).nullish().describe("Up to 4 restaurant ids to compare."),
        dish_ids: z.array(z.string().min(1).max(20)).max(4).nullish().describe("Up to 4 dish ids to compare."),
      }),
      outputSchema: z.object({
        mode: z.enum(["restaurants", "dishes"]),
        restaurants: z.array(
          publicRestaurantSchema.extend({
            safe_dish_count: z.number(),
            blocked_dish_count: z.number(),
            min_safe_price: z.number().nullable(),
            avg_safe_price: z.number().nullable(),
            spice_range: z.tuple([z.number(), z.number()]).nullable(),
          }),
        ),
        dishes: z.array(
          publicDishSchema.extend({
            restaurant_name: z.string(),
            cuisine: z.string(),
            eta_minutes: z.number(),
            safe: z.boolean(),
            block_reason: z.string().optional(),
          }),
        ),
        warnings: z.array(z.string()),
      }),
    },
    async (args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await compareOptions(getDb(), userId, {
          restaurant_ids: args.restaurant_ids ?? undefined,
          dish_ids: args.dish_ids ?? undefined,
        });
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  server.registerTool(
    "get_city_insights",
    {
      description:
        "Return live food and safety insights for the authenticated user's city: open vs closed kitchens, safe dish counts, cuisine breakdown, price stats, fastest ETA, and top-rated safe restaurants.",
      annotations: {
        title: "Get City Food Insights",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.object({}),
      outputSchema: z.object({
        city: z.string(),
        open_restaurants: z.number(),
        closed_restaurants: z.number(),
        total_dishes: z.number(),
        safe_dishes: z.number(),
        cuisines: z.array(
          z.object({
            cuisine: z.string(),
            open_restaurants: z.number(),
            safe_dishes: z.number(),
            min_price: z.number().nullable(),
          }),
        ),
        price_stats: z.object({
          min: z.number().nullable(),
          avg: z.number().nullable(),
          max: z.number().nullable(),
        }),
        fastest_eta_minutes: z.number().nullable(),
        top_restaurants: z.array(publicRestaurantSchema),
        warnings: z.array(z.string()),
      }),
    },
    async (_args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await getCityFoodInsights(getDb(), userId);
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  server.registerTool(
    "clear_cart",
    {
      description: "Empty the authenticated user's cart and invalidate any pending order confirmations.",
      annotations: {
        title: "Clear Cart",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.object({}),
      outputSchema: cartOutputSchema,
    },
    async (_args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await clearCart(getDb(), userId);
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  server.registerTool(
    "reorder_past_order",
    {
      description:
        "Reorder items from a past order_id after re-running all current diet, allergen, open-state, and city guardrails. Reports added and skipped items.",
      annotations: {
        title: "Reorder Past Order",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: z.object({
        order_id: z.string().min(1).max(100).describe("Past order id to reorder (e.g. ord_...)."),
        replace_cart: z.boolean().nullish().describe("Set true to clear existing cart if it holds another restaurant."),
      }),
      outputSchema: z.object({
        order_id: z.string(),
        restaurant_name: z.string(),
        added: z.array(
          z.object({
            dish_id: z.string(),
            name: z.string(),
            quantity: z.number(),
            price: z.number(),
          }),
        ),
        skipped: z.array(
          z.object({
            dish_id: z.string(),
            name: z.string(),
            reason: z.string(),
          }),
        ),
        cart: cartOutputSchema,
      }),
    },
    async (args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await reorderOrder(
          getDb(),
          userId,
          args.order_id,
          args.replace_cart ?? undefined,
        );
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  server.registerTool(
    "optimize_cart_budget",
    {
      description:
        "Suggest cheaper dietary- and allergen-safe dish swaps within the cart's restaurant and cheaper safe picks across open kitchens in the user's city for an optional target_budget (defaults to user's default_budget).",
      annotations: {
        title: "Optimize Cart Budget",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.object({
        target_budget: z
          .number()
          .int()
          .positive()
          .max(100000)
          .nullish()
          .describe("Optional target budget in INR; defaults to the user's default_budget."),
      }),
      outputSchema: z.object({
        current_total: z.number(),
        target_budget: z.number(),
        within_budget: z.boolean(),
        same_restaurant_swaps: z.array(
          z.object({
            replace_dish_id: z.string(),
            replace_dish_name: z.string(),
            replace_price: z.number(),
            with_dish: publicDishSchema,
            savings_per_unit: z.number(),
          }),
        ),
        cheaper_city_picks: z.array(
          publicDishSchema.extend({
            restaurant_name: z.string(),
            eta_minutes: z.number(),
          }),
        ),
        warnings: z.array(z.string()),
      }),
    },
    async (args, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const result = await optimizeCartForBudget(
          getDb(),
          userId,
          args.target_budget ?? undefined,
        );
        return toolOk(result);
      } catch (err) {
        return toolErr(err);
      }
    },
  );

  // 6 MCP Resources (5 static + 1 template; read-only, user-scoped, zero restaurant description exposure)
  server.registerResource(
    "user-profile",
    "twiggy://profile",
    {
      title: "User Profile Summary",
      description: "Read-only city, dietary preference, allergens, delivery address, and default budget for the authenticated user.",
      mimeType: "application/json",
    },
    async (uri, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const profile = await getPublicProfile(getDb(), userId);
        return jsonResourceResult(uri, profile);
      } catch (err) {
        return mapResourceError(uri, err);
      }
    },
  );

  server.registerResource(
    "current-cart",
    "twiggy://cart",
    {
      title: "Current Cart",
      description: "Current cart items, subtotal in INR, ETA, and guardrail warnings for the authenticated user.",
      mimeType: "application/json",
    },
    async (uri, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const cart = await viewCart(getDb(), userId);
        return jsonResourceResult(uri, cart);
      } catch (err) {
        return mapResourceError(uri, err);
      }
    },
  );

  server.registerResource(
    "city-insights",
    "twiggy://city/insights",
    {
      title: "City Food & Safety Insights",
      description: "Live open kitchens, safe dish counts, cuisine breakdown, and price stats in the authenticated user's city.",
      mimeType: "application/json",
    },
    async (uri, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const insights = await getCityFoodInsights(getDb(), userId);
        return jsonResourceResult(uri, insights);
      } catch (err) {
        return mapResourceError(uri, err);
      }
    },
  );

  server.registerResource(
    "recent-orders",
    "twiggy://orders/recent",
    {
      title: "Recent Orders",
      description: "Up to 20 most recent orders for the authenticated user.",
      mimeType: "application/json",
    },
    async (uri, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const recentOrders = await listOrders(getDb(), userId, 20);
        return jsonResourceResult(uri, recentOrders);
      } catch (err) {
        return mapResourceError(uri, err);
      }
    },
  );

  server.registerResource(
    "safety-matrix",
    "twiggy://safety/matrix",
    {
      title: "Safety Audit Matrix",
      description:
        "Active dietary and allergen constraints, city safe-dish coverage, and current cart safety audit for the authenticated user.",
      mimeType: "application/json",
    },
    async (uri, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const matrix = await getSafetyMatrix(getDb(), userId);
        return jsonResourceResult(uri, matrix);
      } catch (err) {
        return mapResourceError(uri, err);
      }
    },
  );

  server.registerResource(
    "restaurant-menu",
    new ResourceTemplate("twiggy://restaurant/{id}/menu", { list: undefined }),
    {
      title: "Restaurant Safe Menu",
      description: "Safe menu dishes for a restaurant id, filtered by the authenticated user's diet and allergens.",
      mimeType: "application/json",
    },
    async (uri, variables, ctx) => {
      try {
        const userId = getAuthedUserId(ctx);
        const rawId = Array.isArray(variables.id) ? variables.id[0] : variables.id;
        const restaurantId = typeof rawId === "string" ? rawId.trim() : "";
        if (!restaurantId) {
          throw new CoreError("VALIDATION_ERROR", "Restaurant id is required.");
        }
        const menu = await getMenu(getDb(), userId, { restaurant_id: restaurantId });
        return jsonResourceResult(uri, menu);
      } catch (err) {
        return mapResourceError(uri, err);
      }
    },
  );

  // 4 MCP Prompts (all argsSchema fields use z.string() / z.string().optional() per wire contract)
  server.registerPrompt(
    "plan-safe-meal",
    {
      title: "Plan Safe Meal",
      description: "Plan a dietary-safe and allergen-safe meal combo within budget.",
      argsSchema: z.object({
        budget: z.string().optional().describe("Target budget in INR (e.g. '500')."),
        servings: z.string().optional().describe("Number of servings between 1 and 6 (e.g. '2')."),
        cuisine: z.string().optional().describe("Preferred cuisine (e.g. 'South Indian')."),
        spice_preference: z.string().optional().describe("Spice preference (e.g. 'mild', '2', 'spicy')."),
      }),
    },
    ({ budget: rawBudget, servings: rawServings, cuisine, spice_preference }) => {
      const parsedBudget = rawBudget?.trim() ? Number(rawBudget.trim()) : NaN;
      const budget =
        Number.isFinite(parsedBudget) && parsedBudget >= 1
          ? Math.floor(parsedBudget)
          : null;
      const parsedServings = rawServings?.trim() ? Number(rawServings.trim()) : NaN;
      const clampedServings =
        Number.isInteger(parsedServings) && parsedServings >= 1 && parsedServings <= 6
          ? parsedServings
          : 1;
      const budgetNote =
        budget !== null
          ? `₹${budget}`
          : "within the user's default budget (read from twiggy://profile)";

      const details = [
        `Target budget: ${budgetNote}`,
        `Servings: ${clampedServings}`,
        cuisine?.trim() ? `Cuisine preference: ${cuisine.trim()}` : null,
        spice_preference?.trim() ? `Spice preference: ${spice_preference.trim()}` : null,
      ]
        .filter(Boolean)
        .join("; ");

      return {
        description: "Safe meal planning workflow respecting diet, allergens, city, and budget.",
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: [
                `Plan a safe meal combo for me (${details}).`,
                "1. Check twiggy://profile and twiggy://city/insights (or call get_city_insights) to confirm diet, allergens, city, and budget.",
                "2. Call curate_meal_combo with the target budget, servings, and any cuisine or spice constraints (use max_spice/min_spice as needed).",
                "3. Present only the safe dishes, prices, ETA, and any warnings. Do not call place_order automatically; ask me to confirm before previewing or placing an order.",
              ].join("\n"),
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    "safe-substitute",
    {
      title: "Find Safe Substitute",
      description: "Find diet- and allergen-safe substitutes for a blocked dish or craving.",
      argsSchema: z.object({
        dish_or_craving: z.string().describe("Blocked dish id (e.g. 'D0001') or dish craving (e.g. 'biryani')."),
        max_price: z.string().optional().describe("Optional maximum dish price in INR (e.g. '350')."),
        max_spice: z.string().optional().describe("Optional maximum spice level 0-5 (e.g. '2')."),
      }),
    },
    ({ dish_or_craving, max_price, max_spice }) => {
      const target = dish_or_craving.trim();
      const isDishId = /^D\d+$/i.test(target);
      const parsedMaxPrice = max_price?.trim() ? Number(max_price.trim()) : NaN;
      const parsedMaxSpice = max_spice?.trim() ? Number(max_spice.trim()) : NaN;

      const constraints: string[] = [];
      if (Number.isFinite(parsedMaxPrice) && parsedMaxPrice >= 1) {
        constraints.push(`max_price=${Math.floor(parsedMaxPrice)}`);
      }
      if (Number.isInteger(parsedMaxSpice) && parsedMaxSpice >= 0 && parsedMaxSpice <= 5) {
        constraints.push(`max_spice=${parsedMaxSpice}`);
      }

      return {
        description: "Safe substitute discovery workflow.",
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: [
                `Find safe substitutes for ${isDishId ? `dish_id "${target}"` : `craving "${target}"`}${constraints.length ? ` (${constraints.join(", ")})` : ""}.`,
                `1. Call find_safe_alternatives using ${isDishId ? `dish_id="${target}"` : `query="${target}"`}${constraints.length ? ` with ${constraints.join(", ")}` : ""}.`,
                "2. If the source dish is blocked, briefly state the blocking reason and highlight safe alternatives at the same restaurant first, then city-wide open kitchens.",
                "3. Include dish ids, prices, spice levels, and ETAs so I can pick one to add to cart.",
              ].join("\n"),
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    "compare-city-options",
    {
      title: "Compare City Options",
      description: "Compare restaurants or dishes in the user's city side by side on safety, ETA, rating, and price.",
      argsSchema: z.object({
        targets: z.string().optional().describe("Comma-separated restaurant or dish ids (e.g. 'R001,R002'), or leave empty to compare top open kitchens."),
        cuisine: z.string().optional().describe("Optional cuisine filter when selecting options to compare."),
      }),
    },
    ({ targets, cuisine }) => {
      const ids = (targets ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const cuisineNote = cuisine?.trim() ? ` in cuisine "${cuisine.trim()}"` : "";

      return {
        description: "Side-by-side comparison of safe city dining options.",
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: [
                ids.length >= 2
                  ? `Compare these options side by side: ${ids.join(", ")}${cuisineNote}.`
                  : `Find and compare the top 2-4 safe open kitchens in my city${cuisineNote}.`,
                ids.length >= 2
                  ? "1. Call compare_options with those ids (split into restaurant_ids for R... and dish_ids for D...)."
                  : "1. Read twiggy://city/insights or call search_restaurants to pick 2-4 top open restaurants, then call compare_options with their restaurant_ids.",
                "2. Summarize safety pass/fail, safe vs blocked dish counts, min/avg safe prices, spice range, rating, and ETA in a concise comparison.",
              ].join("\n"),
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    "audit-cart-safety",
    {
      title: "Audit Cart Safety",
      description: "Audit active profile guardrails, cart safety matrix, and budget swap options.",
      argsSchema: z.object({
        target_budget: z.string().optional().describe("Optional target budget in INR (e.g. '400')."),
      }),
    },
    ({ target_budget: rawBudget }) => {
      const parsedBudget = rawBudget?.trim() ? Number(rawBudget.trim()) : NaN;
      const budget =
        Number.isFinite(parsedBudget) && parsedBudget >= 1
          ? Math.floor(parsedBudget)
          : null;
      const budgetArg = budget !== null ? ` with target_budget=${budget}` : "";

      return {
        description: "Comprehensive cart safety and budget audit workflow.",
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: [
                `Audit my active dietary/allergen guardrails, current cart safety, and budget options${budget !== null ? ` (target budget: ₹${budget})` : ""}.`,
                "1. Read twiggy://profile, twiggy://cart, and twiggy://safety/matrix to inspect active constraints, fail-closed allergens, city coverage, cart safety status, and warnings.",
                `2. Call optimize_cart_budget${budgetArg} to check whether the cart fits the budget and surface cheaper safe same-restaurant swaps or city-wide alternatives.`,
                "3. Summarize any warnings, allergen/spice risks, and recommended swaps clearly. Never call place_order automatically.",
              ].join("\n"),
            },
          },
        ],
      };
    },
  );
}
