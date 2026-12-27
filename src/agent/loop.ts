import { createMCPClient } from "@ai-sdk/mcp";
import { streamText, stepCountIs, type ModelMessage, type ToolSet } from "ai";
import {
  addToCart,
  cancelOrder,
  clearCart,
  createApiToken,
  getProfileByUserId,
  getUsualOrder,
  invalidatePendingConfirmations,
  placeOrder,
  previewOrder,
  revokeApiToken,
  tightenAllergens,
  tightenDiet,
  tightenMaxTotal,
  trackOrder,
  viewCart,
  type CartView,
  type Diet,
} from "@/core";
import { getDb } from "@/db";
import type { ToolCallLogEntry } from "@/db/schema";
import {
  getGroqModels,
  getGroqProvider,
  isModelAvailableError,
  isRateLimitError,
  logAgentTurn,
  sleep,
} from "./model-fallback";
import { buildSystemPrompt, type SessionState } from "./prompt";

// SAFETY RULE: LLM never sees place_order, acknowledge_high_value, or destructive clear_cart.
export const LLM_ALLOWED_TOOLS = new Set([
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "track_order",
  "cancel_order",
  "curate_meal_combo",
  "find_safe_alternatives",
  "compare_options",
  "get_city_insights",
  "optimize_cart_budget",
]);

export interface AgentDishCard {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  cuisine: string;
  rating: number;
  eta_minutes?: number;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
}

export interface AgentEvent {
  type:
    | "text"
    | "tool"
    | "dishes"
    | "combo"
    | "status"
    | "cart"
    | "preview"
    | "order"
    | "meta"
    | "error"
    | "done";
  data: unknown;
}

export interface AgentInputMessage {
  role: "user" | "assistant";
  content: string;
}

function summarizeCart(cart: CartView): string {
  if (!cart.restaurant || cart.items.length === 0) return "empty";
  const items = cart.items
    .map((i) => `${i.quantity}x ${i.name} (${i.dish_id}, ₹${i.price})`)
    .join(", ");
  return `${cart.restaurant.name} (${cart.restaurant.id}): ${items} | total=₹${cart.total} | eta=${cart.eta_minutes}m`;
}

function getMcpEndpointUrl(reqOrigin?: string): string {
  const base =
    reqOrigin ||
    process.env.NEXT_PUBLIC_APP_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");
  return `${base.replace(/\/$/, "")}/mcp`;
}

