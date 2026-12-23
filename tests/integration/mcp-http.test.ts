import { describe, expect, it } from "vitest";

const baseUrl = process.env.TEST_BASE_URL?.replace(/\/$/, "");

describe.skipIf(!baseUrl)("MCP HTTP endpoint integration", () => {
  it("returns 401 when bearer token is missing or invalid", async () => {
    const missing = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(missing.status).toBe(401);

    const invalid = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer twg_invalid_token_1234567890",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(invalid.status).toBe(401);
  });

  it("completes eval token -> search -> cart -> preview -> place -> track -> cancel", async () => {
    const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 500,
      }),
    });
    expect(tokRes.status).toBe(201);
    const { token } = (await tokRes.json()) as { token: string };
    expect(token).toBeTruthy();

    async function rpc(method: string, params: Record<string, unknown>, id: number) {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      expect(res.status).toBe(200);
      const text = await res.text();
      if (text.trim().startsWith("{")) return JSON.parse(text);
      const dataLine = text
        .split("\n")
        .find((l) => l.startsWith("data: "));
      return JSON.parse(dataLine!.slice(6));
    }

    const search = await rpc(
      "tools/call",
      { name: "search_restaurants", arguments: { max_price: 350, limit: 3 } },
      1,
    );
    const searchData = JSON.parse(search.result.content[0].text);
    expect(searchData.restaurants.length).toBeGreaterThan(0);
    expect(JSON.stringify(searchData)).not.toMatch(/every other restaurant is closed/i);

    const dishId = searchData.restaurants[0].dishes[0].id as string;
    const added = await rpc(
      "tools/call",
      { name: "add_to_cart", arguments: { dish_id: dishId, quantity: 1 } },
      2,
    );
    expect(added.result.isError).toBeFalsy();

    const preview = await rpc(
      "tools/call",
      { name: "preview_order", arguments: {} },
      3,
    );
    const previewData = JSON.parse(preview.result.content[0].text);
    expect(previewData.confirmation_id).toBeTruthy();

    // Concurrent double place_order: exactly one succeeds
    const [p1, p2] = await Promise.all([
      rpc(
        "tools/call",
        {
          name: "place_order",
          arguments: { confirmation_id: previewData.confirmation_id },
        },
        4,
      ),
      rpc(
        "tools/call",
        {
          name: "place_order",
          arguments: { confirmation_id: previewData.confirmation_id },
        },
        5,
      ),
    ]);
    const okCount = [p1, p2].filter((r) => !r.result.isError).length;
    expect(okCount).toBe(1);

    const winner = [p1, p2].find((r) => !r.result.isError)!;
    const orderData = JSON.parse(winner.result.content[0].text);
    expect(orderData.status).toBe("PLACED");

    const tracked = await rpc(
      "tools/call",
      { name: "track_order", arguments: { order_id: orderData.order_id } },
      6,
    );
    expect(tracked.result.isError).toBeFalsy();

    const cancelled = await rpc(
      "tools/call",
      { name: "cancel_order", arguments: { order_id: orderData.order_id } },
      7,
    );
    expect(JSON.parse(cancelled.result.content[0].text).status).toBe("CANCELLED");
  }, 60_000);
});
