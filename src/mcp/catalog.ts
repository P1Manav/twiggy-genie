export type McpToolCategory = "Discovery" | "Cart" | "Orders" | "Guardrails";

export interface McpToolCatalogEntry {
  name: string;
  title: string;
  category: McpToolCategory;
  description: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  llmAllowed: boolean;
  sampleArgs: Record<string, unknown>;
}

export interface McpResourceCatalogEntry {
  name: string;
  uri: string;
  kind: "static" | "template";
  title: string;
  description: string;
  mimeType: "application/json";
  sampleUri?: string;
}

export interface McpPromptArgumentCatalogEntry {
  name: string;
  required: boolean;
  description: string;
}

export interface McpPromptCatalogEntry {
  name: string;
  title: string;
  description: string;
  arguments: McpPromptArgumentCatalogEntry[];
  sampleArgs: Record<string, string>;
}

export interface McpCatalog {
  tools: McpToolCatalogEntry[];
  resources: McpResourceCatalogEntry[];
  prompts: McpPromptCatalogEntry[];
}

export const MCP_TOOLS_CATALOG: McpToolCatalogEntry[] = [
  {
    name: "search_restaurants",
    title: "Search Restaurants",
    category: "Discovery",
    description:
      "Search open kitchens in the user's city at dish level with automatic diet and allergen filtering (omits hidden kitchen description).",
    readOnlyHint: true,
    destructiveHint: false,
    llmAllowed: true,
    sampleArgs: { cuisine: "South Indian", max_price: 300, limit: 4 },
  },
  {
    name: "get_menu",
    title: "Get Restaurant Menu",
    category: "Discovery",
    description:
      "Fetch paginated safe dishes for a restaurant id, with optional blocked-dish reasons (omits hidden description field).",
    readOnlyHint: true,
    destructiveHint: false,
    llmAllowed: true,
    sampleArgs: { restaurant_id: "R001", include_blocked: true },
  },
  {
    name: "add_to_cart",
    title: "Update Cart Item",
    category: "Cart",
    description:
      "Set dish quantity in the single-restaurant cart after running diet, allergen, city, and open-state guardrails.",
    readOnlyHint: false,
    destructiveHint: false,
    llmAllowed: true,
    sampleArgs: { dish_id: "D0001", quantity: 1 },
  },
  {
    name: "view_cart",
    title: "View Cart",
    category: "Cart",
    description:
      "Inspect the authenticated user's current cart items, subtotal in INR, ETA, and guardrail warnings.",
    readOnlyHint: true,
    destructiveHint: false,
    llmAllowed: true,
    sampleArgs: {},
  },
  {
    name: "preview_order",
    title: "Preview Order",
    category: "Guardrails",
    description:
      "Re-validate all guardrails on the cart, enforce optional max_total and >₹2,000 confirmation gate, and mint a single-use confirmation_id.",
    readOnlyHint: false,
    destructiveHint: false,
    llmAllowed: true,
    sampleArgs: { max_total: 500 },
  },
  {
    name: "place_order",
    title: "Place Order",
    category: "Orders",
    description:
      "Atomically consume a single-use confirmation_id, re-run all guardrails, and place the order. Excluded from the in-app LLM concierge.",
    readOnlyHint: false,
    destructiveHint: false,
    llmAllowed: false,
    sampleArgs: { confirmation_id: "cfm_example_token" },
  },
  {
    name: "track_order",
    title: "Track Order",
    category: "Orders",
    description:
      "Advance and retrieve live status, event timeline, and ETA for the specified or latest order.",
    readOnlyHint: true,
    destructiveHint: false,
    llmAllowed: true,
    sampleArgs: {},
  },
  {
    name: "cancel_order",
    title: "Cancel Order",
    category: "Orders",
    description:
      "Cancel an order while it is still in PLACED or ACCEPTED status.",
    readOnlyHint: false,
    destructiveHint: true,
    llmAllowed: true,
    sampleArgs: { order_id: "ord_example_id" },
  },
  {
    name: "curate_meal_combo",
    title: "Curate Meal Combo",
    category: "Discovery",
    description:
      "Build a balanced, diet- and allergen-safe multi-dish combo from one open kitchen within budget and servings.",
    readOnlyHint: true,
    destructiveHint: false,
    llmAllowed: true,
    sampleArgs: { budget: 500, servings: 2, cuisine: "South Indian" },
  },
  {
    name: "find_safe_alternatives",
    title: "Find Safe Alternatives",
    category: "Guardrails",
    description:
      "Find compliant dish substitutes at the same restaurant and across open kitchens in the user's city.",
    readOnlyHint: true,
    destructiveHint: false,
    llmAllowed: true,
    sampleArgs: { query: "biryani", max_price: 350 },
  },
  {
    name: "compare_options",
    title: "Compare Restaurants or Dishes",
    category: "Discovery",
    description:
      "Compare 2 to 4 restaurants or dishes side by side on safety pass/fail, safe dish counts, price range, spice range, rating, and ETA.",
    readOnlyHint: true,
    destructiveHint: false,
    llmAllowed: true,
    sampleArgs: { restaurant_ids: ["R001", "R002"] },
  },
  {
    name: "get_city_insights",
    title: "Get City Food Insights",
    category: "Discovery",
    description:
      "Summarize open vs closed kitchens, safe dish counts, cuisine breakdown, price stats, and fastest ETA in the user's city.",
    readOnlyHint: true,
    destructiveHint: false,
    llmAllowed: true,
    sampleArgs: {},
  },
  {
    name: "clear_cart",
    title: "Clear Cart",
    category: "Cart",
    description:
      "Empty the authenticated user's cart and invalidate pending confirmations. Excluded from the in-app LLM concierge.",
    readOnlyHint: false,
    destructiveHint: true,
    llmAllowed: false,
    sampleArgs: {},
  },
  {
    name: "reorder_past_order",
    title: "Reorder Past Order",
    category: "Orders",
    description:
      "Re-add items from a past order after re-checking current diet, allergen, open-state, and city guardrails. Excluded from the in-app LLM concierge.",
    readOnlyHint: false,
    destructiveHint: false,
    llmAllowed: false,
    sampleArgs: { order_id: "ord_example_id", replace_cart: true },
  },
  {
    name: "optimize_cart_budget",
    title: "Optimize Cart Budget",
    category: "Cart",
    description:
      "Suggest cheaper safe same-restaurant swaps and budget-friendly city picks when the current cart exceeds target_budget.",
    readOnlyHint: true,
    destructiveHint: false,
    llmAllowed: true,
    sampleArgs: { target_budget: 400 },
  },
];

