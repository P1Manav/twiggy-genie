import { createMCPClient } from "@ai-sdk/mcp";
import { generateText, stepCountIs, type ModelMessage, type ToolSet } from "ai";
import {
  cancelOrder,
  createApiToken,
  getProfileByUserId,
  placeOrder,
  previewOrder,
  revokeApiToken,
  tightenMaxTotal,
  trackOrder,
  viewCart,
  type CartView,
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

// SAFETY RULE: LLM never sees place_order or acknowledge_high_value.
export const LLM_ALLOWED_TOOLS = new Set([
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "track_order",
  "cancel_order",
]);

export interface AgentEvent {
  type: "text" | "tool" | "cart" | "preview" | "order" | "meta" | "error" | "done";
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
  action: "confirm_order" | "acknowledge_high_value" | "track" | "cancel";
  confirmationId?: string;
  orderId?: string;
  maxTotal?: number;
  emit: (event: AgentEvent) => void;
}): Promise<void> {
  const db = getDb();
  const startedAt = Date.now();
  const toolCalls: ToolCallLogEntry[] = [];

  try {
    if (params.action === "acknowledge_high_value") {
      const preview = await previewOrder(db, params.userId, {
        max_total: params.maxTotal,
        acknowledge_high_value: true,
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
      const placed = await placeOrder(db, params.userId, params.confirmationId);
      toolCalls.push({ name: "place_order", ok: true });
      params.emit({ type: "tool", data: { name: "place_order", ok: true, order_id: placed.order_id } });
      params.emit({ type: "order", data: placed });
      params.emit({ type: "cart", data: await viewCart(db, params.userId) });
      params.emit({
        type: "text",
        data: `Order ${placed.order_id} placed at ${placed.restaurant_name} for ₹${placed.total}. Estimated arrival: ${placed.eta_minutes} min.`,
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
  emit: (event: AgentEvent) => void;
}): Promise<void> {
  const db = getDb();
  const startedAt = Date.now();
  const toolCalls: ToolCallLogEntry[] = [];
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
          const safeInput =
            input && typeof input === "object"
              ? { ...(input as Record<string, unknown>) }
              : {};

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

          params.emit({
            type: "tool",
            data: {
              ...entry,
              args: safeInput,
              result: parsed ?? rawResult,
            },
          });

          if (!isErr && parsed) {
            if (name === "add_to_cart") {
              if (typeof safeInput.dish_id === "string") {
                nextState.last_dish_id = safeInput.dish_id;
              }
              const rest = parsed.restaurant as { id?: string } | null | undefined;
              if (rest?.id) nextState.last_restaurant_id = rest.id;
              nextState.pending_confirmation = null;
              params.emit({ type: "cart", data: parsed });
            } else if (name === "view_cart") {
              params.emit({ type: "cart", data: parsed });
            } else if (name === "preview_order") {
              nextState.pending_confirmation = {
                status:
                  parsed.status === "needs_high_value_confirmation"
                    ? "needs_high_value_confirmation"
                    : "ready",
                confirmation_id:
                  typeof parsed.confirmation_id === "string"
                    ? parsed.confirmation_id
                    : null,
                total: Number(parsed.total ?? 0),
                restaurant_name: String(parsed.restaurant_name ?? ""),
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

    for (let i = 0; i < models.length; i++) {
      const modelId = models[i]!;
      usedModel = modelId;
      fallbackUsed = i > 0;

      try {
        const result = await generateText({
          model: groq(modelId),
          system: systemPrompt,
          messages: recentMessages,
          tools: filteredTools,
          stopWhen: stepCountIs(4),
          maxOutputTokens: 500,
          providerOptions: {
            groq: {
              reasoningEffort: "low",
            },
          },
        });

        const promptTokens = result.usage?.inputTokens ?? 0;
        const completionTokens = result.usage?.outputTokens ?? 0;
        const latencyMs = Date.now() - startedAt;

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

        // Stream final text in small chunks for responsive UX
        const text = result.text?.trim() || "Done.";
        const chunkSize = 48;
        for (let idx = 0; idx < text.length; idx += chunkSize) {
          params.emit({ type: "text", data: text.slice(idx, idx + chunkSize) });
        }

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
        lastErr = err;
        const rl = isRateLimitError(err);
        if (rl.limited) {
          if (i < models.length - 1) {
            await sleep(rl.retryAfterMs);
            continue;
          }
          break;
        }
        if (isModelAvailableError(err) && i < models.length - 1) {
          continue;
        }
        break;
      }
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