function parseToolResultJson(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as {
    structuredContent?: Record<string, unknown>;
    content?: Array<{ type?: string; text?: string }>;
  };
  if (obj.structuredContent && typeof obj.structuredContent === "object") {
    return obj.structuredContent;
  }
  const text = obj.content?.find((c) => c.type === "text")?.text;
  if (text) {
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Deterministic direct MCP/core execution for user button clicks or strict "yes".
 * Zero LLM calls.
 */
export async function runDirectConfirmOrAction(params: {
  userId: string;
  sessionId: string;
  action:
    | "confirm_order"
    | "acknowledge_high_value"
    | "cancel_confirmation"
    | "track"
    | "cancel"
    | "usual"
    | "clear_cart";
  confirmationId?: string;
  orderId?: string;
  restaurantQuery?: string;
  maxTotal?: number;
  state?: SessionState;
  emit: (event: AgentEvent) => void;
}): Promise<void> {
  const db = getDb();
  const startedAt = Date.now();
  const toolCalls: ToolCallLogEntry[] = [];
  const tightenOverrides = {
    exclude_allergens: params.state?.extra_allergens,
    require_diet: params.state?.stricter_diet,
  };

  try {
    if (params.action === "acknowledge_high_value") {
      const preview = await previewOrder(db, params.userId, {
        max_total: params.maxTotal,
        acknowledge_high_value: true,
        exclude_allergens: tightenOverrides.exclude_allergens,
        require_diet: tightenOverrides.require_diet,
      });
      toolCalls.push({ name: "preview_order", ok: true });
      params.emit({ type: "tool", data: { name: "preview_order", ok: true, note: "high-value acknowledged by user" } });
      params.emit({ type: "preview", data: preview });
      params.emit({
        type: "text",
        data: `High-value total of ₹${preview.total} acknowledged. Please confirm once more to place the order.`,
      });
    } else if (params.action === "confirm_order") {
      if (!params.confirmationId) {
        throw new Error("Missing confirmation_id.");
      }
      const placed = await placeOrder(
        db,
        params.userId,
        params.confirmationId,
        tightenOverrides,
      );
      toolCalls.push({ name: "place_order", ok: true });
      params.emit({ type: "tool", data: { name: "place_order", ok: true, order_id: placed.order_id } });
      params.emit({ type: "order", data: placed });
      params.emit({ type: "cart", data: await viewCart(db, params.userId) });
      params.emit({
        type: "text",
        data: `Order ${placed.order_id} placed at ${placed.restaurant_name} for ₹${placed.total}. Estimated arrival: ${placed.eta_minutes} min.`,
      });
    } else if (params.action === "cancel_confirmation") {
      await invalidatePendingConfirmations(db, params.userId);
      params.emit({
        type: "text",
        data: "Pending order confirmation cancelled. Your cart items and any placed orders are untouched.",
      });
    } else if (params.action === "track") {
      const tracked = await trackOrder(db, params.userId, params.orderId);
      toolCalls.push({ name: "track_order", ok: true });
      params.emit({ type: "tool", data: { name: "track_order", ok: true, order_id: tracked.order_id } });
      params.emit({ type: "order", data: tracked });
      params.emit({
        type: "text",
        data: `Order ${tracked.order_id} (${tracked.restaurant_name}) is ${tracked.status}. ETA: ${tracked.eta_minutes} min.`,
      });
    } else if (params.action === "cancel") {
      let targetOrderId = params.orderId;
      if (!targetOrderId) {
        const latest = await trackOrder(db, params.userId);
        targetOrderId = latest.order_id;
      }
      const cancelled = await cancelOrder(db, params.userId, targetOrderId);
      toolCalls.push({ name: "cancel_order", ok: true });
      params.emit({ type: "tool", data: { name: "cancel_order", ok: true, order_id: cancelled.order_id } });
      params.emit({ type: "order", data: cancelled });
      params.emit({
        type: "text",
        data: `Order ${cancelled.order_id} has been cancelled.`,
      });
    } else if (params.action === "clear_cart") {
      const cleared = await clearCart(db, params.userId);
      toolCalls.push({ name: "clear_cart", ok: true });
      params.emit({ type: "tool", data: { name: "clear_cart", ok: true } });
      params.emit({ type: "cart", data: cleared });
      params.emit({
        type: "text",
        data: "Your cart has been cleared and any pending confirmation was cancelled.",
      });
    } else if (params.action === "usual") {
      // G2: Preference memory — read past order and RE-CHECK guardrails on every item via addToCart
      const usual = await getUsualOrder(db, params.userId, params.restaurantQuery);
      if (!usual || usual.items.length === 0) {
        params.emit({
          type: "text",
          data: params.restaurantQuery
            ? `No past order found from "${params.restaurantQuery}". Tell me what you feel like today.`
            : "No past orders yet. Tell me what you feel like today.",
        });
      } else {
        const addedNames: string[] = [];
        const skipped: string[] = [];
        let first = true;
        for (const item of usual.items) {
          try {
            await addToCart(db, params.userId, {
              dish_id: item.dish_id,
              quantity: item.quantity,
              replace_cart: first,
              exclude_allergens: tightenOverrides.exclude_allergens,
              require_diet: tightenOverrides.require_diet,
            });
            first = false;
            addedNames.push(`${item.quantity}× ${item.name}`);
            toolCalls.push({ name: "add_to_cart", ok: true });
          } catch (err) {
            const code =
              err && typeof err === "object" && "code" in err
                ? String((err as { code?: unknown }).code ?? "BLOCKED")
                : "BLOCKED";
            skipped.push(`${item.name} (${code})`);
            toolCalls.push({ name: "add_to_cart", ok: false, error_code: code });
          }
        }

        const cart = await viewCart(db, params.userId);
        params.emit({ type: "cart", data: cart });

        if (addedNames.length === 0) {
          params.emit({
            type: "text",
            data: `Your usual from ${usual.restaurant_name} is blocked by your current safety rules: ${skipped.join(", ")}.`,
          });
        } else {
          const preview = await previewOrder(db, params.userId, {
            max_total: params.maxTotal,
            exclude_allergens: tightenOverrides.exclude_allergens,
            require_diet: tightenOverrides.require_diet,
          });
          toolCalls.push({ name: "preview_order", ok: true });
          params.emit({ type: "preview", data: preview });
          params.emit({
            type: "text",
            data: `Loaded your usual from ${usual.restaurant_name} (${addedNames.join(", ")}).${
              skipped.length ? ` Skipped unsafe items: ${skipped.join(", ")}.` : ""
            } Review the confirmation card to place it.`,
          });
        }
      }
    }

    await logAgentTurn(db, {
      userId: params.userId,
      sessionId: params.sessionId,
      model: "deterministic-no-llm",
      promptTokens: 0,
      completionTokens: 0,
      latencyMs: Date.now() - startedAt,
      toolCalls,
      fallbackUsed: false,
    });
    params.emit({
      type: "meta",
      data: {
        model: "deterministic-no-llm",
        prompt_tokens: 0,
        completion_tokens: 0,
        latency_ms: Date.now() - startedAt,
        tool_calls: toolCalls,
        ...(params.action === "cancel_confirmation"
          ? {
              state: {
                ...(params.state ?? { extra_allergens: [] }),
                pending_confirmation: null,
              },
            }
          : params.action === "clear_cart" && params.state
            ? { state: { ...params.state, pending_confirmation: null } }
            : {}),
      },
    });
    params.emit({ type: "done", data: {} });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Action failed.";
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: unknown }).code ?? "ERROR")
        : "ERROR";
    toolCalls.push({ name: params.action, ok: false, error_code: code });
    await logAgentTurn(db, {
      userId: params.userId,
      sessionId: params.sessionId,
      model: "deterministic-no-llm",
      promptTokens: 0,
      completionTokens: 0,
      latencyMs: Date.now() - startedAt,
      toolCalls,
      fallbackUsed: false,
      errorCode: code,
    });
    params.emit({ type: "error", data: { code, message: msg } });
    params.emit({ type: "done", data: {} });
  }
}

