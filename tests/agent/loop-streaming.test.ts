import { beforeEach, describe, expect, it, vi } from "vitest";
import { APICallError } from "ai";
import { CoreError } from "@/core/errors";

const mockDb = { __mockDb: true };

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  createMCPClient: vi.fn(),
  getProfileByUserId: vi.fn(),
  viewCart: vi.fn(),
  createApiToken: vi.fn(),
  revokeApiToken: vi.fn(),
  enforceRateLimit: vi.fn(),
  getGroqModels: vi.fn(),
  getGroqProvider: vi.fn(),
  logAgentTurn: vi.fn(),
  sleep: vi.fn(),
  requireRequestUser: vi.fn(),
}));

vi.mock("ai", async () => {
  const actual = await vi.importActual<typeof import("ai")>("ai");
  return {
    ...actual,
    streamText: mocks.streamText,
  };
});

vi.mock("@ai-sdk/mcp", () => ({
  createMCPClient: mocks.createMCPClient,
}));

vi.mock("@/db", () => ({
  getDb: () => mockDb,
}));

vi.mock("@/core", async () => {
  const actual = await vi.importActual<typeof import("@/core")>("@/core");
  return {
    ...actual,
    getProfileByUserId: mocks.getProfileByUserId,
    viewCart: mocks.viewCart,
    createApiToken: mocks.createApiToken,
    revokeApiToken: mocks.revokeApiToken,
    enforceRateLimit: mocks.enforceRateLimit,
  };
});

vi.mock("@/core/rate-limit", async () => {
  const actual = await vi.importActual<typeof import("@/core/rate-limit")>(
    "@/core/rate-limit",
  );
  return {
    ...actual,
    enforceRateLimit: mocks.enforceRateLimit,
  };
});

vi.mock("@/agent/model-fallback", async () => {
  const actual = await vi.importActual<typeof import("@/agent/model-fallback")>(
    "@/agent/model-fallback",
  );
  return {
    ...actual,
    getGroqModels: mocks.getGroqModels,
    getGroqProvider: mocks.getGroqProvider,
    logAgentTurn: mocks.logAgentTurn,
    sleep: mocks.sleep,
  };
});

vi.mock("@/lib/auth", () => ({
  requireRequestUser: mocks.requireRequestUser,
}));

import { runGenieAgentTurn, type AgentEvent } from "@/agent/loop";
import { POST as chatPost } from "@/app/api/chat/route";

function makeRateLimitError(): APICallError {
  return new APICallError({
    message: "429 rate limit exceeded",
    url: "https://api.groq.com/openai/v1/chat/completions",
    requestBodyValues: {},
    statusCode: 429,
    responseHeaders: {},
    responseBody: "rate limit",
    isRetryable: true,
  });
}

function makeAsyncStream<T>(items: T[]): AsyncIterable<T> {
  return {
    async *[Symbol.asyncIterator]() {
      for (const item of items) {
        yield item;
      }
    },
  };
}

