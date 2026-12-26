import { eq } from "drizzle-orm";
import type { DbClient } from "../db";
import {
  agentLogs,
  orders,
  type OrderItemSnapshot,
  type ToolCallLogEntry,
} from "../db/schema";
import { advanceOrdersNow } from "./orders";
import { getProfileByUserId } from "./profile";

export interface AnalyticsOrderRow {
  id: string;
  restaurantId: string;
  restaurantName: string;
  status: string;
  itemsSnapshot: OrderItemSnapshot[];
  total: number;
  etaMinutes: number;
}

export interface OrderAnalyticsResult {
  total_orders: number;
  active_orders: number;
  delivered_orders: number;
  cancelled_orders: number;
  total_spend: number;
  avg_order_value: number;
  avg_eta_minutes: number | null;
  within_budget_count: number;
  default_budget: number;
  top_restaurants: Array<{
    restaurant_id: string;
    restaurant_name: string;
    orders: number;
    spend: number;
  }>;
  top_dishes: Array<{
    dish_id: string;
    name: string;
    count: number;
  }>;
}

export interface AgentLogSummaryRow {
  model: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  toolCalls: ToolCallLogEntry[];
  fallbackUsed: boolean;
  errorCode: string | null;
}

export interface AgentUsageSummaryResult {
  total_turns: number;
  fallback_turns: number;
  error_turns: number;
  avg_latency_ms: number;
  total_prompt_tokens: number;
  total_completion_tokens: number;
  models: Array<{ model: string; count: number }>;
  tools: Array<{
    name: string;
    calls: number;
    ok_count: number;
    err_count: number;
  }>;
}

const ACTIVE_ORDER_STATUSES = new Set([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
]);

export function computeOrderAnalyticsFromRows(
  rows: ReadonlyArray<AnalyticsOrderRow>,
  defaultBudget: number,
): OrderAnalyticsResult {
  let activeOrders = 0;
  let deliveredOrders = 0;
  let cancelledOrders = 0;
  let totalSpend = 0;
  let etaSum = 0;
  let etaCount = 0;
  let withinBudgetCount = 0;
  let nonCancelledCount = 0;

  const restAgg = new Map<
    string,
    { restaurant_id: string; restaurant_name: string; orders: number; spend: number }
  >();
  const dishAgg = new Map<
    string,
    { dish_id: string; name: string; count: number }
  >();

  for (const row of rows) {
    if (ACTIVE_ORDER_STATUSES.has(row.status)) {
      activeOrders += 1;
    } else if (row.status === "DELIVERED") {
      deliveredOrders += 1;
    } else if (row.status === "CANCELLED") {
      cancelledOrders += 1;
      continue;
    }

    nonCancelledCount += 1;
    const rowTotal =
      typeof row.total === "number" && Number.isFinite(row.total) ? row.total : 0;
    totalSpend += rowTotal;
    if (typeof row.etaMinutes === "number" && Number.isFinite(row.etaMinutes)) {
      etaSum += row.etaMinutes;
      etaCount += 1;
    }
    if (rowTotal <= defaultBudget) {
      withinBudgetCount += 1;
    }

    const rEntry = restAgg.get(row.restaurantId) ?? {
      restaurant_id: row.restaurantId,
      restaurant_name: row.restaurantName,
      orders: 0,
      spend: 0,
    };
    rEntry.orders += 1;
    rEntry.spend += rowTotal;
    restAgg.set(row.restaurantId, rEntry);

    const snapshot = Array.isArray(row.itemsSnapshot) ? row.itemsSnapshot : [];
    for (const item of snapshot) {
      if (
        !item ||
        typeof item !== "object" ||
        typeof (item as { dish_id?: unknown }).dish_id !== "string" ||
        typeof (item as { name?: unknown }).name !== "string"
      ) {
        continue;
      }
      const qty =
        typeof item.quantity === "number" && Number.isFinite(item.quantity)
          ? item.quantity
          : 0;
      const dEntry = dishAgg.get(item.dish_id) ?? {
        dish_id: item.dish_id,
        name: item.name,
        count: 0,
      };
      dEntry.count += qty;
      dishAgg.set(item.dish_id, dEntry);
    }
  }

  const topRestaurants = [...restAgg.values()]
    .sort(
      (a, b) =>
        b.orders - a.orders ||
        b.spend - a.spend ||
        a.restaurant_name.localeCompare(b.restaurant_name),
    )
    .slice(0, 5);

  const topDishes = [...dishAgg.values()]
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.name.localeCompare(b.name) ||
        a.dish_id.localeCompare(b.dish_id),
    )
    .slice(0, 5);

  return {
    total_orders: rows.length,
    active_orders: activeOrders,
    delivered_orders: deliveredOrders,
    cancelled_orders: cancelledOrders,
    total_spend: totalSpend,
    avg_order_value:
      nonCancelledCount > 0 ? Math.round(totalSpend / nonCancelledCount) : 0,
    avg_eta_minutes: etaCount > 0 ? Math.round(etaSum / etaCount) : null,
    within_budget_count: withinBudgetCount,
    default_budget: defaultBudget,
    top_restaurants: topRestaurants,
    top_dishes: topDishes,
  };
}