export async function runGenieAgentTurn(params: {
  userId: string;
  sessionId: string;
  messages: AgentInputMessage[];
  state: SessionState;
  reqOrigin?: string;
  abortSignal?: AbortSignal;
  emit: (event: AgentEvent) => void;
}): Promise<void> {
  const db = getDb();
  const startedAt = Date.now();
  const toolCalls: ToolCallLogEntry[] = [];
  let hasMutatedCartOrOrder = false;
  const turnSnapshot: {
    cart: CartView | null;
    preview: {
      status: "ready" | "needs_high_value_confirmation";
      restaurant_name: string;
      total: number;
      eta_minutes?: number;
    } | null;
  } = { cart: null, preview: null };
  const nextState: SessionState = { ...params.state };

  const profile = await getProfileByUserId(db, params.userId);
  const initialCart = await viewCart(db, params.userId);
  const systemPrompt = buildSystemPrompt({
    profile,
    state: nextState,
    cartSummary: summarizeCart(initialCart),
  });

  // Short-lived MCP bearer token for this server-side turn only (revoked in finally)
  const tempToken = await createApiToken(db, {
    userId: params.userId,
    label: `genie-turn-${params.sessionId.slice(0, 12)}`,
    ttlMinutes: 5,
  });

  let mcpClient: Awaited<ReturnType<typeof createMCPClient>> | null = null;

  try {
    mcpClient = await createMCPClient({
      transport: {
        type: "http",
        url: getMcpEndpointUrl(params.reqOrigin),
        headers: {
          Authorization: `Bearer ${tempToken.token}`,
        },
      },
    });

    const rawTools = await mcpClient.tools();
    const filteredTools: ToolSet = {};

    for (const [name, toolDef] of Object.entries(rawTools)) {
      if (!LLM_ALLOWED_TOOLS.has(name)) continue;

      const origExecute = toolDef.execute;
      filteredTools[name] = {
        ...toolDef,
        execute: async (input: unknown, options: unknown) => {
          const t0 = Date.now();
          const labelMap: Record<string, string> = {
            search_restaurants: "Searching safe kitchens",
            get_menu: "Checking menu and allergens",
            add_to_cart: "Updating cart with guardrails",
            view_cart: "Checking cart",
            preview_order: "Verifying order preview",
            track_order: "Fetching live order status",
            cancel_order: "Cancelling order",
            curate_meal_combo: "Curating a safe meal combo",
            find_safe_alternatives: "Finding safe alternatives",
            compare_options: "Comparing options side by side",
            get_city_insights: "Checking city food insights",
            optimize_cart_budget: "Finding budget-friendly cart swaps",
          };
          params.emit({
            type: "status",
            data: labelMap[name] ?? "Working",
          });
          const safeInput =
            input && typeof input === "object"
              ? { ...(input as Record<string, unknown>) }
              : {};
          const effectiveDiet = nextState.stricter_diet ?? profile.diet;

          if (
            name === "search_restaurants" ||
            name === "get_menu" ||
            name === "find_safe_alternatives" ||
            name === "curate_meal_combo" ||
            name === "add_to_cart" ||
            name === "preview_order"
          ) {
            const llmAllergens = Array.isArray(safeInput.exclude_allergens)
              ? safeInput.exclude_allergens.filter(
                  (x): x is string => typeof x === "string" && x.trim().length > 0,
                )
              : [];
            const mergedAllergens = tightenAllergens(
              nextState.extra_allergens,
              llmAllergens,
            );
            if (mergedAllergens.length > 0) {
              safeInput.exclude_allergens = mergedAllergens;
            } else {
              delete safeInput.exclude_allergens;
            }

            const validDiets = new Set<Diet>([
              "veg",
              "jain",
              "eggetarian",
              "nonveg",
            ]);
            const llmDiet =
              typeof safeInput.require_diet === "string" &&
              validDiets.has(safeInput.require_diet as Diet)
                ? (safeInput.require_diet as Diet)
                : undefined;
            const mergedDiet = tightenDiet(effectiveDiet, llmDiet);
            if (nextState.stricter_diet !== undefined || llmDiet !== undefined) {
              safeInput.require_diet = mergedDiet;
            } else {
              delete safeInput.require_diet;
            }
          }

          // Hard gate in code: LLM can NEVER supply acknowledge_high_value=true.
          if (name === "preview_order") {
            delete safeInput.acknowledge_high_value;
            const mergedMax = tightenMaxTotal(
              nextState.max_total,
              typeof safeInput.max_total === "number"
                ? safeInput.max_total
                : undefined,
            );
            if (mergedMax !== undefined) safeInput.max_total = mergedMax;
          } else if (name === "optimize_cart_budget") {
            const mergedTarget = tightenMaxTotal(
              nextState.max_total,
              typeof safeInput.target_budget === "number"
                ? safeInput.target_budget
                : undefined,
            );
            if (mergedTarget !== undefined) {
              safeInput.target_budget = mergedTarget;
            }
          } else if (
            name === "search_restaurants" ||
            name === "curate_meal_combo" ||
            name === "find_safe_alternatives"
          ) {
            const mergedEta = tightenMaxTotal(
              nextState.max_eta_minutes,
              typeof safeInput.max_eta_minutes === "number"
                ? safeInput.max_eta_minutes
                : undefined,
            );
            if (mergedEta !== undefined) safeInput.max_eta_minutes = mergedEta;

            const mergedMaxSpice = tightenMaxTotal(
              nextState.max_spice,
              typeof safeInput.max_spice === "number"
                ? safeInput.max_spice
                : undefined,
            );
            if (mergedMaxSpice !== undefined) safeInput.max_spice = mergedMaxSpice;

            if (name === "search_restaurants" || name === "curate_meal_combo") {
              const rawMinSpice =
                typeof safeInput.min_spice === "number"
                  ? safeInput.min_spice
                  : undefined;
              let mergedMinSpice =
                nextState.min_spice !== undefined && rawMinSpice !== undefined
                  ? Math.max(nextState.min_spice, rawMinSpice)
                  : (nextState.min_spice ?? rawMinSpice);
              if (
                mergedMinSpice !== undefined &&
                mergedMaxSpice !== undefined &&
                mergedMinSpice > mergedMaxSpice
              ) {
                mergedMinSpice = Math.min(mergedMinSpice, mergedMaxSpice);
              }
              if (mergedMinSpice !== undefined) {
                safeInput.min_spice = mergedMinSpice;
              }
            }

            if (name === "search_restaurants") {
              safeInput.limit =
                typeof safeInput.limit === "number"
                  ? Math.min(safeInput.limit, 4)
                  : 4;
              if (effectiveDiet === "veg" || effectiveDiet === "jain") {
                safeInput.veg_only = true;
              }
            }

            if (name === "curate_meal_combo") {
              if (effectiveDiet === "jain") {
                safeInput.prefer_jain = true;
              }
              const mergedBudget = tightenMaxTotal(
                nextState.max_total,
                typeof safeInput.budget === "number"
                  ? safeInput.budget
                  : undefined,
              );
              if (mergedBudget !== undefined) safeInput.budget = mergedBudget;
            }
          }

          if (!origExecute) {
            throw new Error(`Tool ${name} has no execute handler.`);
          }

          const rawResult = await (
            origExecute as (arg: unknown, opts: unknown) => Promise<unknown>
          )(safeInput, options);

          const parsed = parseToolResultJson(rawResult);
          const isErr = Boolean(
            rawResult &&
              typeof rawResult === "object" &&
              (rawResult as { isError?: boolean }).isError,
          );
          const errCode = isErr
            ? String((parsed?.error as { code?: unknown } | undefined)?.code ?? "TOOL_ERROR")
            : undefined;

          const entry: ToolCallLogEntry = {
            name,
            ok: !isErr,
            duration_ms: Date.now() - t0,
            ...(errCode ? { error_code: errCode } : {}),
          };
          toolCalls.push(entry);

          if (
            !isErr &&
            (name === "add_to_cart" ||
              name === "preview_order" ||
              name === "cancel_order")
          ) {
            hasMutatedCartOrOrder = true;
          }

          params.emit({
            type: "tool",
            data: {
              ...entry,
              args: safeInput,
              result: parsed ?? rawResult,
            },
          });

          if (!isErr && parsed) {
            if (name === "search_restaurants") {
              const rests = Array.isArray(parsed.restaurants)
                ? (parsed.restaurants as Array<{
                    id: string;
                    name: string;
                    cuisine: string;
                    rating: number;
                    eta_minutes?: number;
                    dishes?: Array<{
                      id: string;
                      restaurant_id: string;
                      name: string;
                      veg_type: "veg" | "egg" | "nonveg";
                      jain_friendly: boolean;
                      spice_level: number;
                      allergens: string[];
                      price: number;
                      prep_minutes: number;
                    }>;
                  }>)
                : [];
              const cards: AgentDishCard[] = [];
              for (const r of rests) {
                for (const d of (r.dishes ?? []).slice(0, 2)) {
                  if (cards.length >= 6) break;
                  cards.push({
                    id: d.id,
                    restaurant_id: r.id,
                    restaurant_name: r.name,
                    cuisine: r.cuisine,
                    rating: r.rating,
                    eta_minutes: r.eta_minutes,
                    name: d.name,
                    veg_type: d.veg_type,
                    jain_friendly: d.jain_friendly,
                    spice_level: d.spice_level,
                    allergens: d.allergens,
                    price: d.price,
                    prep_minutes: d.prep_minutes,
                  });
                }
              }
              if (cards.length > 0) {
                params.emit({ type: "dishes", data: cards });
              }
              return {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      restaurants: rests.slice(0, 4).map((r) => ({
                        id: r.id,
                        name: r.name,
                        cuisine: r.cuisine,
                        rating: r.rating,
                        eta_minutes: r.eta_minutes,
                        dishes: (r.dishes ?? []).slice(0, 3).map((d) => ({
                          id: d.id,
                          name: d.name,
                          price: d.price,
                          spice_level: d.spice_level,
                          veg_type: d.veg_type,
                          jain_friendly: d.jain_friendly,
                          allergens: d.allergens,
                        })),
                      })),
                      ...(parsed.note ? { note: parsed.note } : {}),
                    }),
                  },
                ],
              };
            } else if (name === "get_menu") {
              const r = parsed.restaurant as {
                id: string;
                name: string;
                cuisine: string;
                rating: number;
                eta_minutes?: number;
              } | undefined;
              const menuDishes = Array.isArray(parsed.dishes)
                ? (parsed.dishes as Array<{
                    id: string;
                    name: string;
                    veg_type: "veg" | "egg" | "nonveg";
                    jain_friendly: boolean;
                    spice_level: number;
                    allergens: string[];
                    price: number;
                    prep_minutes: number;
                  }>)
                : [];
              if (r && menuDishes.length > 0) {
                params.emit({
                  type: "dishes",
                  data: menuDishes.slice(0, 6).map((d) => ({
                    id: d.id,
                    restaurant_id: r.id,
                    restaurant_name: r.name,
                    cuisine: r.cuisine,
                    rating: r.rating,
                    eta_minutes: r.eta_minutes,
                    name: d.name,
                    veg_type: d.veg_type,
                    jain_friendly: d.jain_friendly,
                    spice_level: d.spice_level,
                    allergens: d.allergens,
                    price: d.price,
                    prep_minutes: d.prep_minutes,
                  })),
                });
              }
              if (r) {
                return {
                  content: [
                    {
                      type: "text",
                      text: JSON.stringify({
                        restaurant: {
                          id: r.id,
                          name: r.name,
                          cuisine: r.cuisine,
                          rating: r.rating,
                          eta_minutes: r.eta_minutes,
                        },
                        dishes: menuDishes.slice(0, 10).map((d) => ({
                          id: d.id,
                          name: d.name,
                          price: d.price,
                          spice_level: d.spice_level,
                          veg_type: d.veg_type,
                          jain_friendly: d.jain_friendly,
                          allergens: d.allergens,
                        })),
                      }),
                    },
                  ],
                };
              }
            } else if (name === "curate_meal_combo") {
              const r = parsed.restaurant as {
                id: string;
                name: string;
                cuisine: string;
                rating: number;
                eta_minutes?: number;
              } | undefined;
              const comboItems = Array.isArray(parsed.items)
                ? (parsed.items as Array<{
                    dish?: {
                      id: string;
                      restaurant_id: string;
                      name: string;
                      veg_type: "veg" | "egg" | "nonveg";
                      jain_friendly: boolean;
                      spice_level: number;
                      allergens: string[];
                      price: number;
                      prep_minutes: number;
                    };
                  }>)
                : [];
              if (r && comboItems.length > 0) {
                params.emit({ type: "combo", data: parsed });
                const cards: AgentDishCard[] = [];
                for (const entry of comboItems) {
                  const d = entry.dish;
                  if (!d || cards.length >= 6) continue;
                  cards.push({
                    id: d.id,
                    restaurant_id: r.id,
                    restaurant_name: r.name,
                    cuisine: r.cuisine,
                    rating: r.rating,
                    eta_minutes:
                      r.eta_minutes ??
                      (typeof parsed.eta_minutes === "number"
                        ? parsed.eta_minutes
                        : undefined),
                    name: d.name,
                    veg_type: d.veg_type,
                    jain_friendly: d.jain_friendly,
                    spice_level: d.spice_level,
                    allergens: d.allergens,
                    price: d.price,
                    prep_minutes: d.prep_minutes,
                  });
                }
                if (cards.length > 0) {
                  params.emit({ type: "dishes", data: cards });
                }
              }
            } else if (name === "find_safe_alternatives") {
              const sameRest = Array.isArray(parsed.same_restaurant)
                ? (parsed.same_restaurant as Array<{
                    id: string;
                    restaurant_id: string;
                    restaurant_name: string;
                    cuisine?: string;
                    rating: number;
                    eta_minutes?: number;
                    name: string;
                    veg_type: "veg" | "egg" | "nonveg";
                    jain_friendly: boolean;
                    spice_level: number;
                    allergens: string[];
                    price: number;
                    prep_minutes: number;
                  }>)
                : [];
              const cityWide = Array.isArray(parsed.city_wide)
                ? (parsed.city_wide as Array<{
                    id: string;
                    restaurant_id: string;
                    restaurant_name: string;
                    cuisine: string;
                    rating: number;
                    eta_minutes?: number;
                    name: string;
                    veg_type: "veg" | "egg" | "nonveg";
                    jain_friendly: boolean;
                    spice_level: number;
                    allergens: string[];
                    price: number;
                    prep_minutes: number;
                  }>)
                : [];
              const cards: AgentDishCard[] = [...sameRest, ...cityWide]
                .slice(0, 6)
                .map((d) => ({
                  id: d.id,
                  restaurant_id: d.restaurant_id,
                  restaurant_name: d.restaurant_name,
                  cuisine: d.cuisine ?? "Safe alternative",
                  rating: d.rating,
                  eta_minutes: d.eta_minutes,
                  name: d.name,
                  veg_type: d.veg_type,
                  jain_friendly: d.jain_friendly,
                  spice_level: d.spice_level,
                  allergens: d.allergens,
                  price: d.price,
                  prep_minutes: d.prep_minutes,
                }));
              if (cards.length > 0) {
                params.emit({ type: "dishes", data: cards });
              }
            } else if (name === "add_to_cart") {
              if (typeof safeInput.dish_id === "string") {
                nextState.last_dish_id = safeInput.dish_id;
              }
              const rest = parsed.restaurant as { id?: string } | null | undefined;
              if (rest?.id) nextState.last_restaurant_id = rest.id;
              nextState.pending_confirmation = null;
              turnSnapshot.preview = null;
              turnSnapshot.cart = parsed as unknown as CartView;
              params.emit({ type: "cart", data: parsed });
            } else if (name === "view_cart") {
              turnSnapshot.cart = parsed as unknown as CartView;
              params.emit({ type: "cart", data: parsed });
            } else if (name === "preview_order") {
              const previewStatus =
                parsed.status === "needs_high_value_confirmation"
                  ? "needs_high_value_confirmation"
                  : "ready";
              const previewTotal = Number(parsed.total ?? 0);
              const previewRestaurant = String(parsed.restaurant_name ?? "");
              const previewEta =
                typeof parsed.eta_minutes === "number"
                  ? parsed.eta_minutes
                  : undefined;
              turnSnapshot.preview = {
                status: previewStatus,
                restaurant_name: previewRestaurant,
                total: previewTotal,
                eta_minutes: previewEta,
              };
              nextState.pending_confirmation = {
                status: previewStatus,
                confirmation_id:
                  typeof parsed.confirmation_id === "string"
                    ? parsed.confirmation_id
                    : null,
                total: previewTotal,
                restaurant_name: previewRestaurant,
                expires_at:
                  typeof parsed.expires_at === "string"
                    ? parsed.expires_at
                    : null,
              };
              params.emit({ type: "preview", data: parsed });
            } else if (name === "track_order" || name === "cancel_order") {
              params.emit({ type: "order", data: parsed });
            }
          }

          return rawResult;
        },
      };
    }

    // Keep only the last 6 messages to stay well within Groq's 8K TPM free quota
    const recentMessages: ModelMessage[] = params.messages
      .slice(-6)
      .map((m) => ({
        role: m.role,
        content: m.content.slice(0, 1200),
      }));

    const groq = getGroqProvider();
    const models = getGroqModels();

    let lastErr: unknown = null;
    let usedModel = models[0] ?? "openai/gpt-oss-120b";
    let fallbackUsed = false;

    const isAbortError = (err: unknown): boolean =>
      Boolean(
        params.abortSignal?.aborted ||
          (err instanceof Error && err.name === "AbortError") ||
          (err &&
            typeof err === "object" &&
            "name" in err &&
            (err as { name?: unknown }).name === "AbortError"),
      );

    for (let i = 0; i < models.length; i++) {
      if (params.abortSignal?.aborted) {
        return;
      }

      const modelId = models[i]!;
      usedModel = modelId;
      fallbackUsed = i > 0;
      let hasEmittedText = false;
      let streamedText = "";
      let wasAborted = false;

      try {
        const result = streamText({
          model: groq(modelId),
          system: systemPrompt,
          messages: recentMessages,
          tools: filteredTools,
          stopWhen: stepCountIs(6),
          maxOutputTokens: 500,
          maxRetries: 0,
          streamRetries: 0,
          abortSignal: params.abortSignal,
          providerOptions: {
            groq: {
              reasoningEffort: "low",
            },
          },
        });

        for await (const part of result.stream) {
          if (part.type === "text-delta") {
            if (part.text.length > 0) {
              hasEmittedText = true;
              streamedText += part.text;
              params.emit({ type: "text", data: part.text });
            }
          } else if (part.type === "error") {
            throw part.error;
          } else if (part.type === "abort") {
            wasAborted = true;
            break;
          }
        }

        if (wasAborted || params.abortSignal?.aborted) {
          void Promise.resolve(result.usage).catch(() => undefined);
          return;
        }

        let promptTokens = 0;
        let completionTokens = 0;
        try {
          const usage = await result.usage;
          promptTokens = usage?.inputTokens ?? 0;
          completionTokens = usage?.outputTokens ?? 0;
        } catch (usageErr) {
          if (params.abortSignal?.aborted) {
            return;
          }
          throw usageErr;
        }

        if (params.abortSignal?.aborted) {
          return;
        }

        const latencyMs = Date.now() - startedAt;

        if (streamedText.trim().length === 0) {
          let fallbackSummary = "";
          const activePreview = turnSnapshot.preview;
          if (activePreview) {
            if (activePreview.status === "needs_high_value_confirmation") {
              fallbackSummary = `Order preview ready from ${activePreview.restaurant_name || "the restaurant"} for ₹${activePreview.total}. Because this exceeds ₹2,000, please confirm high value on the card to proceed.`;
            } else {
              const etaSuffix = activePreview.eta_minutes
                ? ` (ETA ${activePreview.eta_minutes} min)`
                : "";
              fallbackSummary = `Order preview ready from ${activePreview.restaurant_name || "the restaurant"} for ₹${activePreview.total}${etaSuffix}. Please confirm on the card or reply "yes" to place your order.`;
            }
          } else {
            const latestCart =
              turnSnapshot.cart ??
              (await viewCart(db, params.userId).catch(() => null));
            if (
              latestCart &&
              latestCart.items.length > 0 &&
              latestCart.restaurant
            ) {
              const itemCount = latestCart.items.reduce(
                (sum, item) => sum + item.quantity,
                0,
              );
              fallbackSummary = `Your cart has ${itemCount} item${itemCount === 1 ? "" : "s"} from ${latestCart.restaurant.name} totaling ₹${latestCart.total}. Review your cart or ask me to preview and place your order.`;
            } else {
              fallbackSummary =
                "Your cart is currently empty. Ask me to search for a dish, cuisine, or budget whenever you're ready.";
            }
          }
          params.emit({ type: "text", data: fallbackSummary });
        }

        await logAgentTurn(db, {
          userId: params.userId,
          sessionId: params.sessionId,
          model: modelId,
          promptTokens,
          completionTokens,
          latencyMs,
          toolCalls,
          fallbackUsed,
        });

        params.emit({
          type: "meta",
          data: {
            model: modelId,
            fallback_used: fallbackUsed,
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            latency_ms: latencyMs,
            tool_calls: toolCalls,
            state: nextState,
          },
        });
        params.emit({ type: "done", data: {} });
        return;
      } catch (err) {
        if (wasAborted || isAbortError(err)) {
          return;
        }
        lastErr = err;
        const canRetryFallback =
          !hasEmittedText &&
          !hasMutatedCartOrOrder &&
          i < models.length - 1;
        const rl = isRateLimitError(err);
        if (rl.limited) {
          if (canRetryFallback) {
            await sleep(rl.retryAfterMs);
            continue;
          }
          break;
        }
        if (isModelAvailableError(err) && canRetryFallback) {
          continue;
        }
        break;
      }
    }

    if (params.abortSignal?.aborted) {
      return;
    }

    const rlFinal = isRateLimitError(lastErr);
    const errCode = rlFinal.limited ? "GROQ_RATE_LIMITED" : "AGENT_ERROR";
    const errMsg = rlFinal.limited
      ? "All free Groq models are temporarily rate-limited. Your cart and checkout buttons still work normally."
      : lastErr instanceof Error
        ? lastErr.message
        : "Agent request failed.";

    await logAgentTurn(db, {
      userId: params.userId,
      sessionId: params.sessionId,
      model: usedModel,
      promptTokens: 0,
      completionTokens: 0,
      latencyMs: Date.now() - startedAt,
      toolCalls,
      fallbackUsed,
      errorCode: errCode,
    });

    params.emit({ type: "error", data: { code: errCode, message: errMsg } });
    params.emit({
      type: "meta",
      data: {
        model: usedModel,
        fallback_used: fallbackUsed,
        latency_ms: Date.now() - startedAt,
        tool_calls: toolCalls,
        state: nextState,
        error_code: errCode,
      },
    });
    params.emit({ type: "done", data: {} });
  } finally {
    if (mcpClient) {
      await mcpClient.close().catch(() => undefined);
    }
    await revokeApiToken(db, params.userId, tempToken.id).catch(() => undefined);
  }
}
