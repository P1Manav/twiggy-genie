import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_NEGOTIATED_PROTOCOL_VERSION,
  InMemoryTransport,
  McpServer,
  type AuthInfo,
  type JSONRPCMessage,
} from "@modelcontextprotocol/server";
import { LLM_ALLOWED_TOOLS } from "@/agent/loop";
import { MCP_CATALOG } from "@/mcp/catalog";
import { registerTwiggyTools } from "@/mcp/server";

interface RpcResponse {
  jsonrpc: "2.0";
  id: string | number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

async function createInProcessMcpClient() {
  const server = new McpServer(
    { name: "twiggy-genie-test", version: "1.0.0" },
    {
      instructions: "Test MCP server instance",
    },
  );
  registerTwiggyTools(server);

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const pending = new Map<
    string | number,
    { resolve: (msg: RpcResponse) => void; reject: (err: Error) => void }
  >();

  clientTransport.onmessage = (msg: JSONRPCMessage) => {
    if ("id" in msg && msg.id !== undefined && ("result" in msg || "error" in msg)) {
      const handler = pending.get(msg.id);
      if (handler) {
        pending.delete(msg.id);
        handler.resolve(msg as RpcResponse);
      }
    }
  };
  clientTransport.onerror = (err: Error) => {
    for (const handler of pending.values()) {
      handler.reject(err);
    }
    pending.clear();
  };

  await server.connect(serverTransport);
  await clientTransport.start();

  let nextId = 1;
  async function rpc(
    method: string,
    params?: Record<string, unknown>,
    authInfo?: AuthInfo,
  ): Promise<RpcResponse> {
    const id = nextId++;
    const responsePromise = new Promise<RpcResponse>((resolve, reject) => {
      pending.set(id, { resolve, reject });
    });
    await clientTransport.send(
      {
        jsonrpc: "2.0",
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      } as JSONRPCMessage,
      authInfo ? { authInfo } : undefined,
    );
    return responsePromise;
  }

  const initRes = await rpc("initialize", {
    protocolVersion: DEFAULT_NEGOTIATED_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "vitest-mcp-client", version: "1.0.0" },
  });
  expect(initRes.error).toBeUndefined();

  await clientTransport.send({
    jsonrpc: "2.0",
    method: "notifications/initialized",
  } as JSONRPCMessage);

  return {
    server,
    rpc,
    close: async () => {
      await clientTransport.close();
      await server.close();
    },
  };
}