export async function getOrderAnalytics(
  db: DbClient,
  userId: string,
): Promise<OrderAnalyticsResult> {
  await advanceOrdersNow(db);
  const profile = await getProfileByUserId(db, userId);

  const rows = await db
    .select({
      id: orders.id,
      restaurantId: orders.restaurantId,
      restaurantName: orders.restaurantName,
      status: orders.status,
      itemsSnapshot: orders.itemsSnapshot,
      total: orders.total,
      etaMinutes: orders.etaMinutes,
    })
    .from(orders)
    .where(eq(orders.userId, userId));

  return computeOrderAnalyticsFromRows(rows, profile.defaultBudget);
}

export function computeAgentUsageFromLogs(
  rows: ReadonlyArray<AgentLogSummaryRow>,
): AgentUsageSummaryResult {
  let fallbackTurns = 0;
  let errorTurns = 0;
  let latencySum = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;

  const modelCounts = new Map<string, number>();
  const toolStats = new Map<
    string,
    { name: string; calls: number; ok_count: number; err_count: number }
  >();

  for (const row of rows) {
    if (row.fallbackUsed) fallbackTurns += 1;
    if (typeof row.errorCode === "string" && row.errorCode.trim().length > 0) {
      errorTurns += 1;
    }
    latencySum +=
      typeof row.latencyMs === "number" && Number.isFinite(row.latencyMs)
        ? row.latencyMs
        : 0;
    totalPromptTokens +=
      typeof row.promptTokens === "number" && Number.isFinite(row.promptTokens)
        ? row.promptTokens
        : 0;
    totalCompletionTokens +=
      typeof row.completionTokens === "number" &&
      Number.isFinite(row.completionTokens)
        ? row.completionTokens
        : 0;

    modelCounts.set(row.model, (modelCounts.get(row.model) ?? 0) + 1);

    const toolCalls = Array.isArray(row.toolCalls) ? row.toolCalls : [];
    for (const tc of toolCalls) {
      if (
        !tc ||
        typeof tc !== "object" ||
        typeof (tc as { name?: unknown }).name !== "string" ||
        (tc as { name: string }).name.trim().length === 0
      ) {
        continue;
      }
      const name = (tc as { name: string }).name;
      const entry = toolStats.get(name) ?? {
        name,
        calls: 0,
        ok_count: 0,
        err_count: 0,
      };
      entry.calls += 1;
      if ((tc as { ok?: unknown }).ok === true) {
        entry.ok_count += 1;
      } else {
        entry.err_count += 1;
      }
      toolStats.set(name, entry);
    }
  }

  const models = [...modelCounts.entries()]
    .map(([model, count]) => ({ model, count }))
    .sort((a, b) => b.count - a.count || a.model.localeCompare(b.model));

  const tools = [...toolStats.values()].sort(
    (a, b) => b.calls - a.calls || a.name.localeCompare(b.name),
  );

  return {
    total_turns: rows.length,
    fallback_turns: fallbackTurns,
    error_turns: errorTurns,
    avg_latency_ms: rows.length > 0 ? Math.round(latencySum / rows.length) : 0,
    total_prompt_tokens: totalPromptTokens,
    total_completion_tokens: totalCompletionTokens,
    models,
    tools,
  };
}

export async function getAgentUsageSummary(
  db: DbClient,
  userId: string,
): Promise<AgentUsageSummaryResult> {
  const rows = await db
    .select({
      model: agentLogs.model,
      promptTokens: agentLogs.promptTokens,
      completionTokens: agentLogs.completionTokens,
      latencyMs: agentLogs.latencyMs,
      toolCalls: agentLogs.toolCalls,
      fallbackUsed: agentLogs.fallbackUsed,
      errorCode: agentLogs.errorCode,
    })
    .from(agentLogs)
    .where(eq(agentLogs.userId, userId));

  return computeAgentUsageFromLogs(rows);
}
