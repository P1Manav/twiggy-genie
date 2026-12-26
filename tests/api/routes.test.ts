import { beforeEach, describe, expect, it, vi } from "vitest";
import { CoreError } from "@/core/errors";

const mockDb = { __mockDb: true };
const AUTH_USER_ID = "user-auth-123";
const SPOOFED_USER_ID = "user-spoofed-999";

const mocks = vi.hoisted(() => ({
  requireRequestUser: vi.fn(),
  viewCart: vi.fn(),
  addToCart: vi.fn(),
  clearCart: vi.fn(),
  optimizeCartForBudget: vi.fn(),
  curateMealCombo: vi.fn(),
  addComboToCart: vi.fn(),
  findSafeAlternatives: vi.fn(),
  compareOptions: vi.fn(),
  getCityFoodInsights: vi.fn(),
  previewDietaryImpact: vi.fn(),
  getOrderAnalytics: vi.fn(),
  reorderOrder: vi.fn(),
  advanceUserOrderStage: vi.fn(),
  getOrderReceipt: vi.fn(),
  getAgentUsageSummary: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireRequestUser: mocks.requireRequestUser,
}));

vi.mock("@/db", () => ({
  getDb: () => mockDb,
}));

vi.mock("@/core", async () => {
  const actual = await vi.importActual<typeof import("@/core")>("@/core");
  return {
    ...actual,
    viewCart: mocks.viewCart,
    addToCart: mocks.addToCart,
    clearCart: mocks.clearCart,
    optimizeCartForBudget: mocks.optimizeCartForBudget,
    curateMealCombo: mocks.curateMealCombo,
    addComboToCart: mocks.addComboToCart,
    findSafeAlternatives: mocks.findSafeAlternatives,
    compareOptions: mocks.compareOptions,
    getCityFoodInsights: mocks.getCityFoodInsights,
    previewDietaryImpact: mocks.previewDietaryImpact,
    getOrderAnalytics: mocks.getOrderAnalytics,
    reorderOrder: mocks.reorderOrder,
    advanceUserOrderStage: mocks.advanceUserOrderStage,
    getOrderReceipt: mocks.getOrderReceipt,
    getAgentUsageSummary: mocks.getAgentUsageSummary,
  };
});

import {
  DELETE as deleteCart,
  GET as getCart,
  POST as postCart,
} from "@/app/api/cart/route";
import { POST as postCartCombo } from "@/app/api/cart/combo/route";
import { POST as postCartOptimize } from "@/app/api/cart/optimize/route";
import { POST as postDiscoverAlternatives } from "@/app/api/discover/alternatives/route";
import { POST as postDiscoverCombo } from "@/app/api/discover/combo/route";
import { POST as postDiscoverCompare } from "@/app/api/discover/compare/route";
import { GET as getDiscoverInsights } from "@/app/api/discover/insights/route";
import { POST as postDiscoverSafetyPreview } from "@/app/api/discover/safety-preview/route";
import { GET as getMcpManifest } from "@/app/api/mcp/manifest/route";
import { GET as getOrdersAnalytics } from "@/app/api/orders/analytics/route";
import { POST as postOrderAdvance } from "@/app/api/orders/[id]/advance/route";
import { GET as getOrderReceiptRoute } from "@/app/api/orders/[id]/receipt/route";
import { POST as postOrderReorder } from "@/app/api/orders/[id]/reorder/route";
import { GET as getTelemetry } from "@/app/api/telemetry/route";

function makeJsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function makeRawReq(url: string, method: string, rawBody: string): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: rawBody,
  });
}

function rejectUnauthorized() {
  mocks.requireRequestUser.mockRejectedValueOnce(
    new CoreError("UNAUTHORIZED", "Authentication required."),
  );
}

