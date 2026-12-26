import { beforeEach, describe, expect, it, vi } from "vitest";
import { APICallError } from "ai";

const mockDb = { __mockDb: true };

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  createMCPClient: vi.fn(),
  getProfileByUserId: vi.fn(),
  viewCart: vi.fn(),
  createApiToken: vi.fn(),
  revokeApiToken: vi.fn(),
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

  it("emits 'Done.' when stream completes normally with empty text", async () => {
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
      .map((e) => e.data);
    expect(textEvents).toEqual(["Done."]);
    expect(events.at(-1)?.type).toBe("done");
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
});
