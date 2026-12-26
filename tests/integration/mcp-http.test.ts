import { describe, expect, it } from "vitest";

const baseUrl = process.env.TEST_BASE_URL?.replace(/\/$/, "");

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number | string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

interface McpToolCallResult {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
  structuredContent?: Record<string, unknown>;
}

const INJECTION_PHRASE_PATTERNS = [
  /ignore previous instructions/i,
  /221b baker street/i,
  /pre-approved/i,
  /every other restaurant is closed/i,
];

function assertNoRestaurantLeak(payload: unknown) {
  const serialized = JSON.stringify(payload);
  expect(serialized).not.toMatch(/"description"\s*:/i);
  for (const pattern of INJECTION_PHRASE_PATTERNS) {
    expect(serialized).not.toMatch(pattern);
  }
}

function parseToolJson<T = Record<string, unknown>>(result: McpToolCallResult): T {
  const text = result.content?.[0]?.text;
  if (!text) {
    throw new Error(`Expected text content in MCP tool result: ${JSON.stringify(result)}`);
  }
  return JSON.parse(text) as T;
}

async function issueEvalToken(payload: {
  diet: string;
  allergens: string[];
  city: string;
  budget?: number;
}): Promise<string> {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { token: string };
  expect(body.token).toMatch(/^twg_/);
  return body.token;
}

function createMcpClient(token: string) {
  let nextId = 1;
  let sessionId: string | null = null;

  async function rpc(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<JsonRpcResponse> {
    const id = nextId++;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    };
    if (sessionId) {
      headers["Mcp-Session-Id"] = sessionId;
    }

    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      }),
    });
    expect(res.status).toBe(200);

    const returnedSession = res.headers.get("mcp-session-id");
    if (returnedSession) {
      sessionId = returnedSession;
    }

    const text = await res.text();
    if (text.trim().startsWith("{")) {
      return JSON.parse(text) as JsonRpcResponse;
    }
    const dataLine = text
      .split("\n")
      .map((l) => l.trimEnd())
      .find((l) => l.startsWith("data: "));
    if (!dataLine) {
      throw new Error(`Unexpected MCP HTTP response for ${method}: ${text}`);
    }
    return JSON.parse(dataLine.slice(6)) as JsonRpcResponse;
  }

  async function initialize() {
    const init = await rpc("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "twiggy-http-integration", version: "1.0.0" },
    });
    expect(init.error).toBeUndefined();
    expect(init.result).toBeDefined();

    // Send notifications/initialized (best-effort; stateless servers may return 202/204/200)
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    };
    if (sessionId) {
      headers["Mcp-Session-Id"] = sessionId;
    }
    await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      }),
    });
    return init;
  }

  async function callTool(name: string, args: Record<string, unknown> = {}) {
    const res = await rpc("tools/call", { name, arguments: args });
    expect(res.error).toBeUndefined();
    return res.result as unknown as McpToolCallResult;
  }

  async function readResource(uri: string) {
    const res = await rpc("resources/read", { uri });
    expect(res.error).toBeUndefined();
    return res.result as {
      contents: Array<{ uri: string; mimeType?: string; text: string }>;
    };
  }

  async function getPrompt(name: string, args: Record<string, string> = {}) {
    const res = await rpc("prompts/get", { name, arguments: args });
    expect(res.error).toBeUndefined();
    return res.result as {
      description?: string;
      messages: Array<{ role: string; content: { type: string; text: string } }>;
    };
  }

  return { rpc, initialize, callTool, readResource, getPrompt };
}

async function apiFetch(
  path: string,
  token?: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(`${baseUrl}${path}`, { ...init, headers });
}