describe("REST API routes parity (M2C)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRequestUser.mockResolvedValue({
      userId: AUTH_USER_ID,
      authType: "cookie",
    });
  });

  describe("/api/cart (GET, POST, DELETE)", () => {
    it("propagates 401 when unauthenticated on GET, POST, and DELETE", async () => {
      rejectUnauthorized();
      const getRes = await getCart(new Request("http://localhost/api/cart"));
      expect(getRes.status).toBe(401);

      rejectUnauthorized();
      const postRes = await postCart(
        makeJsonReq("http://localhost/api/cart", "POST", {
          dish_id: "d1",
          quantity: 1,
        }),
      );
      expect(postRes.status).toBe(401);

      rejectUnauthorized();
      const delRes = await deleteCart(
        new Request("http://localhost/api/cart", { method: "DELETE" }),
      );
      expect(delRes.status).toBe(401);
      expect(mocks.clearCart).not.toHaveBeenCalled();
    });

    it("preserves GET and POST cart behavior", async () => {
      const sampleCart = {
        restaurant: null,
        items: [],
        total: 0,
        eta_minutes: null,
        cart_version: 1,
        warnings: [],
      };
      mocks.viewCart.mockResolvedValueOnce(sampleCart);
      const getRes = await getCart(new Request("http://localhost/api/cart"));
      expect(getRes.status).toBe(200);
      expect(await getRes.json()).toEqual(sampleCart);
      expect(mocks.viewCart).toHaveBeenCalledWith(mockDb, AUTH_USER_ID);

      mocks.addToCart.mockResolvedValueOnce(sampleCart);
      const postRes = await postCart(
        makeJsonReq("http://localhost/api/cart", "POST", {
          dish_id: "d1",
          quantity: 2,
          user_id: SPOOFED_USER_ID,
        }),
      );
      expect(postRes.status).toBe(200);
      expect(mocks.addToCart).toHaveBeenCalledWith(mockDb, AUTH_USER_ID, {
        dish_id: "d1",
        quantity: 2,
      });
    });

    it("DELETE /api/cart delegates to clearCart with authenticated userId and returns { cart }", async () => {
      const emptyCart = {
        restaurant: null,
        items: [],
        total: 0,
        eta_minutes: null,
        cart_version: 2,
        warnings: [],
      };
      mocks.clearCart.mockResolvedValueOnce(emptyCart);

      const res = await deleteCart(
        new Request(`http://localhost/api/cart?user_id=${SPOOFED_USER_ID}`, {
          method: "DELETE",
        }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ cart: emptyCart });
      expect(mocks.clearCart).toHaveBeenCalledWith(mockDb, AUTH_USER_ID);
    });
  });

  describe("POST /api/cart/combo", () => {
    it("returns 401 when unauthenticated", async () => {
      rejectUnauthorized();
      const res = await postCartCombo(
        makeJsonReq("http://localhost/api/cart/combo", "POST", {
          items: [{ dish_id: "d1", quantity: 1 }],
        }),
      );
      expect(res.status).toBe(401);
      expect(mocks.addComboToCart).not.toHaveBeenCalled();
    });

    it("returns 400 on empty, invalid items, or malformed JSON", async () => {
      const emptyRes = await postCartCombo(
        makeJsonReq("http://localhost/api/cart/combo", "POST", {
          items: [],
        }),
      );
      expect(emptyRes.status).toBe(400);

      const zeroQtyRes = await postCartCombo(
        makeJsonReq("http://localhost/api/cart/combo", "POST", {
          items: [{ dish_id: "d1", quantity: 0 }],
        }),
      );
      expect(zeroQtyRes.status).toBe(400);

      const emptyDishRes = await postCartCombo(
        makeJsonReq("http://localhost/api/cart/combo", "POST", {
          items: [{ dish_id: "", quantity: 1 }],
        }),
      );
      expect(emptyDishRes.status).toBe(400);

      const badJsonRes = await postCartCombo(
        makeRawReq("http://localhost/api/cart/combo", "POST", "{bad-json"),
      );
      expect(badJsonRes.status).toBe(400);
      expect(mocks.addComboToCart).not.toHaveBeenCalled();
    });

    it("returns 200 with { cart } using authenticated userId and ignores spoofed user_id", async () => {
      const sampleCart = {
        restaurant: { id: "r1", name: "Green Bowl" },
        items: [
          {
            dish_id: "d1",
            name: "Paneer Bowl",
            price: 200,
            quantity: 2,
            line_total: 400,
            veg_type: "veg",
            spice_level: 2,
            prep_minutes: 15,
            allergens: [],
          },
        ],
        total: 400,
        eta_minutes: 24,
        cart_version: 2,
        warnings: [],
      };
      mocks.addComboToCart.mockResolvedValueOnce(sampleCart);

      const res = await postCartCombo(
        makeJsonReq("http://localhost/api/cart/combo", "POST", {
          items: [{ dish_id: "d1", quantity: 2 }],
          replace_cart: true,
          user_id: SPOOFED_USER_ID,
          userId: SPOOFED_USER_ID,
        }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ cart: sampleCart });
      expect(mocks.addComboToCart).toHaveBeenCalledWith(mockDb, AUTH_USER_ID, {
        items: [{ dish_id: "d1", quantity: 2 }],
        replace_cart: true,
      });
    });

    it("propagates 409 DIFFERENT_RESTAURANT via jsonError", async () => {
      mocks.addComboToCart.mockRejectedValueOnce(
        new CoreError(
          "DIFFERENT_RESTAURANT",
          "Your cart already has items from another restaurant.",
          { hint: "Pass replace_cart: true to clear the current cart and switch restaurants." },
        ),
      );

      const res = await postCartCombo(
        makeJsonReq("http://localhost/api/cart/combo", "POST", {
          items: [{ dish_id: "d2", quantity: 1 }],
        }),
      );
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.error.code).toBe("DIFFERENT_RESTAURANT");
    });
  });

  describe("POST /api/cart/optimize", () => {
    it("returns 401 when unauthenticated", async () => {
      rejectUnauthorized();
      const res = await postCartOptimize(
        makeJsonReq("http://localhost/api/cart/optimize", "POST", {}),
      );
      expect(res.status).toBe(401);
      expect(mocks.optimizeCartForBudget).not.toHaveBeenCalled();
    });

    it("returns 400 on invalid target_budget or malformed JSON", async () => {
      const negRes = await postCartOptimize(
        makeJsonReq("http://localhost/api/cart/optimize", "POST", {
          target_budget: -50,
        }),
      );
      expect(negRes.status).toBe(400);

      const badJsonRes = await postCartOptimize(
        makeRawReq("http://localhost/api/cart/optimize", "POST", "{bad-json"),
      );
      expect(badJsonRes.status).toBe(400);
      expect(mocks.optimizeCartForBudget).not.toHaveBeenCalled();
    });

    it("tolerates empty body and delegates with authenticated userId", async () => {
      const optimization = {
        current_total: 0,
        target_budget: 500,
        within_budget: true,
        same_restaurant_swaps: [],
        cheaper_city_picks: [],
        warnings: ["Your cart is empty."],
      };
      mocks.optimizeCartForBudget.mockResolvedValueOnce(optimization);

      const emptyRes = await postCartOptimize(
        new Request("http://localhost/api/cart/optimize", { method: "POST" }),
      );
      expect(emptyRes.status).toBe(200);
      expect(await emptyRes.json()).toEqual(optimization);
      expect(mocks.optimizeCartForBudget).toHaveBeenCalledWith(
        mockDb,
        AUTH_USER_ID,
        undefined,
      );

      mocks.optimizeCartForBudget.mockResolvedValueOnce({
        ...optimization,
        target_budget: 350,
      });
      const bodyRes = await postCartOptimize(
        makeJsonReq("http://localhost/api/cart/optimize", "POST", {
          target_budget: 350,
          user_id: SPOOFED_USER_ID,
          userId: SPOOFED_USER_ID,
        }),
      );
      expect(bodyRes.status).toBe(200);
      expect(mocks.optimizeCartForBudget).toHaveBeenLastCalledWith(
        mockDb,
        AUTH_USER_ID,
        350,
      );
    });
  });

  describe("POST /api/discover/combo", () => {
    it("returns 401 when unauthenticated", async () => {
      rejectUnauthorized();
      const res = await postDiscoverCombo(
        makeJsonReq("http://localhost/api/discover/combo", "POST", {
          budget: 500,
        }),
      );
      expect(res.status).toBe(401);
      expect(mocks.curateMealCombo).not.toHaveBeenCalled();
    });

    it("returns 400 on invalid combo inputs", async () => {
      const zeroBudget = await postDiscoverCombo(
        makeJsonReq("http://localhost/api/discover/combo", "POST", {
          budget: 0,
        }),
      );
      expect(zeroBudget.status).toBe(400);

      const badServings = await postDiscoverCombo(
        makeJsonReq("http://localhost/api/discover/combo", "POST", {
          budget: 500,
          servings: 9,
        }),
      );
      expect(badServings.status).toBe(400);

      const badSpice = await postDiscoverCombo(
        makeJsonReq("http://localhost/api/discover/combo", "POST", {
          budget: 500,
          min_spice: 4,
          max_spice: 2,
        }),
      );
      expect(badSpice.status).toBe(400);
      expect(mocks.curateMealCombo).not.toHaveBeenCalled();
    });

    it("delegates to curateMealCombo and optionally addComboToCart when add_to_cart=true", async () => {
      const combo = {
        restaurant: { id: "r1", name: "Green Bowl" },
        items: [{ dish: { id: "d1", name: "Paneer Bowl" }, quantity: 2, line_total: 400 }],
        total: 400,
        budget: 500,
        budget_remaining: 100,
        servings: 2,
        eta_minutes: 24,
        warnings: [],
      };
      mocks.curateMealCombo.mockResolvedValueOnce(combo);

      const res = await postDiscoverCombo(
        makeJsonReq("http://localhost/api/discover/combo", "POST", {
          budget: 500,
          servings: 2,
          cuisine: "North Indian",
          max_spice: 3,
          user_id: SPOOFED_USER_ID,
        }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(combo);
      expect(mocks.curateMealCombo).toHaveBeenCalledWith(mockDb, AUTH_USER_ID, {
        budget: 500,
        servings: 2,
        cuisine: "North Indian",
        max_spice: 3,
      });
      expect(mocks.addComboToCart).not.toHaveBeenCalled();

      const cart = { restaurant: combo.restaurant, items: [], total: 400, eta_minutes: 24, cart_version: 3, warnings: [] };
      mocks.curateMealCombo.mockResolvedValueOnce(combo);
      mocks.addComboToCart.mockResolvedValueOnce(cart);

      const applyRes = await postDiscoverCombo(
        makeJsonReq("http://localhost/api/discover/combo", "POST", {
          budget: 500,
          servings: 2,
          add_to_cart: true,
          replace_cart: true,
        }),
      );
      expect(applyRes.status).toBe(200);
      expect(await applyRes.json()).toEqual({ ...combo, cart });
      expect(mocks.addComboToCart).toHaveBeenCalledWith(mockDb, AUTH_USER_ID, {
        items: [{ dish_id: "d1", quantity: 2 }],
        replace_cart: true,
      });
    });
  });

  describe("POST /api/discover/alternatives", () => {
    it("returns 401 when unauthenticated", async () => {
      rejectUnauthorized();
      const res = await postDiscoverAlternatives(
        makeJsonReq("http://localhost/api/discover/alternatives", "POST", {
          query: "biryani",
        }),
      );
      expect(res.status).toBe(401);
    });

    it("returns 400 on invalid payload", async () => {
      const res = await postDiscoverAlternatives(
        makeJsonReq("http://localhost/api/discover/alternatives", "POST", {
          max_price: -10,
          limit: 100,
        }),
      );
      expect(res.status).toBe(400);
      expect(mocks.findSafeAlternatives).not.toHaveBeenCalled();
    });

    it("delegates with authenticated userId ignoring spoofed user_id", async () => {
      const result = {
        source_dish: null,
        same_restaurant: [],
        city_wide: [],
        warnings: [],
      };
      mocks.findSafeAlternatives.mockResolvedValueOnce(result);

      const res = await postDiscoverAlternatives(
        makeJsonReq("http://localhost/api/discover/alternatives", "POST", {
          dish_id: "d9",
          max_price: 300,
          max_spice: 2,
          user_id: SPOOFED_USER_ID,
        }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(result);
      expect(mocks.findSafeAlternatives).toHaveBeenCalledWith(
        mockDb,
        AUTH_USER_ID,
        {
          dish_id: "d9",
          max_price: 300,
          max_spice: 2,
        },
      );
    });
  });

  describe("POST /api/discover/compare", () => {
    it("returns 401 when unauthenticated", async () => {
      rejectUnauthorized();
      const res = await postDiscoverCompare(
        makeJsonReq("http://localhost/api/discover/compare", "POST", {
          restaurant_ids: ["r1", "r2"],
        }),
      );
      expect(res.status).toBe(401);
    });

    it("returns 400 when fewer than 2 unique IDs or > 4 IDs", async () => {
      const tooFew = await postDiscoverCompare(
        makeJsonReq("http://localhost/api/discover/compare", "POST", {
          restaurant_ids: ["r1"],
        }),
      );
      expect(tooFew.status).toBe(400);

      const dupTooFew = await postDiscoverCompare(
        makeJsonReq("http://localhost/api/discover/compare", "POST", {
          restaurant_ids: ["r1", "r1"],
        }),
      );
      expect(dupTooFew.status).toBe(400);

      const tooMany = await postDiscoverCompare(
        makeJsonReq("http://localhost/api/discover/compare", "POST", {
          dish_ids: ["d1", "d2", "d3", "d4", "d5"],
        }),
      );
      expect(tooMany.status).toBe(400);
      expect(mocks.compareOptions).not.toHaveBeenCalled();
    });

    it("delegates with authenticated userId", async () => {
      const compared = {
        mode: "restaurants",
        restaurants: [],
        dishes: [],
        warnings: [],
      };
      mocks.compareOptions.mockResolvedValueOnce(compared);

      const res = await postDiscoverCompare(
        makeJsonReq("http://localhost/api/discover/compare", "POST", {
          restaurant_ids: ["r1", "r2"],
          user_id: SPOOFED_USER_ID,
        }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(compared);
      expect(mocks.compareOptions).toHaveBeenCalledWith(mockDb, AUTH_USER_ID, {
        restaurant_ids: ["r1", "r2"],
      });
    });
  });

  describe("GET /api/discover/insights", () => {
    it("returns 401 when unauthenticated", async () => {
      rejectUnauthorized();
      const res = await getDiscoverInsights(
        new Request("http://localhost/api/discover/insights"),
      );
      expect(res.status).toBe(401);
    });

    it("delegates with authenticated userId ignoring query user_id", async () => {
      const insights = {
        city: "Bengaluru",
        open_restaurants: 12,
        closed_restaurants: 2,
        total_dishes: 120,
        safe_dishes: 80,
        cuisines: [],
        price_stats: { min: 90, avg: 240, max: 520 },
        fastest_eta_minutes: 18,
        top_restaurants: [],
        warnings: [],
      };
      mocks.getCityFoodInsights.mockResolvedValueOnce(insights);

      const res = await getDiscoverInsights(
        new Request(
          `http://localhost/api/discover/insights?user_id=${SPOOFED_USER_ID}`,
        ),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(insights);
      expect(mocks.getCityFoodInsights).toHaveBeenCalledWith(
        mockDb,
        AUTH_USER_ID,
      );
    });
  });

  describe("GET /api/orders/analytics", () => {
    it("returns 401 when unauthenticated", async () => {
      rejectUnauthorized();
      const res = await getOrdersAnalytics(
        new Request("http://localhost/api/orders/analytics"),
      );
      expect(res.status).toBe(401);
    });

    it("delegates with authenticated userId", async () => {
      const analytics = {
        total_orders: 3,
        active_orders: 1,
        delivered_orders: 2,
        cancelled_orders: 0,
        total_spend: 1200,
        avg_order_value: 400,
        avg_eta_minutes: 25,
        within_budget_count: 3,
        default_budget: 500,
        top_restaurants: [],
        top_dishes: [],
      };
      mocks.getOrderAnalytics.mockResolvedValueOnce(analytics);

      const res = await getOrdersAnalytics(
        new Request(
          `http://localhost/api/orders/analytics?userId=${SPOOFED_USER_ID}`,
        ),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(analytics);
      expect(mocks.getOrderAnalytics).toHaveBeenCalledWith(
        mockDb,
        AUTH_USER_ID,
      );
    });
  });

  describe("POST /api/orders/[id]/reorder", () => {
    it("returns 401 when unauthenticated", async () => {
      rejectUnauthorized();
      const res = await postOrderReorder(
        makeJsonReq("http://localhost/api/orders/ord_1/reorder", "POST", {}),
        { params: Promise.resolve({ id: "ord_1" }) },
      );
      expect(res.status).toBe(401);
    });

    it("returns 400 on invalid replace_cart type or malformed JSON", async () => {
      const badType = await postOrderReorder(
        makeJsonReq("http://localhost/api/orders/ord_1/reorder", "POST", {
          replace_cart: "yes",
        }),
        { params: Promise.resolve({ id: "ord_1" }) },
      );
      expect(badType.status).toBe(400);

      const badJson = await postOrderReorder(
        makeRawReq("http://localhost/api/orders/ord_1/reorder", "POST", "{oops"),
        { params: Promise.resolve({ id: "ord_1" }) },
      );
      expect(badJson.status).toBe(400);
      expect(mocks.reorderOrder).not.toHaveBeenCalled();
    });

    it("tolerates empty body and delegates reorderOrder with authenticated userId", async () => {
      const reordered = {
        order_id: "ord_1",
        restaurant_name: "Spice Hub",
        added: [{ dish_id: "d1", name: "Dal", quantity: 1, price: 180 }],
        skipped: [],
        cart: {
          restaurant: null,
          items: [],
          total: 180,
          eta_minutes: 25,
          cart_version: 2,
          warnings: [],
        },
      };
      mocks.reorderOrder.mockResolvedValueOnce(reordered);

      const emptyRes = await postOrderReorder(
        new Request("http://localhost/api/orders/ord_1/reorder", {
          method: "POST",
        }),
        { params: Promise.resolve({ id: "ord_1" }) },
      );
      expect(emptyRes.status).toBe(200);
      expect(await emptyRes.json()).toEqual(reordered);
      expect(mocks.reorderOrder).toHaveBeenCalledWith(
        mockDb,
        AUTH_USER_ID,
        "ord_1",
        undefined,
      );

      mocks.reorderOrder.mockResolvedValueOnce(reordered);
      const replaceRes = await postOrderReorder(
        makeJsonReq("http://localhost/api/orders/ord_1/reorder", "POST", {
          replace_cart: true,
          user_id: SPOOFED_USER_ID,
        }),
        { params: Promise.resolve({ id: "ord_1" }) },
      );
      expect(replaceRes.status).toBe(200);
      expect(mocks.reorderOrder).toHaveBeenLastCalledWith(
        mockDb,
        AUTH_USER_ID,
        "ord_1",
        true,
      );
    });
  });

  describe("GET /api/orders/[id]/receipt", () => {
    it("returns 401 when unauthenticated", async () => {
      rejectUnauthorized();
      const res = await getOrderReceiptRoute(
        new Request("http://localhost/api/orders/ord_1/receipt"),
        { params: Promise.resolve({ id: "ord_1" }) },
      );
      expect(res.status).toBe(401);
    });

    it("returns 400 on invalid ?format parameter", async () => {
      const res = await getOrderReceiptRoute(
        new Request("http://localhost/api/orders/ord_1/receipt?format=pdf"),
        { params: Promise.resolve({ id: "ord_1" }) },
      );
      expect(res.status).toBe(400);
      expect(mocks.getOrderReceipt).not.toHaveBeenCalled();
    });

    it("returns JSON by default and Markdown with sanitized filename when ?format=markdown", async () => {
      const receipt = {
        order: {
          order_id: "ord_1",
          restaurant_id: "r1",
          restaurant_name: "Green Bowl",
          status: "DELIVERED",
          total: 250,
          address: "Bengaluru Central",
          eta_minutes: 22,
          items: [{ dish_id: "d1", name: "Bowl", price: 250, quantity: 1 }],
          timeline: [],
          created_at: "2026-12-26T00:00:00.000Z",
          status_updated_at: "2026-12-26T00:25:00.000Z",
        },
        receipt_markdown: "# Twiggy Genie Receipt — ord_1\n",
      };

      mocks.getOrderReceipt.mockResolvedValueOnce(receipt);
      const jsonRes = await getOrderReceiptRoute(
        new Request("http://localhost/api/orders/ord_1/receipt"),
        { params: Promise.resolve({ id: "ord_1" }) },
      );
      expect(jsonRes.status).toBe(200);
      expect(await jsonRes.json()).toEqual(receipt);
      expect(mocks.getOrderReceipt).toHaveBeenCalledWith(
        mockDb,
        AUTH_USER_ID,
        "ord_1",
      );

      mocks.getOrderReceipt.mockResolvedValueOnce(receipt);
      const dirtyId = 'ord_1"; evil\r\n/../name';
      const mdRes = await getOrderReceiptRoute(
        new Request(
          `http://localhost/api/orders/${encodeURIComponent(dirtyId)}/receipt?format=markdown`,
        ),
        { params: Promise.resolve({ id: dirtyId }) },
      );
      expect(mdRes.status).toBe(200);
      expect(mdRes.headers.get("Content-Type")).toBe(
        "text/markdown; charset=utf-8",
      );
      expect(mdRes.headers.get("Content-Disposition")).toBe(
        'attachment; filename="twiggy-receipt-ord_1evilname.md"',
      );
      expect(await mdRes.text()).toBe(receipt.receipt_markdown);
      expect(mocks.getOrderReceipt).toHaveBeenLastCalledWith(
        mockDb,
        AUTH_USER_ID,
        dirtyId,
      );
    });
  });

  describe("GET /api/telemetry", () => {
    it("returns 401 when unauthenticated", async () => {
      rejectUnauthorized();
      const res = await getTelemetry(
        new Request("http://localhost/api/telemetry"),
      );
      expect(res.status).toBe(401);
    });

    it("delegates to getAgentUsageSummary with authenticated userId", async () => {
      const summary = {
        total_turns: 4,
        fallback_turns: 1,
        error_turns: 0,
        avg_latency_ms: 420,
        total_prompt_tokens: 1200,
        total_completion_tokens: 300,
        models: [{ model: "llama-3.3-70b-versatile", count: 4 }],
        tools: [{ name: "search_restaurants", calls: 3, ok_count: 3, err_count: 0 }],
      };
      mocks.getAgentUsageSummary.mockResolvedValueOnce(summary);

      const res = await getTelemetry(
        new Request(
          `http://localhost/api/telemetry?user_id=${SPOOFED_USER_ID}`,
        ),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(summary);
      expect(mocks.getAgentUsageSummary).toHaveBeenCalledWith(
        mockDb,
        AUTH_USER_ID,
      );
    });
  });

  describe("GET /api/mcp/manifest", () => {
    it("returns public read-only MCP discovery manifest and 15-tool / 6-resource / 4-prompt catalog", async () => {
      const res = await getMcpManifest();
      expect(res.status).toBe(200);
      expect(mocks.requireRequestUser).not.toHaveBeenCalled();

      const body = (await res.json()) as {
        endpoint: string;
        auth: { scheme: string; type: string };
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
          tools: Array<{ name: string }>;
          resources: Array<{ uri: string; kind: string }>;
          prompts: Array<{ name: string }>;
        };
      };

      expect(body.endpoint).toBe("/mcp");
      expect(body.auth.type).toBe("bearer");
      expect(body.auth.scheme).toBe("Authorization: Bearer <token>");
      expect(body.capabilities).toMatchObject({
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
      expect(body.catalog.tools).toHaveLength(15);
      expect(body.catalog.resources).toHaveLength(6);
      expect(body.catalog.prompts).toHaveLength(4);
    });
  });

  describe("POST /api/discover/safety-preview", () => {
    it("returns 401 when unauthenticated", async () => {
      rejectUnauthorized();
      const res = await postDiscoverSafetyPreview(
        makeJsonReq("http://localhost/api/discover/safety-preview", "POST", {
          city: "Bengaluru",
        }),
      );
      expect(res.status).toBe(401);
      expect(mocks.previewDietaryImpact).not.toHaveBeenCalled();
    });

    it("returns 400 on invalid JSON, unsupported city, or unsupported diet", async () => {
      const badJson = await postDiscoverSafetyPreview(
        makeRawReq(
          "http://localhost/api/discover/safety-preview",
          "POST",
          "{bad-json",
        ),
      );
      expect(badJson.status).toBe(400);

      const badCity = await postDiscoverSafetyPreview(
        makeJsonReq("http://localhost/api/discover/safety-preview", "POST", {
          city: "Atlantis",
        }),
      );
      expect(badCity.status).toBe(400);

      const badDiet = await postDiscoverSafetyPreview(
        makeJsonReq("http://localhost/api/discover/safety-preview", "POST", {
          diet: "keto",
        }),
      );
      expect(badDiet.status).toBe(400);
      expect(mocks.previewDietaryImpact).not.toHaveBeenCalled();
    });

    it("normalizes case-insensitive city/diet, ignores spoofed user_id, and delegates to previewDietaryImpact", async () => {
      const impact = {
        current: {
          city: "Bengaluru",
          diet: "nonveg",
          allergens: [],
          open_restaurants: 12,
          closed_restaurants: 2,
          total_dishes: 120,
          safe_dishes: 100,
          blocked_by_diet: 0,
          blocked_by_allergen: 0,
          cuisines: 6,
        },
        projected: {
          city: "Bengaluru",
          diet: "veg",
          allergens: ["peanut"],
          open_restaurants: 12,
          closed_restaurants: 2,
          total_dishes: 120,
          safe_dishes: 64,
          blocked_by_diet: 30,
          blocked_by_allergen: 6,
          cuisines: 5,
        },
        delta: {
          open_restaurants: 0,
          safe_dishes: -36,
          blocked_by_diet: 30,
          blocked_by_allergen: 6,
          cuisines: -1,
        },
        cart_conflicts: [],
        warnings: [],
      };
      mocks.previewDietaryImpact.mockResolvedValueOnce(impact);

      const res = await postDiscoverSafetyPreview(
        makeJsonReq("http://localhost/api/discover/safety-preview", "POST", {
          city: " bengaluru ",
          diet: " Veg ",
          allergens: ["peanut"],
          user_id: SPOOFED_USER_ID,
          userId: SPOOFED_USER_ID,
        }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(impact);
      expect(mocks.previewDietaryImpact).toHaveBeenCalledWith(
        mockDb,
        AUTH_USER_ID,
        {
          city: "Bengaluru",
          diet: "veg",
          allergens: ["peanut"],
        },
      );
    });
  });

  describe("POST /api/orders/[id]/advance", () => {
    it("returns 401 when unauthenticated", async () => {
      rejectUnauthorized();
      const res = await postOrderAdvance(
        new Request("http://localhost/api/orders/ord_1/advance", {
          method: "POST",
        }),
        { params: Promise.resolve({ id: "ord_1" }) },
      );
      expect(res.status).toBe(401);
      expect(mocks.advanceUserOrderStage).not.toHaveBeenCalled();
    });

    it("delegates with authenticated userId and returns advanced order", async () => {
      const advanced = {
        order_id: "ord_1",
        restaurant_id: "R001",
        restaurant_name: "Spice Hub",
        status: "ACCEPTED",
        total: 320,
        address: "Bengaluru Central",
        eta_minutes: 25,
        items: [{ dish_id: "D001", name: "Dosa", price: 160, quantity: 2 }],
        timeline: [
          {
            from: null,
            to: "PLACED",
            actor: "user",
            at: "2026-12-26T00:00:00.000Z",
          },
          {
            from: "PLACED",
            to: "ACCEPTED",
            actor: "user",
            at: "2026-12-26T00:01:00.000Z",
          },
        ],
        created_at: "2026-12-26T00:00:00.000Z",
        status_updated_at: "2026-12-26T00:01:00.000Z",
      };
      mocks.advanceUserOrderStage.mockResolvedValueOnce(advanced);

      const res = await postOrderAdvance(
        new Request(
          `http://localhost/api/orders/ord_1/advance?user_id=${SPOOFED_USER_ID}`,
          { method: "POST" },
        ),
        { params: Promise.resolve({ id: "ord_1" }) },
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(advanced);
      expect(mocks.advanceUserOrderStage).toHaveBeenCalledWith(
        mockDb,
        AUTH_USER_ID,
        "ord_1",
      );
    });

    it("maps NOT_FOUND (404) and INVALID_ORDER_STATE (409) via jsonError", async () => {
      mocks.advanceUserOrderStage.mockRejectedValueOnce(
        new CoreError("NOT_FOUND", "Order not found."),
      );
      const notFoundRes = await postOrderAdvance(
        new Request("http://localhost/api/orders/ord_missing/advance", {
          method: "POST",
        }),
        { params: Promise.resolve({ id: "ord_missing" }) },
      );
      expect(notFoundRes.status).toBe(404);

      mocks.advanceUserOrderStage.mockRejectedValueOnce(
        new CoreError(
          "INVALID_ORDER_STATE",
          "Order cannot advance from terminal status DELIVERED.",
        ),
      );
      const conflictRes = await postOrderAdvance(
        new Request("http://localhost/api/orders/ord_done/advance", {
          method: "POST",
        }),
        { params: Promise.resolve({ id: "ord_done" }) },
      );
      expect(conflictRes.status).toBe(409);
      const body = await conflictRes.json();
      expect(body.error.code).toBe("INVALID_ORDER_STATE");
    });
  });
});
