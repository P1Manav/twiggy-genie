import crypto from "node:crypto";
import { z } from "zod";
import { enforceRateLimit, getProfileByUserId } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { classifyFastPath, extractTightenedState } from "@/agent/gate";
import {
  runDirectConfirmOrAction,
  runGenieAgentTurn,
  type AgentEvent,
} from "@/agent/loop";
import type { SessionState } from "@/agent/prompt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const sessionStateSchema = z
  .object({
    extra_allergens: z.array(z.string()).default([]),
    stricter_diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
    max_total: z.number().int().positive().max(100000).optional(),
    min_spice: z.number().int().min(0).max(5).optional(),
    max_spice: z.number().int().min(0).max(5).optional(),
    max_eta_minutes: z.number().int().positive().max(180).optional(),
    last_dish_id: z.string().optional(),
    last_restaurant_id: z.string().optional(),
    pending_confirmation: z
      .object({
        status: z.enum(["ready", "needs_high_value_confirmation"]),
        confirmation_id: z.string().nullable(),
        total: z.number(),
        restaurant_name: z.string(),
        expires_at: z.string().nullable(),
      })
      .nullable()
      .optional(),
  })
  .default({ extra_allergens: [] });

const chatBodySchema = z.object({
  session_id: z.string().min(1).max(100).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().min(1).max(2000),
      }),
    )
    .max(30)
    .default([]),
  state: sessionStateSchema.optional(),
  action: z
    .enum([
      "confirm_order",
      "acknowledge_high_value",
      "track",
      "cancel",
      "usual",
      "clear_cart",
    ])
    .optional(),
  confirmation_id: z.string().optional(),
  order_id: z.string().optional(),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireRequestUser(req);
  } catch (err) {
    return jsonError(err);
  }

  const limitPerMin = Number(process.env.CHAT_RATE_LIMIT_PER_MIN ?? 30);
  try {
    await enforceRateLimit(getDb(), {
      key: `chat:${user.userId}`,
      limit: Number.isFinite(limitPerMin) && limitPerMin > 0 ? limitPerMin : 30,
      windowSeconds: 60,
    });
  } catch (err) {
    return jsonError(err);
  }

  const raw = await req.json().catch(() => null);
  const parsed = chatBodySchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid chat payload." } },
      { status: 400 },
    );
  }

  const sessionId = parsed.data.session_id ?? crypto.randomUUID();
  const baseState: SessionState = parsed.data.state ?? { extra_allergens: [] };
  const reqOrigin = new URL(req.url).origin;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const closeStream = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // Stream may already be closed by client disconnect
        }
      };

      const onAbort = () => {
        closeStream();
      };
      req.signal.addEventListener("abort", onAbort, { once: true });

      const emit = (event: AgentEvent) => {
        if (closed || req.signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          closed = true;
        }
      };

      if (req.signal.aborted) {
        req.signal.removeEventListener("abort", onAbort);
        closeStream();
        return;
      }

      try {
        // Explicit UI button action (bypasses LLM completely)
        if (parsed.data.action) {
          await runDirectConfirmOrAction({
            userId: user.userId,
            sessionId,
            action: parsed.data.action,
            confirmationId:
              parsed.data.confirmation_id ??
              baseState.pending_confirmation?.confirmation_id ??
              undefined,
            orderId: parsed.data.order_id,
            maxTotal: baseState.max_total,
            state: baseState,
            emit,
          });
          return;
        }

        const lastUser = [...parsed.data.messages]
          .reverse()
          .find((m) => m.role === "user");
        if (!lastUser) {
          emit({
            type: "error",
            data: { code: "VALIDATION_ERROR", message: "Message cannot be empty." },
          });
          emit({ type: "done", data: {} });
          return;
        }

        const profile = await getProfileByUserId(getDb(), user.userId);
        const tightenedState = extractTightenedState(
          lastUser.content,
          profile.diet,
          profile.allergens,
          baseState,
        );

        const pending = tightenedState.pending_confirmation;
        const fastPath = classifyFastPath(
          lastUser.content,
          Boolean(pending),
        );

        if (fastPath === "confirm" && pending) {
          if (pending.status === "needs_high_value_confirmation") {
            await runDirectConfirmOrAction({
              userId: user.userId,
              sessionId,
              action: "acknowledge_high_value",
              maxTotal: tightenedState.max_total,
              state: tightenedState,
              emit,
            });
            return;
          }
          if (pending.confirmation_id) {
            await runDirectConfirmOrAction({
              userId: user.userId,
              sessionId,
              action: "confirm_order",
              confirmationId: pending.confirmation_id,
              state: tightenedState,
              emit,
            });
            return;
          }
        }

        if (fastPath === "cancel_confirmation") {
          await runDirectConfirmOrAction({
            userId: user.userId,
            sessionId,
            action: "cancel_confirmation",
            state: tightenedState,
            emit,
          });
          return;
        }

        if (fastPath === "track" || fastPath === "cancel") {
          await runDirectConfirmOrAction({
            userId: user.userId,
            sessionId,
            action: fastPath,
            orderId: parsed.data.order_id,
            emit,
          });
          return;
        }

        if (fastPath === "clear_cart") {
          await runDirectConfirmOrAction({
            userId: user.userId,
            sessionId,
            action: "clear_cart",
            state: tightenedState,
            emit,
          });
          return;
        }

        if (fastPath === "usual") {
          const m = /from\s+(.+)$/i.exec(lastUser.content.trim());
          await runDirectConfirmOrAction({
            userId: user.userId,
            sessionId,
            action: "usual",
            restaurantQuery: m?.[1]?.replace(/[.!?]+$/, "").trim(),
            maxTotal: tightenedState.max_total,
            state: tightenedState,
            emit,
          });
          return;
        }

        await runGenieAgentTurn({
          userId: user.userId,
          sessionId,
          messages: parsed.data.messages,
          state: tightenedState,
          reqOrigin,
          abortSignal: req.signal,
          emit,
        });
      } catch (err) {
        if (!closed && !req.signal.aborted) {
          emit({
            type: "error",
            data: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : "Unexpected error.",
            },
          });
          emit({ type: "done", data: {} });
        }
      } finally {
        req.signal.removeEventListener("abort", onAbort);
        closeStream();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