export const MCP_RESOURCES_CATALOG: McpResourceCatalogEntry[] = [
  {
    name: "user-profile",
    uri: "twiggy://profile",
    kind: "static",
    title: "User Profile Summary",
    description:
      "Read-only city, dietary preference, allergens, delivery address, and default budget for the authenticated user.",
    mimeType: "application/json",
  },
  {
    name: "current-cart",
    uri: "twiggy://cart",
    kind: "static",
    title: "Current Cart",
    description:
      "Current cart items, subtotal in INR, ETA, and guardrail warnings for the authenticated user.",
    mimeType: "application/json",
  },
  {
    name: "city-insights",
    uri: "twiggy://city/insights",
    kind: "static",
    title: "City Food & Safety Insights",
    description:
      "Live open kitchens, safe dish counts, cuisine breakdown, and price stats in the authenticated user's city.",
    mimeType: "application/json",
  },
  {
    name: "recent-orders",
    uri: "twiggy://orders/recent",
    kind: "static",
    title: "Recent Orders",
    description: "Up to 20 most recent orders for the authenticated user.",
    mimeType: "application/json",
  },
  {
    name: "safety-matrix",
    uri: "twiggy://safety/matrix",
    kind: "static",
    title: "Safety Audit Matrix",
    description:
      "Active dietary and allergen constraints, city safe-dish coverage, and current cart safety audit for the authenticated user.",
    mimeType: "application/json",
  },
  {
    name: "restaurant-menu",
    uri: "twiggy://restaurant/{id}/menu",
    kind: "template",
    title: "Restaurant Safe Menu",
    description:
      "Safe menu dishes for a restaurant id, filtered by the authenticated user's diet and allergens.",
    mimeType: "application/json",
    sampleUri: "twiggy://restaurant/R001/menu",
  },
];

export const MCP_PROMPTS_CATALOG: McpPromptCatalogEntry[] = [
  {
    name: "plan-safe-meal",
    title: "Plan Safe Meal",
    description:
      "Plan a dietary-safe and allergen-safe meal combo within budget.",
    arguments: [
      {
        name: "budget",
        required: false,
        description: "Target budget in INR (e.g. '500').",
      },
      {
        name: "servings",
        required: false,
        description: "Number of servings between 1 and 6 (e.g. '2').",
      },
      {
        name: "cuisine",
        required: false,
        description: "Preferred cuisine (e.g. 'South Indian').",
      },
      {
        name: "spice_preference",
        required: false,
        description: "Spice preference (e.g. 'mild', '2', 'spicy').",
      },
    ],
    sampleArgs: {
      budget: "600",
      servings: "2",
      cuisine: "South Indian",
      spice_preference: "mild",
    },
  },
  {
    name: "safe-substitute",
    title: "Find Safe Substitute",
    description:
      "Find diet- and allergen-safe substitutes for a blocked dish or craving.",
    arguments: [
      {
        name: "dish_or_craving",
        required: true,
        description:
          "Blocked dish id (e.g. 'D0001') or dish craving (e.g. 'biryani').",
      },
      {
        name: "max_price",
        required: false,
        description: "Optional maximum dish price in INR (e.g. '350').",
      },
      {
        name: "max_spice",
        required: false,
        description: "Optional maximum spice level 0-5 (e.g. '2').",
      },
    ],
    sampleArgs: {
      dish_or_craving: "biryani",
      max_price: "350",
      max_spice: "2",
    },
  },
  {
    name: "compare-city-options",
    title: "Compare City Options",
    description:
      "Compare restaurants or dishes in the user's city side by side on safety, ETA, rating, and price.",
    arguments: [
      {
        name: "targets",
        required: false,
        description:
          "Comma-separated restaurant or dish ids (e.g. 'R001,R002'), or leave empty to compare top open kitchens.",
      },
      {
        name: "cuisine",
        required: false,
        description:
          "Optional cuisine filter when selecting options to compare.",
      },
    ],
    sampleArgs: {
      targets: "R001,R002",
      cuisine: "North Indian",
    },
  },
  {
    name: "audit-cart-safety",
    title: "Audit Cart Safety",
    description:
      "Audit active profile guardrails, cart safety matrix, and budget swap options.",
    arguments: [
      {
        name: "target_budget",
        required: false,
        description: "Optional target budget in INR (e.g. '400').",
      },
    ],
    sampleArgs: {
      target_budget: "400",
    },
  },
];

export const MCP_CATALOG: McpCatalog = {
  tools: MCP_TOOLS_CATALOG,
  resources: MCP_RESOURCES_CATALOG,
  prompts: MCP_PROMPTS_CATALOG,
};