describe("MCP server surface (tools, annotations, resources, prompts)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it("lists all 15 tools with valid annotations and schemas accepting null/undefined optional params", async () => {
    const client = await createInProcessMcpClient();
    cleanups.push(client.close);

    const res = await client.rpc("tools/list");
    expect(res.error).toBeUndefined();

    const tools = (res.result as { tools: Array<Record<string, unknown>> }).tools;
    const expectedTools = [
      "search_restaurants",
      "get_menu",
      "add_to_cart",
      "view_cart",
      "preview_order",
      "place_order",
      "track_order",
      "cancel_order",
      "curate_meal_combo",
      "find_safe_alternatives",
      "compare_options",
      "get_city_insights",
      "clear_cart",
      "reorder_past_order",
      "optimize_cart_budget",
    ];

    expect(tools).toHaveLength(15);
    expect(tools.map((t) => t.name)).toEqual(expectedTools);

    for (const tool of tools) {
      expect(typeof tool.description).toBe("string");
      expect((tool.description as string).length).toBeGreaterThan(10);
      expect(tool.inputSchema).toBeDefined();
      expect(tool.outputSchema).toBeDefined();

      const annotations = tool.annotations as Record<string, unknown> | undefined;
      expect(annotations).toBeDefined();
      expect(typeof annotations?.title).toBe("string");
      expect(typeof annotations?.readOnlyHint).toBe("boolean");
      expect(typeof annotations?.destructiveHint).toBe("boolean");
      expect(typeof annotations?.idempotentHint).toBe("boolean");
      expect(typeof annotations?.openWorldHint).toBe("boolean");
    }

    const byName = new Map(tools.map((t) => [t.name as string, t]));

    expect((byName.get("curate_meal_combo")?.annotations as { readOnlyHint: boolean }).readOnlyHint).toBe(true);
    expect((byName.get("find_safe_alternatives")?.annotations as { readOnlyHint: boolean }).readOnlyHint).toBe(true);
    expect((byName.get("compare_options")?.annotations as { readOnlyHint: boolean }).readOnlyHint).toBe(true);
    expect((byName.get("get_city_insights")?.annotations as { readOnlyHint: boolean }).readOnlyHint).toBe(true);
    expect((byName.get("clear_cart")?.annotations as { destructiveHint: boolean }).destructiveHint).toBe(true);
    expect((byName.get("cancel_order")?.annotations as { destructiveHint: boolean }).destructiveHint).toBe(true);
    expect(
      byName.get("reorder_past_order")?.annotations as {
        destructiveHint: boolean;
        idempotentHint: boolean;
      },
    ).toMatchObject({ destructiveHint: false, idempotentHint: false });
    expect(
      byName.get("optimize_cart_budget")?.annotations as {
        readOnlyHint: boolean;
        destructiveHint: boolean;
      },
    ).toMatchObject({ readOnlyHint: true, destructiveHint: false });

    // Verify wire tools/call input validation accepts null & omitted optionals before auth gate runs
    const nullOptionalChecks: Array<{ name: string; args: Record<string, unknown> }> = [
      {
        name: "search_restaurants",
        args: {
          query: null,
          cuisine: null,
          veg_only: null,
          max_price: null,
          min_rating: null,
          max_eta_minutes: null,
          min_spice: null,
          max_spice: null,
          limit: null,
        },
      },
      {
        name: "get_menu",
        args: {
          restaurant_id: "R001",
          query: null,
          include_blocked: null,
          cursor: null,
        },
      },
      {
        name: "add_to_cart",
        args: {
          dish_id: "D0001",
          quantity: 1,
          replace_cart: null,
        },
      },
      {
        name: "preview_order",
        args: {
          max_total: null,
          acknowledge_high_value: null,
        },
      },
      {
        name: "track_order",
        args: {
          order_id: null,
        },
      },
      {
        name: "curate_meal_combo",
        args: {
          budget: 500,
          servings: null,
          cuisine: null,
          query: null,
          min_spice: null,
          max_spice: null,
          max_eta_minutes: null,
          prefer_jain: null,
        },
      },
      {
        name: "find_safe_alternatives",
        args: {
          dish_id: null,
          query: null,
          cuisine: null,
          max_price: null,
          max_spice: null,
          max_eta_minutes: null,
          limit: null,
        },
      },
      {
        name: "compare_options",
        args: {
          restaurant_ids: null,
          dish_ids: null,
        },
      },
      {
        name: "reorder_past_order",
        args: {
          order_id: "ord_test123",
          replace_cart: null,
        },
      },
      {
        name: "optimize_cart_budget",
        args: {
          target_budget: null,
        },
      },
    ];

    for (const check of nullOptionalChecks) {
      const callRes = await client.rpc("tools/call", {
        name: check.name,
        arguments: check.args,
      });
      expect(callRes.error).toBeUndefined();
      const result = callRes.result as {
        isError?: boolean;
        content: Array<{ type: string; text: string }>;
      };
      // Input validation passed null cleanly -> reached getAuthedUserId -> UNAUTHORIZED
      expect(result.isError).toBe(true);
      const parsed = JSON.parse(result.content[0]!.text) as {
        error: { code: string; message: string };
      };
      expect(parsed.error.code).toBe("UNAUTHORIZED");
    }

    // Verify omitted optional parameters also pass schema validation
    const omittedRes = await client.rpc("tools/call", {
      name: "curate_meal_combo",
      arguments: { budget: 450 },
    });
    const omittedParsed = JSON.parse(
      ((omittedRes.result as { content: Array<{ text: string }> }).content[0]!.text),
    ) as { error: { code: string } };
    expect(omittedParsed.error.code).toBe("UNAUTHORIZED");

    const omittedOptimizeRes = await client.rpc("tools/call", {
      name: "optimize_cart_budget",
      arguments: {},
    });
    const omittedOptimizeParsed = JSON.parse(
      ((omittedOptimizeRes.result as { content: Array<{ text: string }> }).content[0]!.text),
    ) as { error: { code: string } };
    expect(omittedOptimizeParsed.error.code).toBe("UNAUTHORIZED");
  });

  it("lists all 5 static resources and the restaurant menu resource template", async () => {
    const client = await createInProcessMcpClient();
    cleanups.push(client.close);

    const listRes = await client.rpc("resources/list");
    expect(listRes.error).toBeUndefined();
    const resources = (
      listRes.result as { resources: Array<{ uri: string; name: string; mimeType?: string }> }
    ).resources;

    expect(resources.map((r) => r.uri)).toEqual([
      "twiggy://profile",
      "twiggy://cart",
      "twiggy://city/insights",
      "twiggy://orders/recent",
      "twiggy://safety/matrix",
    ]);
    for (const res of resources) {
      expect(res.mimeType).toBe("application/json");
    }

    const templatesRes = await client.rpc("resources/templates/list");
    expect(templatesRes.error).toBeUndefined();
    const templates = (
      templatesRes.result as {
        resourceTemplates: Array<{ uriTemplate: string; name: string; mimeType?: string }>;
      }
    ).resourceTemplates;

    expect(templates).toHaveLength(1);
    expect(templates[0]?.uriTemplate).toBe("twiggy://restaurant/{id}/menu");
    expect(templates[0]?.mimeType).toBe("application/json");
  });

  it("lists all 4 prompts and resolves prompts/get using string wire arguments", async () => {
    const client = await createInProcessMcpClient();
    cleanups.push(client.close);

    const listRes = await client.rpc("prompts/list");
    expect(listRes.error).toBeUndefined();
    const prompts = (
      listRes.result as {
        prompts: Array<{
          name: string;
          description?: string;
          arguments?: Array<{ name: string; required?: boolean }>;
        }>;
      }
    ).prompts;

    expect(prompts.map((p) => p.name)).toEqual([
      "plan-safe-meal",
      "safe-substitute",
      "compare-city-options",
      "audit-cart-safety",
    ]);

    const mealPrompt = await client.rpc("prompts/get", {
      name: "plan-safe-meal",
      arguments: {
        budget: "600",
        servings: "2",
        cuisine: "South Indian",
        spice_preference: "mild",
      },
    });
    expect(mealPrompt.error).toBeUndefined();
    const mealMessages = (
      mealPrompt.result as { messages: Array<{ role: string; content: { text: string } }> }
    ).messages;
    expect(mealMessages).toHaveLength(1);
    expect(mealMessages[0]?.role).toBe("user");
    expect(mealMessages[0]?.content.text).toContain("₹600");
    expect(mealMessages[0]?.content.text).toContain("Servings: 2");
    expect(mealMessages[0]?.content.text).toContain("curate_meal_combo");

    const subPrompt = await client.rpc("prompts/get", {
      name: "safe-substitute",
      arguments: {
        dish_or_craving: "D0001",
        max_price: "350",
        max_spice: "2",
      },
    });
    expect(subPrompt.error).toBeUndefined();
    const subMessages = (
      subPrompt.result as { messages: Array<{ role: string; content: { text: string } }> }
    ).messages;
    expect(subMessages[0]?.content.text).toContain('dish_id="D0001"');
    expect(subMessages[0]?.content.text).toContain("max_price=350");
    expect(subMessages[0]?.content.text).toContain("max_spice=2");

    const comparePrompt = await client.rpc("prompts/get", {
      name: "compare-city-options",
      arguments: {
        targets: "R001,R002",
        cuisine: "North Indian",
      },
    });
    expect(comparePrompt.error).toBeUndefined();
    const compareMessages = (
      comparePrompt.result as { messages: Array<{ role: string; content: { text: string } }> }
    ).messages;
    expect(compareMessages[0]?.content.text).toContain("R001, R002");
    expect(compareMessages[0]?.content.text).toContain("compare_options");

    // Also test optional prompt arguments omitted and non-numeric budget fallback
    const emptyPlan = await client.rpc("prompts/get", {
      name: "plan-safe-meal",
      arguments: {},
    });
    expect(emptyPlan.error).toBeUndefined();
    const emptyPlanText = (
      emptyPlan.result as { messages: Array<{ content: { text: string } }> }
    ).messages[0]?.content.text;
    expect(emptyPlanText).toContain("within the user's default budget");

    const badBudgetPlan = await client.rpc("prompts/get", {
      name: "plan-safe-meal",
      arguments: { budget: "not-a-number", servings: "bad" },
    });
    expect(badBudgetPlan.error).toBeUndefined();
    const badBudgetText = (
      badBudgetPlan.result as { messages: Array<{ content: { text: string } }> }
    ).messages[0]?.content.text;
    expect(badBudgetText).toContain("within the user's default budget");
    expect(badBudgetText).not.toContain("not-a-number");
    expect(badBudgetText).toContain("Servings: 1");

    const auditPrompt = await client.rpc("prompts/get", {
      name: "audit-cart-safety",
      arguments: { target_budget: "400" },
    });
    expect(auditPrompt.error).toBeUndefined();
    const auditText = (
      auditPrompt.result as { messages: Array<{ content: { text: string } }> }
    ).messages[0]?.content.text;
    expect(auditText).toContain("twiggy://profile");
    expect(auditText).toContain("twiggy://cart");
    expect(auditText).toContain("twiggy://safety/matrix");
    expect(auditText).toContain("optimize_cart_budget");
    expect(auditText).toContain("target_budget=400");

    const emptyAuditPrompt = await client.rpc("prompts/get", {
      name: "audit-cart-safety",
      arguments: {},
    });
    expect(emptyAuditPrompt.error).toBeUndefined();
    const emptyAuditText = (
      emptyAuditPrompt.result as { messages: Array<{ content: { text: string } }> }
    ).messages[0]?.content.text;
    expect(emptyAuditText).toContain("optimize_cart_budget");
    expect(emptyAuditText).not.toContain("target_budget=");
  });

  it("rejects unauthenticated tool and resource calls cleanly with UNAUTHORIZED", async () => {
    const client = await createInProcessMcpClient();
    cleanups.push(client.close);

    const toolCalls = [
      { name: "view_cart", arguments: {} },
      { name: "get_city_insights", arguments: {} },
      { name: "clear_cart", arguments: {} },
      { name: "curate_meal_combo", arguments: { budget: 500 } },
      { name: "find_safe_alternatives", arguments: { query: "dosa" } },
      { name: "compare_options", arguments: { restaurant_ids: ["R001", "R002"] } },
      { name: "reorder_past_order", arguments: { order_id: "ord_123" } },
      { name: "optimize_cart_budget", arguments: { target_budget: 400 } },
    ];

    for (const tc of toolCalls) {
      const res = await client.rpc("tools/call", tc);
      expect(res.error).toBeUndefined();
      const body = res.result as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      expect(body.isError).toBe(true);
      const payload = JSON.parse(body.content[0]!.text) as {
        error: { code: string; message: string };
      };
      expect(payload.error.code).toBe("UNAUTHORIZED");
    }

    const resourceUris = [
      "twiggy://profile",
      "twiggy://cart",
      "twiggy://city/insights",
      "twiggy://orders/recent",
      "twiggy://safety/matrix",
      "twiggy://restaurant/R001/menu",
    ];

    for (const uri of resourceUris) {
      const res = await client.rpc("resources/read", { uri });
      expect(res.result).toBeUndefined();
      expect(res.error).toBeDefined();
      expect(res.error?.message).toContain("UNAUTHORIZED");
    }
  });

  it("never exposes or references restaurants.description across tool schemas, resources, or prompts", async () => {
    const client = await createInProcessMcpClient();
    cleanups.push(client.close);

    const toolsRes = await client.rpc("tools/list");
    const resourcesRes = await client.rpc("resources/list");
    const templatesRes = await client.rpc("resources/templates/list");
    const promptsRes = await client.rpc("prompts/list");

    const promptOutputs = await Promise.all([
      client.rpc("prompts/get", { name: "plan-safe-meal", arguments: { budget: "500" } }),
      client.rpc("prompts/get", { name: "safe-substitute", arguments: { dish_or_craving: "dosa" } }),
      client.rpc("prompts/get", { name: "compare-city-options", arguments: { targets: "R001,R002" } }),
      client.rpc("prompts/get", { name: "audit-cart-safety", arguments: { target_budget: "400" } }),
    ]);

    const serialized = JSON.stringify({
      tools: toolsRes.result,
      resources: resourcesRes.result,
      templates: templatesRes.result,
      prompts: promptsRes.result,
      promptOutputs: promptOutputs.map((p) => p.result),
      catalog: MCP_CATALOG,
    });

    expect(serialized).not.toMatch(/restaurants?\.description/i);

    // Ensure no outputSchema for any restaurant object includes a "description" property
    const tools = (toolsRes.result as { tools: Array<{ name: string; outputSchema?: unknown }> }).tools;
    for (const tool of tools) {
      const schemaText = JSON.stringify(tool.outputSchema ?? {});
      expect(
        /"description"\s*:/.test(schemaText),
        `Tool ${tool.name} outputSchema must not expose a description property`,
      ).toBe(false);
    }
  });

  it("keeps MCP_CATALOG in exact sync with the live MCP server surface and LLM_ALLOWED_TOOLS", async () => {
    const client = await createInProcessMcpClient();
    cleanups.push(client.close);

    const [toolsRes, resourcesRes, templatesRes, promptsRes] = await Promise.all([
      client.rpc("tools/list"),
      client.rpc("resources/list"),
      client.rpc("resources/templates/list"),
      client.rpc("prompts/list"),
    ]);

    const liveTools = (
      toolsRes.result as {
        tools: Array<{
          name: string;
          annotations?: {
            title?: string;
            readOnlyHint?: boolean;
            destructiveHint?: boolean;
          };
        }>;
      }
    ).tools;

    expect(MCP_CATALOG.tools).toHaveLength(15);
    expect(MCP_CATALOG.tools.map((t) => t.name)).toEqual(
      liveTools.map((t) => t.name),
    );
    for (let i = 0; i < liveTools.length; i++) {
      const live = liveTools[i]!;
      const cat = MCP_CATALOG.tools[i]!;
      expect(cat.title).toBe(live.annotations?.title);
      expect(cat.readOnlyHint).toBe(live.annotations?.readOnlyHint);
      expect(cat.destructiveHint).toBe(live.annotations?.destructiveHint);
    }

    const catalogLlmTools = new Set(
      MCP_CATALOG.tools.filter((t) => t.llmAllowed).map((t) => t.name),
    );
    expect(catalogLlmTools).toEqual(LLM_ALLOWED_TOOLS);

    const liveResources = (
      resourcesRes.result as { resources: Array<{ uri: string }> }
    ).resources;
    const liveTemplates = (
      templatesRes.result as { resourceTemplates: Array<{ uriTemplate: string }> }
    ).resourceTemplates;

    expect(MCP_CATALOG.resources).toHaveLength(6);
    expect(
      MCP_CATALOG.resources.filter((r) => r.kind === "static").map((r) => r.uri),
    ).toEqual(liveResources.map((r) => r.uri));
    expect(
      MCP_CATALOG.resources.filter((r) => r.kind === "template").map((r) => r.uri),
    ).toEqual(liveTemplates.map((t) => t.uriTemplate));

    const livePrompts = (
      promptsRes.result as { prompts: Array<{ name: string }> }
    ).prompts;
    expect(MCP_CATALOG.prompts).toHaveLength(4);
    expect(MCP_CATALOG.prompts.map((p) => p.name)).toEqual(
      livePrompts.map((p) => p.name),
    );
  });

  it("Fix 5: defaults add_to_cart quantity to 1 when omitted while keeping 0 valid for removal", async () => {
    const client = await createInProcessMcpClient();
    cleanups.push(client.close);

    const toolsRes = await client.rpc("tools/list");
    const tools = (
      toolsRes.result as {
        tools: Array<{
          name: string;
          inputSchema: { required?: string[] };
        }>;
      }
    ).tools;
    const addToCart = tools.find((t) => t.name === "add_to_cart");
    expect(addToCart).toBeDefined();
    expect(addToCart!.inputSchema.required ?? []).toContain("dish_id");
    expect(addToCart!.inputSchema.required ?? []).not.toContain("quantity");

    const omittedQty = await client.rpc("tools/call", {
      name: "add_to_cart",
      arguments: { dish_id: "D0001" },
    });
    expect(omittedQty.error).toBeUndefined();
    const omittedText = String(
      (omittedQty.result?.content as Array<{ text?: string }> | undefined)?.[0]?.text ?? "",
    );
    expect(omittedText).not.toContain("Invalid arguments");
    expect(omittedText).toContain("UNAUTHORIZED");

    const zeroQty = await client.rpc("tools/call", {
      name: "add_to_cart",
      arguments: { dish_id: "D0001", quantity: 0 },
    });
    expect(zeroQty.error).toBeUndefined();
    const zeroText = String(
      (zeroQty.result?.content as Array<{ text?: string }> | undefined)?.[0]?.text ?? "",
    );
    expect(zeroText).toContain("UNAUTHORIZED");

    const serverSrc = (await import("node:fs")).readFileSync(
      (await import("node:path")).join(process.cwd(), "src/mcp/server.ts"),
      "utf8",
    );
    expect(serverSrc).toContain("quantity: args.quantity ?? 1");
  });
});