describe("runGenieAgentTurn incremental streaming & fallback invariants", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getProfileByUserId.mockResolvedValue({
      userId: "u1",
      city: "Bengaluru",
      address: "Bengaluru Central",
      lat: 12.97,
      lng: 77.59,
      diet: "veg",
      allergens: [],
      defaultBudget: 500,
    });
    mocks.viewCart.mockResolvedValue({
      restaurant: null,
      items: [],
      total: 0,
      eta_minutes: null,
      cart_version: 1,
      warnings: [],
    });
    mocks.createApiToken.mockResolvedValue({
      id: "tmp-tok-1",
      token: "twg_tmp",
    });
    mocks.revokeApiToken.mockResolvedValue(undefined);
    mocks.enforceRateLimit.mockResolvedValue(undefined);
    mocks.getGroqModels.mockReturnValue(["model-primary", "model-fallback"]);
    mocks.getGroqProvider.mockReturnValue((modelId: string) => ({ modelId }));
    mocks.logAgentTurn.mockResolvedValue(undefined);
    mocks.sleep.mockResolvedValue(undefined);
    mocks.createMCPClient.mockResolvedValue({
      tools: async () => ({}),
      close: async () => undefined,
    });
    mocks.requireRequestUser.mockResolvedValue({
      userId: "u1",
      authType: "cookie",
    });
  });

  it("emits text-delta chunks immediately before stream completion", async () => {
    let releaseSecondDelta!: () => void;
    const secondDeltaGate = new Promise<void>((resolve) => {
      releaseSecondDelta = resolve;
    });
    let markFirstDeltaYielded!: () => void;
    const firstDeltaYielded = new Promise<void>((resolve) => {
      markFirstDeltaYielded = resolve;
    });

    mocks.streamText.mockImplementationOnce((opts: Record<string, unknown>) => {
      expect(opts.maxRetries).toBe(0);
      expect(opts.streamRetries).toBe(0);
      expect(opts.maxOutputTokens).toBe(500);
      expect(opts.providerOptions).toEqual({
        groq: { reasoningEffort: "low" },
      });

      return {
        stream: {
          async *[Symbol.asyncIterator]() {
            yield { type: "text-delta", id: "t1", text: "Paneer " };
            markFirstDeltaYielded();
            await secondDeltaGate;
            yield { type: "text-delta", id: "t1", text: "Tikka" };
            yield {
              type: "finish",
              finishReason: "stop",
              rawFinishReason: "stop",
              totalUsage: { inputTokens: 12, outputTokens: 5 },
            };
          },
        },
        usage: Promise.resolve({ inputTokens: 12, outputTokens: 5 }),
      };
    });

    const events: AgentEvent[] = [];
    const ac = new AbortController();

    const turnPromise = runGenieAgentTurn({
      userId: "u1",
      sessionId: "s1",
      messages: [{ role: "user", content: "hi" }],
      state: { extra_allergens: [] },
      abortSignal: ac.signal,
      emit: (e) => events.push(e),
    });

    await firstDeltaYielded;
    // Before the second delta is released or stream completes, delta 1 is already emitted!
    expect(events).toEqual([{ type: "text", data: "Paneer " }]);

    releaseSecondDelta();
    await turnPromise;

    expect(events.map((e) => e.type)).toEqual(["text", "text", "meta", "done"]);
    expect(events[1]).toEqual({ type: "text", data: "Tikka" });
    expect(events[2]?.data).toMatchObject({
      model: "model-primary",
      fallback_used: false,
      prompt_tokens: 12,
      completion_tokens: 5,
    });
  });

  it("emits a cart/preview fallback summary (never 'Done.') when stream completes normally with empty text", async () => {
    mocks.streamText.mockReturnValueOnce({
      stream: makeAsyncStream([
        {
          type: "finish",
          finishReason: "stop",
          rawFinishReason: "stop",
          totalUsage: { inputTokens: 5, outputTokens: 0 },
        },
      ]),
      usage: Promise.resolve({ inputTokens: 5, outputTokens: 0 }),
    });

    const events: AgentEvent[] = [];
    await runGenieAgentTurn({
      userId: "u1",
      sessionId: "s1",
      messages: [{ role: "user", content: "hi" }],
      state: { extra_allergens: [] },
      emit: (e) => events.push(e),
    });

    const textEvents = events
      .filter((e) => e.type === "text")
      .map((e) => e.data as string);
    expect(textEvents).toHaveLength(1);
    expect(textEvents[0]).not.toBe("Done.");
    expect(textEvents[0]!.trim().length).toBeGreaterThan(0);
    expect(events.at(-1)?.type).toBe("done");

    // When a cart/preview mutation happened in the turn with empty LLM text, emit cart/preview summary
    const previewExec = vi.fn(async () => ({
      structuredContent: {
        status: "ready",
        confirmation_id: "cfm_abc",
        restaurant_id: "R001",
        restaurant_name: "Spice Hub",
        items: [{ dish_id: "D001", name: "Paneer Tikka", price: 240, quantity: 1, line_total: 240 }],
        total: 240,
        expires_at: "2026-12-27T14:00:00.000Z",
      },
    }));
    mocks.createMCPClient.mockResolvedValueOnce({
      tools: async () => ({
        preview_order: {
          description: "Preview order",
          execute: previewExec,
        },
      }),
      close: async () => undefined,
    });
    mocks.streamText.mockImplementationOnce(
      (opts: { tools: Record<string, { execute: (a: unknown, b: unknown) => Promise<unknown> }> }) => ({
        stream: {
          async *[Symbol.asyncIterator]() {
            await opts.tools.preview_order!.execute({}, {});
            yield {
              type: "finish",
              finishReason: "stop",
              rawFinishReason: "stop",
              totalUsage: { inputTokens: 8, outputTokens: 0 },
            };
          },
        },
        usage: Promise.resolve({ inputTokens: 8, outputTokens: 0 }),
      }),
    );

    const previewEvents: AgentEvent[] = [];
    await runGenieAgentTurn({
      userId: "u1",
      sessionId: "s1",
      messages: [{ role: "user", content: "preview order" }],
      state: { extra_allergens: [] },
      emit: (e) => previewEvents.push(e),
    });

    const previewTexts = previewEvents
      .filter((e) => e.type === "text")
      .map((e) => e.data as string);
    expect(previewTexts).toHaveLength(1);
    expect(previewTexts[0]).not.toBe("Done.");
    expect(previewTexts[0]).toMatch(/Spice Hub|240|confirm|preview/i);
    expect(previewEvents.at(-1)?.type).toBe("done");
  });

  it("retries fallback model when error occurs before any text emission or tool call", async () => {
    mocks.streamText
      .mockReturnValueOnce({
        stream: makeAsyncStream([
          { type: "error", error: makeRateLimitError() },
        ]),
        usage: Promise.resolve({ inputTokens: 0, outputTokens: 0 }),
      })
      .mockReturnValueOnce({
        stream: makeAsyncStream([
          { type: "text-delta", id: "t2", text: "Recovered response" },
        ]),
        usage: Promise.resolve({ inputTokens: 10, outputTokens: 4 }),
      });

    const events: AgentEvent[] = [];
    await runGenieAgentTurn({
      userId: "u1",
      sessionId: "s1",
      messages: [{ role: "user", content: "hi" }],
      state: { extra_allergens: [] },
      emit: (e) => events.push(e),
    });

    expect(mocks.streamText).toHaveBeenCalledTimes(2);
    expect(mocks.sleep).toHaveBeenCalledTimes(1);
    expect(events.filter((e) => e.type === "text").map((e) => e.data)).toEqual([
      "Recovered response",
    ]);
    expect(events.find((e) => e.type === "meta")?.data).toMatchObject({
      model: "model-fallback",
      fallback_used: true,
    });
    expect(events.some((e) => e.type === "error")).toBe(false);
  });

  it("does NOT fallback or duplicate text when error occurs after partial text-delta emission", async () => {
    mocks.streamText.mockReturnValueOnce({
      stream: makeAsyncStream([
        { type: "text-delta", id: "t1", text: "Partial " },
        { type: "error", error: makeRateLimitError() },
      ]),
      usage: Promise.resolve({ inputTokens: 4, outputTokens: 2 }),
    });

    const events: AgentEvent[] = [];
    await runGenieAgentTurn({
      userId: "u1",
      sessionId: "s1",
      messages: [{ role: "user", content: "hi" }],
      state: { extra_allergens: [] },
      emit: (e) => events.push(e),
    });

    expect(mocks.streamText).toHaveBeenCalledTimes(1);
    expect(mocks.sleep).not.toHaveBeenCalled();
    expect(events.filter((e) => e.type === "text").map((e) => e.data)).toEqual([
      "Partial ",
    ]);
    expect(events.find((e) => e.type === "error")?.data).toMatchObject({
      code: "GROQ_RATE_LIMITED",
    });
    expect(mocks.logAgentTurn).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({ errorCode: "GROQ_RATE_LIMITED" }),
    );
  });

  it("does NOT fallback when error occurs after a tool call or cart/order mutation", async () => {
    const addToCartExec = vi.fn(async () => ({
      structuredContent: {
        restaurant: { id: "R001", name: "Spice Hub" },
        items: [{ dish_id: "D001", name: "Dosa", quantity: 1 }],
        total: 120,
      },
    }));

    mocks.createMCPClient.mockResolvedValueOnce({
      tools: async () => ({
        add_to_cart: {
          description: "Add to cart",
          execute: addToCartExec,
        },
      }),
      close: async () => undefined,
    });

    mocks.streamText.mockImplementationOnce(
      (opts: { tools: Record<string, { execute: (a: unknown, b: unknown) => Promise<unknown> }> }) => ({
        stream: {
          async *[Symbol.asyncIterator]() {
            await opts.tools.add_to_cart!.execute({ dish_id: "D001", quantity: 1 }, {});
            yield { type: "error", error: makeRateLimitError() };
          },
        },
        usage: Promise.resolve({ inputTokens: 8, outputTokens: 2 }),
      }),
    );

    const events: AgentEvent[] = [];
    await runGenieAgentTurn({
      userId: "u1",
      sessionId: "s1",
      messages: [{ role: "user", content: "add dosa" }],
      state: { extra_allergens: [] },
      emit: (e) => events.push(e),
    });

    expect(addToCartExec).toHaveBeenCalledTimes(1);
    expect(mocks.streamText).toHaveBeenCalledTimes(1);
    expect(mocks.sleep).not.toHaveBeenCalled();
    expect(events.find((e) => e.type === "error")?.data).toMatchObject({
      code: "GROQ_RATE_LIMITED",
    });
  });

  it("retries fallback cleanly when a read-only tool (search_restaurants) ran and step 2 hit 429 before text or mutation", async () => {
    const searchExec = vi.fn(async () => ({
      structuredContent: {
        restaurants: [
          {
            id: "R001",
            name: "Spice Hub",
            cuisine: "North Indian",
            rating: 4.5,
            eta_minutes: 25,
            dishes: [
              {
                id: "D001",
                restaurant_id: "R001",
                name: "Paneer Tikka",
                veg_type: "veg",
                jain_friendly: false,
                spice_level: 3,
                allergens: ["dairy"],
                price: 240,
                prep_minutes: 15,
              },
            ],
          },
        ],
      },
    }));

    mocks.createMCPClient.mockResolvedValueOnce({
      tools: async () => ({
        search_restaurants: {
          description: "Search restaurants",
          execute: searchExec,
        },
      }),
      close: async () => undefined,
    });

    mocks.streamText
      .mockImplementationOnce(
        (opts: { tools: Record<string, { execute: (a: unknown, b: unknown) => Promise<unknown> }> }) => ({
          stream: {
            async *[Symbol.asyncIterator]() {
              await opts.tools.search_restaurants!.execute({ query: "paneer" }, {});
              yield { type: "error", error: makeRateLimitError() };
            },
          },
          usage: Promise.resolve({ inputTokens: 20, outputTokens: 5 }),
        }),
      )
      .mockReturnValueOnce({
        stream: makeAsyncStream([
          { type: "text-delta", id: "t2", text: "Found Paneer Tikka at Spice Hub." },
        ]),
        usage: Promise.resolve({ inputTokens: 15, outputTokens: 8 }),
      });

    const events: AgentEvent[] = [];
    await runGenieAgentTurn({
      userId: "u1",
      sessionId: "s1",
      messages: [{ role: "user", content: "find paneer" }],
      state: { extra_allergens: [] },
      emit: (e) => events.push(e),
    });

    expect(searchExec).toHaveBeenCalledTimes(1);
    expect(mocks.streamText).toHaveBeenCalledTimes(2);
    expect(mocks.sleep).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(events.filter((e) => e.type === "text").map((e) => e.data)).toEqual([
      "Found Paneer Tikka at Spice Hub.",
    ]);
    expect(events.find((e) => e.type === "meta")?.data).toMatchObject({
      model: "model-fallback",
      fallback_used: true,
    });
  });

  it("caps search_restaurants limit and compacts returned LLM payload while emitting full UI dish cards", async () => {
    const searchExec = vi.fn(async () => ({
      structuredContent: {
        note: "Filtered by veg",
        restaurants: Array.from({ length: 5 }, (_, rIdx) => ({
          id: `R00${rIdx + 1}`,
          name: `Kitchen ${rIdx + 1}`,
          cuisine: "South Indian",
          city: "Bengaluru",
          address: "123 MG Road",
          lat: 12.97,
          lng: 77.59,
          open_hours: "09:00-23:00",
          is_open: true,
          rating: 4.6,
          eta_minutes: 22,
          dishes: Array.from({ length: 5 }, (_, dIdx) => ({
            id: `D${rIdx + 1}_${dIdx + 1}`,
            restaurant_id: `R00${rIdx + 1}`,
            name: `Dish ${dIdx + 1}`,
            veg_type: "veg",
            jain_friendly: true,
            spice_level: 2,
            allergens: [],
            price: 150 + dIdx * 10,
            prep_minutes: 12 + dIdx,
          })),
        })),
      },
    }));

    mocks.createMCPClient.mockResolvedValueOnce({
      tools: async () => ({
        search_restaurants: {
          description: "Search restaurants",
          execute: searchExec,
        },
      }),
      close: async () => undefined,
    });

    let compactedToolResult: unknown;
    mocks.streamText.mockImplementationOnce(
      (opts: { tools: Record<string, { execute: (a: unknown, b: unknown) => Promise<unknown> }> }) => ({
        stream: {
          async *[Symbol.asyncIterator]() {
            compactedToolResult = await opts.tools.search_restaurants!.execute(
              { limit: 10 },
              {},
            );
            yield { type: "text-delta", id: "t1", text: "Here are options." };
          },
        },
        usage: Promise.resolve({ inputTokens: 10, outputTokens: 4 }),
      }),
    );

    const events: AgentEvent[] = [];
    await runGenieAgentTurn({
      userId: "u1",
      sessionId: "s1",
      messages: [{ role: "user", content: "show restaurants" }],
      state: { extra_allergens: [] },
      emit: (e) => events.push(e),
    });

    // Limit capped to 4 in MCP tool call
    expect(searchExec).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 4, veg_only: true }),
      {},
    );

    // LLM receives compact payload without heavy fields and <= 3 dishes/restaurant
    expect(compactedToolResult).not.toHaveProperty("structuredContent");
    const contentText = (
      compactedToolResult as { content: Array<{ type: string; text: string }> }
    ).content[0]!.text;
    const compactParsed = JSON.parse(contentText) as {
      note?: string;
      restaurants: Array<Record<string, unknown> & { dishes: Array<Record<string, unknown>> }>;
    };
    expect(compactParsed.note).toBe("Filtered by veg");
    expect(compactParsed.restaurants).toHaveLength(4);
    for (const r of compactParsed.restaurants) {
      expect(r).not.toHaveProperty("lat");
      expect(r).not.toHaveProperty("lng");
      expect(r).not.toHaveProperty("open_hours");
      expect(r).not.toHaveProperty("address");
      expect(r).not.toHaveProperty("is_open");
      expect(r).not.toHaveProperty("city");
      expect(r.dishes).toHaveLength(3);
      for (const d of r.dishes) {
        expect(d).not.toHaveProperty("prep_minutes");
      }
    }

    // UI still receives full dish cards including prep_minutes
    const dishesEvent = events.find((e) => e.type === "dishes");
    expect(dishesEvent).toBeDefined();
    const uiCards = dishesEvent!.data as Array<{ prep_minutes?: number }>;
    expect(uiCards.length).toBe(6);
    expect(uiCards[0]?.prep_minutes).toBe(12);
  });

  it("exits cleanly on part.type === 'abort' and abortSignal without logging AGENT_ERROR or emitting error", async () => {
    const ac = new AbortController();
    mocks.streamText.mockReturnValueOnce({
      stream: {
        async *[Symbol.asyncIterator]() {
          yield { type: "text-delta", id: "t1", text: "Hello " };
          ac.abort();
          yield { type: "abort", reason: "client_disconnected" };
        },
      },
      usage: Promise.reject(new Error("aborted usage")),
    });

    const events: AgentEvent[] = [];
    await runGenieAgentTurn({
      userId: "u1",
      sessionId: "s1",
      messages: [{ role: "user", content: "hi" }],
      state: { extra_allergens: [] },
      abortSignal: ac.signal,
      emit: (e) => events.push(e),
    });

    expect(events).toEqual([{ type: "text", data: "Hello " }]);
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(mocks.logAgentTurn).not.toHaveBeenCalled();
  });

  it("exits cleanly when streamText throws AbortError and handles aborted /api/chat stream", async () => {
    const ac = new AbortController();
    const abortErr = new Error("The operation was aborted");
    abortErr.name = "AbortError";

    mocks.streamText.mockImplementationOnce((opts: { abortSignal?: AbortSignal }) => {
      expect(opts.abortSignal).toBeDefined();
      ac.abort();
      throw abortErr;
    });

    const res = await chatPost(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ac.signal,
        body: JSON.stringify({
          messages: [{ role: "user", content: "show veg dishes" }],
        }),
      }),
    );

    expect(res.status).toBe(200);
    const bodyText = await res.text();
    expect(bodyText).not.toContain("AGENT_ERROR");
    expect(bodyText).not.toContain("INTERNAL_ERROR");
    expect(mocks.logAgentTurn).not.toHaveBeenCalled();
  });

  it("returns 429 RATE_LIMITED from POST /api/chat when enforceRateLimit rejects", async () => {
    mocks.enforceRateLimit.mockRejectedValueOnce(
      new CoreError("RATE_LIMITED", "Rate limit exceeded (30 requests per 60s).", {
        hint: "Retry after 60 seconds.",
      }),
    );

    const res = await chatPost(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "show veg dishes" }],
        }),
      }),
    );

    expect(res.status).toBe(429);
    const json = (await res.json()) as { error?: { code?: string } };
    expect(json.error?.code).toBe("RATE_LIMITED");
    expect(mocks.enforceRateLimit).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        key: "chat:u1",
        windowSeconds: 60,
      }),
    );
    expect(mocks.streamText).not.toHaveBeenCalled();
  });
});