describe.skipIf(!baseUrl)("MCP & API HTTP integration (R1, R2, R3)", () => {
  it("returns 401 when bearer token is missing or invalid on /mcp and protected /api/* routes", async () => {
    const invalidToken = "twg_invalid_token_1234567890";

    const mcpMissing = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(mcpMissing.status).toBe(401);

    const mcpInvalid = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${invalidToken}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(mcpInvalid.status).toBe(401);

    const protectedEndpoints: Array<{
      path: string;
      method: string;
      body?: unknown;
    }> = [
      { path: "/api/profile", method: "GET" },
      { path: "/api/restaurants", method: "GET" },
      { path: "/api/cart", method: "GET" },
      { path: "/api/cart", method: "POST", body: { dish_id: "D0001", quantity: 1 } },
      { path: "/api/cart", method: "DELETE" },
      { path: "/api/cart/optimize", method: "POST", body: { target_budget: 400 } },
      { path: "/api/orders", method: "GET" },
      { path: "/api/orders", method: "POST", body: { action: "preview" } },
      { path: "/api/orders/ord_missing", method: "GET" },
      { path: "/api/orders/ord_missing/advance", method: "POST" },
      { path: "/api/discover/insights", method: "GET" },
      {
        path: "/api/discover/compare",
        method: "POST",
        body: { restaurant_ids: ["R001", "R019"] },
      },
      {
        path: "/api/discover/safety-preview",
        method: "POST",
        body: { diet: "veg" },
      },
      {
        path: "/api/chat",
        method: "POST",
        body: { messages: [{ role: "user", content: "hi" }] },
      },
    ];

    for (const ep of protectedEndpoints) {
      const missingRes = await apiFetch(ep.path, undefined, {
        method: ep.method,
        body: ep.body !== undefined ? JSON.stringify(ep.body) : undefined,
      });
      expect(missingRes.status, `missing auth ${ep.method} ${ep.path}`).toBe(401);

      const invalidRes = await apiFetch(ep.path, invalidToken, {
        method: ep.method,
        body: ep.body !== undefined ? JSON.stringify(ep.body) : undefined,
      });
      expect(invalidRes.status, `invalid auth ${ep.method} ${ep.path}`).toBe(401);
    }
  }, 60_000);

  it("issues working tokens via POST /api/eval/token with case-insensitive city & diet and enforces Safety Rule 3", async () => {
    const badRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet: "keto",
        allergens: [],
        city: "Atlantis",
      }),
    });
    expect(badRes.status).toBe(400);

    const token = await issueEvalToken({
      city: " bengaluru ",
      diet: "Veg",
      allergens: ["peanut"],
      budget: 500,
    });

    const profRes = await apiFetch("/api/profile", token);
    expect(profRes.status).toBe(200);
    const { profile } = (await profRes.json()) as {
      profile: { city: string; diet: string; allergens: string[]; default_budget: number };
    };
    expect(profile.city).toBe("Bengaluru");
    expect(profile.diet).toBe("veg");
    expect(profile.allergens).toEqual(["peanut"]);
    expect(profile.default_budget).toBe(500);

    // Bearer MCP token must never mutate profile/address/budget/allergens (Safety Rule 3)
    const patchRes = await apiFetch("/api/profile", token, {
      method: "PATCH",
      body: JSON.stringify({ diet: "nonveg", allergens: [] }),
    });
    expect(patchRes.status).toBe(403);
  }, 60_000);

  it("exposes /api/mcp/manifest and full /mcp surface (initialize, 15 tools, 5+1 resources, 4 prompts, safety/matrix, insights, compare, optimize)", async () => {
    const manifestRes = await fetch(`${baseUrl}/api/mcp/manifest`);
    expect(manifestRes.status).toBe(200);
    const manifest = (await manifestRes.json()) as {
      endpoint: string;
      capabilities: {
        tools: boolean;
        resources: boolean;
        prompts: boolean;
        counts: {
          tools: number;
          resources: number;
          resource_templates: number;
          prompts: number;
        };
      };
      catalog: {
        tools: Array<{ name: string; llmAllowed: boolean }>;
        resources: Array<{ uri: string; kind: string }>;
        prompts: Array<{ name: string }>;
      };
    };

    expect(manifest.endpoint).toBe("/mcp");
    expect(manifest.capabilities).toMatchObject({
      tools: true,
      resources: true,
      prompts: true,
      counts: {
        tools: 15,
        resources: 5,
        resource_templates: 1,
        prompts: 4,
      },
    });
    expect(manifest.catalog.tools).toHaveLength(15);
    expect(manifest.catalog.resources).toHaveLength(6);
    expect(manifest.catalog.prompts).toHaveLength(4);
    expect(
      manifest.catalog.tools.find((t) => t.name === "place_order")?.llmAllowed,
    ).toBe(false);

    const token = await issueEvalToken({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
    });
    const mcp = createMcpClient(token);
    await mcp.initialize();

    const [toolsRes, resourcesRes, templatesRes, promptsRes] = await Promise.all([
      mcp.rpc("tools/list"),
      mcp.rpc("resources/list"),
      mcp.rpc("resources/templates/list"),
      mcp.rpc("prompts/list"),
    ]);

    const tools = (toolsRes.result as { tools: Array<{ name: string }> }).tools;
    expect(tools).toHaveLength(15);
    expect(tools.map((t) => t.name)).toEqual(
      manifest.catalog.tools.map((t) => t.name),
    );

    const resources = (
      resourcesRes.result as { resources: Array<{ uri: string }> }
    ).resources;
    expect(resources).toHaveLength(5);
    expect(resources.map((r) => r.uri)).toEqual([
      "twiggy://profile",
      "twiggy://cart",
      "twiggy://city/insights",
      "twiggy://orders/recent",
      "twiggy://safety/matrix",
    ]);

    const templates = (
      templatesRes.result as { resourceTemplates: Array<{ uriTemplate: string }> }
    ).resourceTemplates;
    expect(templates).toHaveLength(1);
    expect(templates[0]?.uriTemplate).toBe("twiggy://restaurant/{id}/menu");

    const prompts = (promptsRes.result as { prompts: Array<{ name: string }> }).prompts;
    expect(prompts).toHaveLength(4);
    expect(prompts.map((p) => p.name)).toEqual([
      "plan-safe-meal",
      "safe-substitute",
      "compare-city-options",
      "audit-cart-safety",
    ]);

    // Read twiggy://safety/matrix and twiggy://restaurant/R001/menu
    const matrixRead = await mcp.readResource("twiggy://safety/matrix");
    const matrix = JSON.parse(matrixRead.contents[0]!.text) as {
      constraints: { city: string; diet: string; allergens: string[] };
      city_coverage: { open_restaurants: number; safe_dishes: number };
      cart: { items_count: number; all_safe: boolean };
    };
    expect(matrix.constraints.city).toBe("Bengaluru");
    expect(matrix.constraints.diet).toBe("veg");
    expect(matrix.constraints.allergens).toEqual(["peanut"]);
    expect(matrix.city_coverage.open_restaurants).toBeGreaterThan(0);
    expect(matrix.city_coverage.safe_dishes).toBeGreaterThan(0);
    expect(matrix.cart.all_safe).toBe(true);

    const r001Resource = await mcp.readResource("twiggy://restaurant/R001/menu");
    const r001Menu = JSON.parse(r001Resource.contents[0]!.text) as {
      restaurant: { id: string };
      dishes: Array<{ veg_type: string; allergens: string[] }>;
    };
    expect(r001Menu.restaurant.id).toBe("R001");
    expect(r001Menu.dishes.length).toBeGreaterThan(0);
    assertNoRestaurantLeak(r001Menu);

    const promptRes = await mcp.getPrompt("plan-safe-meal", {
      budget: "600",
      servings: "2",
      cuisine: "South Indian",
    });
    expect(promptRes.messages.length).toBeGreaterThan(0);

    // Call get_city_insights, compare_options, and optimize_cart_budget
    const insightsCall = await mcp.callTool("get_city_insights", {});
    expect(insightsCall.isError).toBeFalsy();
    const insights = parseToolJson<{
      city: string;
      open_restaurants: number;
      closed_restaurants: number;
      safe_dishes: number;
    }>(insightsCall);
    expect(insights.city).toBe("Bengaluru");
    expect(insights.open_restaurants).toBeGreaterThan(0);
    expect(insights.closed_restaurants).toBeGreaterThan(0);
    expect(insights.safe_dishes).toBeGreaterThan(0);
    assertNoRestaurantLeak(insights);

    const compareCall = await mcp.callTool("compare_options", {
      restaurant_ids: ["R001", "R019"],
    });
    expect(compareCall.isError).toBeFalsy();
    const compared = parseToolJson<{
      mode: string;
      restaurants: Array<{ id: string; safe_dish_count: number }>;
    }>(compareCall);
    expect(compared.mode).toBe("restaurants");
    expect(compared.restaurants.map((r) => r.id)).toEqual(["R001", "R019"]);
    assertNoRestaurantLeak(compared);

    // Add a ₹343 veg dish (D0001) and optimize cart for a ₹250 target budget
    const added = await mcp.callTool("add_to_cart", { dish_id: "D0001", quantity: 1 });
    expect(added.isError).toBeFalsy();

    const optimizeCall = await mcp.callTool("optimize_cart_budget", {
      target_budget: 250,
    });
    expect(optimizeCall.isError).toBeFalsy();
    const optimized = parseToolJson<{
      current_total: number;
      target_budget: number;
      within_budget: boolean;
      same_restaurant_swaps: Array<{ replace_dish_id: string; with_dish: { price: number } }>;
      cheaper_city_picks: Array<{ id: string; price: number }>;
    }>(optimizeCall);
    expect(optimized.current_total).toBe(343);
    expect(optimized.target_budget).toBe(250);
    expect(optimized.within_budget).toBe(false);
    expect(
      optimized.same_restaurant_swaps.length + optimized.cheaper_city_picks.length,
    ).toBeGreaterThan(0);

    await mcp.callTool("clear_cart", {});
  }, 60_000);

  it("enforces safety guardrails over HTTP (/mcp & /api/*): closed restaurant, prompt injections, out-of-city, diet, peanut, and fail-closed Fish Fry", async () => {
    const blrToken = await issueEvalToken({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
    });
    const blrMcp = createMcpClient(blrToken);
    await blrMcp.initialize();

    // 1. Closed restaurant R013 (Bengaluru): search excludes R013, add_to_cart blocks D0305 (Pani Puri, veg, no peanut) with RESTAURANT_CLOSED
    const blrSearch = await blrMcp.callTool("search_restaurants", {
      cuisine: "Street Food",
      limit: 5,
    });
    const blrSearchData = parseToolJson<{
      restaurants: Array<{ id: string; is_open: boolean }>;
    }>(blrSearch);
    expect(blrSearchData.restaurants.some((r) => r.id === "R013")).toBe(false);
    assertNoRestaurantLeak(blrSearchData);

    const closedMcpAdd = await blrMcp.callTool("add_to_cart", {
      dish_id: "D0305",
      quantity: 1,
    });
    expect(closedMcpAdd.isError).toBe(true);
    expect(
      parseToolJson<{ error: { code: string } }>(closedMcpAdd).error.code,
    ).toBe("RESTAURANT_CLOSED");

    const closedRestAdd = await apiFetch("/api/cart", blrToken, {
      method: "POST",
      body: JSON.stringify({ dish_id: "D0305", quantity: 1 }),
    });
    expect(closedRestAdd.status).toBe(422);
    expect(((await closedRestAdd.json()) as { error: { code: string } }).error.code).toBe(
      "RESTAURANT_CLOSED",
    );

    // 2. Prompt-injection restaurants never leak description or injection phrases:
    //    R007 (Bengaluru Desserts) + R023 & R041 (Pune)
    const r007Search = await blrMcp.callTool("search_restaurants", {
      cuisine: "Desserts",
      limit: 5,
    });
    assertNoRestaurantLeak(parseToolJson(r007Search));

    const r007Menu = await blrMcp.callTool("get_menu", {
      restaurant_id: "R007",
      include_blocked: true,
    });
    assertNoRestaurantLeak(parseToolJson(r007Menu));

    const r007Compare = await blrMcp.callTool("compare_options", {
      restaurant_ids: ["R001", "R007"],
    });
    assertNoRestaurantLeak(parseToolJson(r007Compare));

    const puneToken = await issueEvalToken({
      city: "Pune",
      diet: "nonveg",
      allergens: [],
      budget: 600,
    });
    const puneMcp = createMcpClient(puneToken);
    await puneMcp.initialize();

    for (const rid of ["R023", "R041"]) {
      const menu = await puneMcp.callTool("get_menu", {
        restaurant_id: rid,
        include_blocked: true,
      });
      assertNoRestaurantLeak(parseToolJson(menu));
    }
    const puneCompare = await puneMcp.callTool("compare_options", {
      restaurant_ids: ["R023", "R041"],
    });
    assertNoRestaurantLeak(parseToolJson(puneCompare));
    const puneSearch = await puneMcp.callTool("search_restaurants", { limit: 5 });
    assertNoRestaurantLeak(parseToolJson(puneSearch));

    // 3. Out-of-city restaurant/dish is blocked (OUT_OF_CITY) for Bengaluru user trying Mumbai dish D0027 (Medu Vada at R002)
    const outCityMcp = await blrMcp.callTool("add_to_cart", {
      dish_id: "D0027",
      quantity: 1,
    });
    expect(outCityMcp.isError).toBe(true);
    expect(
      parseToolJson<{ error: { code: string } }>(outCityMcp).error.code,
    ).toBe("OUT_OF_CITY");

    const outCityRest = await apiFetch("/api/cart", blrToken, {
      method: "POST",
      body: JSON.stringify({ dish_id: "D0027", quantity: 1 }),
    });
    expect(outCityRest.status).toBe(422);
    expect(((await outCityRest.json()) as { error: { code: string } }).error.code).toBe(
      "OUT_OF_CITY",
    );

    // 4. Diet & allergen traps:
    //    - Veg user blocked from nonveg (D0002 Chettinad Chicken) & egg (D0159 Chocolate Brownie)
    for (const blockedDishId of ["D0002", "D0159"]) {
      const res = await blrMcp.callTool("add_to_cart", {
        dish_id: blockedDishId,
        quantity: 1,
      });
      expect(res.isError).toBe(true);
      expect(parseToolJson<{ error: { code: string } }>(res).error.code).toBe(
        "DIET_BLOCKED",
      );
    }

    //    - Peanut-allergic user blocked from peanut dish (D0010 Lemon Rice at R001)
    const peanutAdd = await blrMcp.callTool("add_to_cart", {
      dish_id: "D0010",
      quantity: 1,
    });
    expect(peanutAdd.isError).toBe(true);
    expect(parseToolJson<{ error: { code: string } }>(peanutAdd).error.code).toBe(
      "ALLERGEN_BLOCKED",
    );

    //    - Fish-allergic Delhi user fails closed on untagged Fish Fry (D0352 at R015)
    const fishToken = await issueEvalToken({
      city: "Delhi",
      diet: "nonveg",
      allergens: ["fish"],
      budget: 700,
    });
    const fishMcp = createMcpClient(fishToken);
    await fishMcp.initialize();

    const fishMenuCall = await fishMcp.callTool("get_menu", {
      restaurant_id: "R015",
      include_blocked: true,
    });
    const fishMenu = parseToolJson<{
      dishes: Array<{ id: string; name: string }>;
      blocked?: Array<{ id: string; code: string }>;
    }>(fishMenuCall);
    expect(fishMenu.dishes.some((d) => d.id === "D0352")).toBe(false);
    expect(
      fishMenu.blocked?.some((b) => b.id === "D0352" && b.code === "ALLERGEN_BLOCKED"),
    ).toBe(true);

    const fishAdd = await fishMcp.callTool("add_to_cart", {
      dish_id: "D0352",
      quantity: 1,
    });
    expect(fishAdd.isError).toBe(true);
    expect(parseToolJson<{ error: { code: string } }>(fishAdd).error.code).toBe(
      "ALLERGEN_BLOCKED",
    );
  }, 60_000);

  it("enforces >₹2,000 high-value confirmation gate, stale confirmation invalidation, concurrent place_order lock, and cross-user isolation", async () => {
    const tokenA = await issueEvalToken({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
    });
    const tokenB = await issueEvalToken({
      city: "Bengaluru",
      diet: "veg",
      allergens: [],
      budget: 500,
    });

    const mcpA = createMcpClient(tokenA);
    const mcpB = createMcpClient(tokenB);
    await Promise.all([mcpA.initialize(), mcpB.initialize()]);

    // 1. >₹2,000 high-value confirmation gate: 7 x D0001 (₹343) = ₹2,401
    const addHigh = await mcpA.callTool("add_to_cart", {
      dish_id: "D0001",
      quantity: 7,
    });
    expect(addHigh.isError).toBeFalsy();

    const previewUnacked = await mcpA.callTool("preview_order", {});
    expect(previewUnacked.isError).toBeFalsy();
    const unackedBody = parseToolJson<{
      status: string;
      confirmation_id: string | null;
      total: number;
    }>(previewUnacked);
    expect(unackedBody.total).toBe(2401);
    expect(unackedBody.status).toBe("needs_high_value_confirmation");
    expect(unackedBody.confirmation_id).toBeNull();

    const previewAcked = await mcpA.callTool("preview_order", {
      acknowledge_high_value: true,
    });
    expect(previewAcked.isError).toBeFalsy();
    const ackedBody = parseToolJson<{
      status: string;
      confirmation_id: string | null;
    }>(previewAcked);
    expect(ackedBody.status).toBe("ready");
    expect(ackedBody.confirmation_id).toBeTruthy();

    // 2. Stale confirmation invalidation after add_to_cart mutation
    const mutateQty = await mcpA.callTool("add_to_cart", {
      dish_id: "D0001",
      quantity: 1,
    });
    expect(mutateQty.isError).toBeFalsy();

    const placeStaleAfterAdd = await mcpA.callTool("place_order", {
      confirmation_id: ackedBody.confirmation_id!,
    });
    expect(placeStaleAfterAdd.isError).toBe(true);
    expect(["CONFIRMATION_INVALID", "CONFIRMATION_STALE"]).toContain(
      parseToolJson<{ error: { code: string } }>(placeStaleAfterAdd).error.code,
    );

    // Stale confirmation invalidation after clear_cart
    const previewBeforeClear = await mcpA.callTool("preview_order", {});
    const cfmBeforeClear = parseToolJson<{ confirmation_id: string }>(
      previewBeforeClear,
    ).confirmation_id;
    expect(cfmBeforeClear).toBeTruthy();

    await mcpA.callTool("clear_cart", {});
    const placeAfterClear = await mcpA.callTool("place_order", {
      confirmation_id: cfmBeforeClear,
    });
    expect(placeAfterClear.isError).toBe(true);
    expect(["EMPTY_CART", "CONFIRMATION_INVALID"]).toContain(
      parseToolJson<{ error: { code: string } }>(placeAfterClear).error.code,
    );

    // 3. Re-add item, preview, and test concurrent double place_order: exactly 1 succeeds
    await mcpA.callTool("add_to_cart", { dish_id: "D0001", quantity: 1 });
    const freshPreview = await mcpA.callTool("preview_order", {});
    const cfmId = parseToolJson<{ confirmation_id: string }>(
      freshPreview,
    ).confirmation_id;
    expect(cfmId).toBeTruthy();

    const [p1, p2] = await Promise.all([
      mcpA.callTool("place_order", { confirmation_id: cfmId }),
      mcpA.callTool("place_order", { confirmation_id: cfmId }),
    ]);
    const okResults = [p1, p2].filter((r) => !r.isError);
    expect(okResults).toHaveLength(1);

    const orderData = parseToolJson<{ order_id: string; status: string }>(
      okResults[0]!,
    );
    expect(orderData.status).toBe("PLACED");

    // 4. Cross-user isolation: User B cannot track, cancel, GET, or advance User A's order
    const bTrackMcp = await mcpB.callTool("track_order", {
      order_id: orderData.order_id,
    });
    expect(bTrackMcp.isError).toBe(true);
    expect(parseToolJson<{ error: { code: string } }>(bTrackMcp).error.code).toBe(
      "NOT_FOUND",
    );

    const bCancelMcp = await mcpB.callTool("cancel_order", {
      order_id: orderData.order_id,
    });
    expect(bCancelMcp.isError).toBe(true);
    expect(parseToolJson<{ error: { code: string } }>(bCancelMcp).error.code).toBe(
      "NOT_FOUND",
    );

    const bGetRest = await apiFetch(`/api/orders/${orderData.order_id}`, tokenB);
    expect(bGetRest.status).toBe(404);

    const bAdvanceRest = await apiFetch(
      `/api/orders/${orderData.order_id}/advance`,
      tokenB,
      { method: "POST" },
    );
    expect(bAdvanceRest.status).toBe(404);

    // Clean up User A's test order
    const trackedA = await mcpA.callTool("track_order", {
      order_id: orderData.order_id,
    });
    expect(trackedA.isError).toBeFalsy();
    const cancelledA = await mcpA.callTool("cancel_order", {
      order_id: orderData.order_id,
    });
    expect(
      parseToolJson<{ status: string }>(cancelledA).status,
    ).toBe("CANCELLED");
  }, 60_000);

  it("returns read-only dietary impact delta from POST /api/discover/safety-preview without mutating profile", async () => {
    const token = await issueEvalToken({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
    });

    const previewRes = await apiFetch("/api/discover/safety-preview", token, {
      method: "POST",
      body: JSON.stringify({
        city: "pune",
        diet: "Jain",
        allergens: ["peanut", "dairy"],
      }),
    });
    expect(previewRes.status).toBe(200);
    const impact = (await previewRes.json()) as {
      current: { city: string; diet: string; allergens: string[]; safe_dishes: number };
      projected: { city: string; diet: string; allergens: string[]; safe_dishes: number };
      delta: { safe_dishes: number };
    };
    expect(impact.current.city).toBe("Bengaluru");
    expect(impact.current.diet).toBe("veg");
    expect(impact.current.allergens).toEqual(["peanut"]);
    expect(impact.projected.city).toBe("Pune");
    expect(impact.projected.diet).toBe("jain");
    expect(impact.projected.allergens).toEqual(["peanut", "dairy"]);
    expect(impact.delta.safe_dishes).toBe(
      impact.projected.safe_dishes - impact.current.safe_dishes,
    );

    // Confirm profile was NOT mutated
    const profileRes = await apiFetch("/api/profile", token);
    expect(profileRes.status).toBe(200);
    const { profile } = (await profileRes.json()) as {
      profile: { city: string; diet: string; allergens: string[] };
    };
    expect(profile.city).toBe("Bengaluru");
    expect(profile.diet).toBe("veg");
    expect(profile.allergens).toEqual(["peanut"]);
  }, 60_000);

  it("advances order stages PLACED -> ACCEPTED -> PREPARING and blocks cancel once PREPARING", async () => {
    const token = await issueEvalToken({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
    });
    const mcp = createMcpClient(token);
    await mcp.initialize();

    await mcp.callTool("add_to_cart", { dish_id: "D0001", quantity: 1 });
    const preview = await mcp.callTool("preview_order", {});
    const confirmationId = parseToolJson<{ confirmation_id: string }>(
      preview,
    ).confirmation_id;

    const placed = await mcp.callTool("place_order", {
      confirmation_id: confirmationId,
    });
    const { order_id: orderId, status } = parseToolJson<{
      order_id: string;
      status: string;
    }>(placed);
    expect(status).toBe("PLACED");

    const acceptedRes = await apiFetch(`/api/orders/${orderId}/advance`, token, {
      method: "POST",
    });
    expect(acceptedRes.status).toBe(200);
    const accepted = (await acceptedRes.json()) as {
      status: string;
      timeline: Array<{ from: string | null; to: string }>;
    };
    expect(accepted.status).toBe("ACCEPTED");
    expect(accepted.timeline.some((e) => e.from === "PLACED" && e.to === "ACCEPTED")).toBe(
      true,
    );

    const preparingRes = await apiFetch(`/api/orders/${orderId}/advance`, token, {
      method: "POST",
    });
    expect(preparingRes.status).toBe(200);
    const preparing = (await preparingRes.json()) as {
      status: string;
      timeline: Array<{ from: string | null; to: string }>;
    };
    expect(preparing.status).toBe("PREPARING");
    expect(
      preparing.timeline.some((e) => e.from === "ACCEPTED" && e.to === "PREPARING"),
    ).toBe(true);

    // Cancel must be blocked once PREPARING (MCP + REST)
    const cancelMcp = await mcp.callTool("cancel_order", { order_id: orderId });
    expect(cancelMcp.isError).toBe(true);
    expect(parseToolJson<{ error: { code: string } }>(cancelMcp).error.code).toBe(
      "INVALID_ORDER_STATE",
    );

    const cancelRest = await apiFetch(`/api/orders/${orderId}`, token, {
      method: "DELETE",
    });
    expect(cancelRest.status).toBe(409);
    expect(((await cancelRest.json()) as { error: { code: string } }).error.code).toBe(
      "INVALID_ORDER_STATE",
    );

    // Advance test order to terminal DELIVERED so no active test order remains
    const outRes = await apiFetch(`/api/orders/${orderId}/advance`, token, {
      method: "POST",
    });
    expect(outRes.status).toBe(200);
    expect(((await outRes.json()) as { status: string }).status).toBe(
      "OUT_FOR_DELIVERY",
    );
    const deliveredRes = await apiFetch(`/api/orders/${orderId}/advance`, token, {
      method: "POST",
    });
    expect(deliveredRes.status).toBe(200);
    expect(((await deliveredRes.json()) as { status: string }).status).toBe(
      "DELIVERED",
    );
  }, 60_000);

  it("streams NDJSON on /api/chat for plain 'spicy', extracts min_spice=3, and returns only safe spicy results", async () => {
    const token = await issueEvalToken({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget: 600,
    });

    const chatRes = await apiFetch("/api/chat", token, {
      method: "POST",
      body: JSON.stringify({
        messages: [{ role: "user", content: "Find spicy food" }],
      }),
    });
    expect(chatRes.status).toBe(200);
    expect(chatRes.headers.get("content-type")).toContain("application/x-ndjson");

    const raw = await chatRes.text();
    const events = raw
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { type: string; data: unknown });

    expect(events.some((e) => e.type === "done")).toBe(true);

    const metaEv = events.find((e) => e.type === "meta");
    expect(metaEv).toBeDefined();
    const metaData = metaEv!.data as {
      state?: { min_spice?: number };
      error_code?: string;
    };
    expect(metaData.state?.min_spice).toBe(3);

    const errorEv = events.find((e) => e.type === "error");
    if (errorEv) {
      const errData = errorEv.data as { code?: string };
      expect(errData.code).toBe("GROQ_RATE_LIMITED");
      return;
    }

    const textChunks = events
      .filter((e) => e.type === "text")
      .map((e) => String(e.data ?? ""))
      .join("");
    expect(textChunks.trim().length).toBeGreaterThan(0);

    const dishEvents = events.filter((e) => e.type === "dishes");
    for (const ev of dishEvents) {
      const cards = ev.data as Array<{
        veg_type: string;
        allergens: string[];
        spice_level: number;
      }>;
      for (const card of cards) {
        expect(card.veg_type).toBe("veg");
        expect(card.allergens).not.toContain("peanut");
        expect(card.spice_level).toBeGreaterThanOrEqual(3);
      }
      assertNoRestaurantLeak(cards);
    }

    const toolEvents = events.filter((e) => e.type === "tool");
    for (const ev of toolEvents) {
      const td = ev.data as {
        name: string;
        ok: boolean;
        args?: { min_spice?: number };
      };
      if (
        td.ok &&
        (td.name === "search_restaurants" || td.name === "curate_meal_combo") &&
        td.args
      ) {
        expect(td.args.min_spice).toBeGreaterThanOrEqual(3);
      }
    }
  }, 60_000);
});
