import { APICallError } from "ai";
import { createGroq } from "@ai-sdk/groq";
import type { DbClient } from "@/db";
import { agentLogs, type ToolCallLogEntry } from "@/db/schema";

const DEFAULT_GROQ_MODELS = [
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
];

export function getGroqModels(): string[] {
  const raw = process.env.GROQ_MODELS?.trim();
  if (!raw) return DEFAULT_GROQ_MODELS;
  const parsed = raw
    .split(",")
    .map((m) => m.trim())
    .filter((m) => m.length > 0);
  return parsed.length > 0 ? parsed : DEFAULT_GROQ_MODELS;
}

export function getGroqProvider() {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is not configured.");
  }
  return createGroq({ apiKey });
}

export function isRateLimitError(err: unknown): {
  limited: boolean;
  retryAfterMs: number;
} {
  if (APICallError.isInstance(err) && err.statusCode === 429) {
    const hdr =
      err.responseHeaders?.["retry-after"] ??
      err.responseHeaders?.["Retry-After"];
    const sec = hdr ? Number.parseFloat(hdr) : NaN;
    const retryAfterMs = Number.isFinite(sec)
      ? Math.min(Math.max(sec * 1000, 250), 3000)
      : 500;
    return { limited: true, retryAfterMs };
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/\b429\b|rate.?limit/i.test(msg)) {
    return { limited: true, retryAfterMs: 500 };
  }
  return { limited: false, retryAfterMs: 0 };
}

export function isModelAvailableError(err: unknown): boolean {
  if (APICallError.isInstance(err) && (err.statusCode === 404 || err.statusCode === 400)) {
    const body = err.responseBody ?? err.message;
    return /model.*(not found|decommissioned|does not exist|unsupported)/i.test(body);
  }
  return false;
}

export async function logAgentTurn(
  db: DbClient,
  entry: {
    userId: string;
    sessionId: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    latencyMs: number;
    toolCalls: ToolCallLogEntry[];
    fallbackUsed: boolean;
    errorCode?: string | null;
  },
): Promise<void> {
  try {
    await db.insert(agentLogs).values({
      userId: entry.userId,
      sessionId: entry.sessionId,
      model: entry.model,
      promptTokens: entry.promptTokens,
      completionTokens: entry.completionTokens,
      latencyMs: entry.latencyMs,
      toolCalls: entry.toolCalls,
      fallbackUsed: entry.fallbackUsed,
      errorCode: entry.errorCode ?? null,
    });
  } catch (err) {
    console.error("[agent_logs] failed to insert log:", err);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
