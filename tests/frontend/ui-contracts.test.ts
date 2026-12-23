import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockState } = vi.hoisted(() => ({
  mockState: {
    pathname: "/",
  },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mockState.pathname,
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

vi.mock("next/link", () => ({
  default: (props: Record<string, unknown>) => {
    const { href, children, className, title, id, style } = props;
    return React.createElement(
      "a",
      {
        href: typeof href === "string" ? href : String(href ?? "#"),
        className: typeof className === "string" ? className : undefined,
        title: typeof title === "string" ? title : undefined,
        id: typeof id === "string" ? id : undefined,
        style: style as React.CSSProperties | undefined,
        "aria-current": props["aria-current"] as
          | "page"
          | "step"
          | "location"
          | "date"
          | "time"
          | "true"
          | "false"
          | undefined,
        "aria-label":
          typeof props["aria-label"] === "string" ? props["aria-label"] : undefined,
      },
      children as React.ReactNode,
    );
  },
}));

vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) =>
    React.createElement("img", {
      src: typeof props.src === "string" ? props.src : "",
      alt: typeof props.alt === "string" ? props.alt : "",
      className: typeof props.className === "string" ? props.className : undefined,
      width: typeof props.width === "number" ? props.width : undefined,
      height: typeof props.height === "number" ? props.height : undefined,
    }),
}));

import { AppHeader } from "@/components/AppHeader";
import { GenieApp } from "@/components/GenieApp";
import {
  LandingShowcase,
  SANDBOX_DISHES,
  evaluateSandboxDish,
  type DemoAllergen,
  type DemoDiet,
} from "@/components/LandingShowcase";
import {
  DishCard,
  ROUTE_STAGES,
  RouteTracker,
  SpiceMeter,
  StatusPill,
  VegMark,
  type DishCardData,
} from "@/components/MenuPrimitives";
import { CartBillPanel } from "@/components/concierge/CartBillPanel";
import { ChatMessageBubble } from "@/components/concierge/ChatMessageBubble";
import { CockpitSidebar } from "@/components/concierge/CockpitSidebar";
import { ComposerBar } from "@/components/concierge/ComposerBar";
import { ConfirmationTicket } from "@/components/concierge/ConfirmationTicket";
import {
  SAFETY_TRAP_DEMOS,
  type ActiveOrder,
  type CartData,
  type ChatMessage,
  type PreviewData,
  type SessionState,
} from "@/components/concierge/types";
import LoginPage from "@/app/login/page";
import OrdersPage from "@/app/orders/page";
import SettingsPage from "@/app/settings/page";

function renderHtml(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

function assertCleanMarkup(html: string): void {
  expect(html.length).toBeGreaterThan(0);
  expect(html).not.toContain("NaN");
  expect(/\bundefined\b/.test(html)).toBe(false);
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

const SAMPLE_DISH: DishCardData = {
  id: "D0051",
  restaurant_id: "R002",
  restaurant_name: "Wok Express",
  cuisine: "Chinese",
  rating: 4.4,
  eta_minutes: 26,
  name: "Veg Manchurian",
  veg_type: "veg",
  jain_friendly: false,
  spice_level: 2,
  allergens: ["gluten", "soy"],
  price: 231,
  prep_minutes: 15,
};

const SAMPLE_CART: CartData = {
  restaurant: { id: "R002", name: "Wok Express", cuisine: "Chinese", eta_minutes: 26 },
  items: [
    {
      dish_id: "D0051",
      name: "Veg Manchurian",
      price: 231,
      quantity: 2,
      line_total: 462,
      spice_level: 2,
      allergens: ["gluten", "soy"],
    },
  ],
  total: 462,
  eta_minutes: 26,
  warnings: ["Soft budget check: within ₹500"],
};

const SAMPLE_PREVIEW_READY: PreviewData = {
  status: "ready",
  confirmation_id: "conf-123",
  expires_at: "2026-12-23T11:30:00.000Z",
  restaurant_name: "Wok Express",
  items: [
    {
      dish_id: "D0051",
      name: "Veg Manchurian",
      price: 231,
      quantity: 2,
      line_total: 462,
    },
  ],
  total: 462,
  address: "Bengaluru Central (default)",
  eta_minutes: 26,
  warnings: [],
};

const SAMPLE_ACTIVE_ORDER: ActiveOrder = {
  order_id: "ORD-9001",
  restaurant_name: "Wok Express",
  status: "ACCEPTED",
  total: 462,
  eta_minutes: 24,
  timeline: [{ to: "ACCEPTED", at: "2026-12-23T11:00:00.000Z" }],
};

describe("LandingShowcase sandbox evaluation logic", () => {
  it("evaluates all 6 SANDBOX_DISHES across nonveg, eggetarian, veg, and jain diets", () => {
    const allowedByDiet: Record<DemoDiet, string[]> = {
      nonveg: ["D0001", "D0005", "D0051", "D0357", "D0352", "D0478"],
      eggetarian: ["D0001", "D0005", "D0051"],
      veg: ["D0001", "D0005", "D0051"],
      jain: ["D0005"],
    };

    for (const [diet, expectedAllowed] of Object.entries(allowedByDiet) as Array<
      [DemoDiet, string[]]
    >) {
      const actualAllowed = SANDBOX_DISHES.filter(
        (d) => evaluateSandboxDish(d, diet, []).ok,
      ).map((d) => d.id);
      expect(actualAllowed).toEqual(expectedAllowed);
    }

    const dosa = SANDBOX_DISHES.find((d) => d.id === "D0001")!;
    expect(evaluateSandboxDish(dosa, "jain", [])).toEqual({
      ok: false,
      reason: "DIET_BLOCKED (not Jain)",
    });
  });

  it("blocks tagged allergens and enforces fail-closed fish rule on Fish Fry (D0352)", () => {
    const fishFry = SANDBOX_DISHES.find((d) => d.id === "D0352")!;
    expect(fishFry.name).toBe("Fish Fry");
    expect(fishFry.allergens).toEqual([]);

    // Fail-closed: D0352 has empty allergens[] in dataset yet must block when fish is blocked
    expect(evaluateSandboxDish(fishFry, "nonveg", ["fish"])).toEqual({
      ok: false,
      reason: "FAIL CLOSED (untagged fish)",
    });

    const cases: Array<{
      allergens: DemoAllergen[];
      dishId: string;
      ok: boolean;
      reason?: string;
    }> = [
      {
        allergens: ["soy"],
        dishId: "D0051",
        ok: false,
        reason: "ALLERGEN_BLOCKED (soy)",
      },
      {
        allergens: ["shellfish"],
        dishId: "D0357",
        ok: false,
        reason: "ALLERGEN_BLOCKED (shellfish)",
      },
      {
        allergens: ["peanut"],
        dishId: "D0001",
        ok: true,
      },
    ];

    for (const c of cases) {
      const dish = SANDBOX_DISHES.find((d) => d.id === c.dishId)!;
      const result = evaluateSandboxDish(dish, "nonveg", c.allergens);
      expect(result.ok).toBe(c.ok);
      if (c.reason) {
        expect(result.reason).toBe(c.reason);
      }
    }
  });
});

describe("MenuPrimitives & RouteTracker SSR contracts", () => {
  it("exposes the 5 ordered ROUTE_STAGES and computes progressbar aria-valuenow accurately", () => {
    expect(ROUTE_STAGES.map((s) => s.key)).toEqual([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
    ]);

    const expectedPct: Record<string, number> = {
      PLACED: 0,
      ACCEPTED: 25,
      PREPARING: 50,
      OUT_FOR_DELIVERY: 75,
      DELIVERED: 100,
    };

    for (const [status, pct] of Object.entries(expectedPct)) {
      const html = renderHtml(
        React.createElement(RouteTracker, {
          status,
          etaMinutes: 18,
          restaurantName: "CTR Shri Sagar",
          orderId: "ORD-1",
          total: 286,
          onCancel: vi.fn(),
        }),
      );
      assertCleanMarkup(html);
      expect(html).toContain('role="progressbar"');
      expect(html).toContain(`aria-valuenow="${pct}"`);
      expect(html).toContain("₹286");
      expect(html).toContain("18 min ETA");
    }
  });

  it("only renders the Cancel order control for PLACED and ACCEPTED statuses", () => {
    const cancellable = ["PLACED", "ACCEPTED"];
    const nonCancellable = ["PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"];

    for (const status of cancellable) {
      const html = renderHtml(
        React.createElement(RouteTracker, {
          status,
          etaMinutes: 20,
          restaurantName: "Nagarjuna",
          orderId: "ORD-2",
          total: 400,
          onCancel: vi.fn(),
        }),
      );
      expect(html).toContain("Cancel order");
    }

    for (const status of nonCancellable) {
      const html = renderHtml(
        React.createElement(RouteTracker, {
          status,
          etaMinutes: 20,
          restaurantName: "Nagarjuna",
          orderId: "ORD-2",
          total: 400,
          onCancel: vi.fn(),
        }),
      );
      expect(html).not.toContain("Cancel order");
    }

    const cancelledHtml = renderHtml(
      React.createElement(RouteTracker, {
        status: "CANCELLED",
        etaMinutes: 0,
        restaurantName: "Nagarjuna",
        orderId: "ORD-2",
        total: 400,
        onCancel: vi.fn(),
      }),
    );
    expect(cancelledHtml).toContain("Order cancelled.");
    expect(cancelledHtml).not.toContain('role="progressbar"');
  });

  it("disables Cancel order button when cancelling=true and enforces RouteTracker cancel-promise & order-switch contracts", () => {
    const cancellingHtml = renderHtml(
      React.createElement(RouteTracker, {
        status: "PLACED",
        etaMinutes: 20,
        restaurantName: "Nagarjuna",
        orderId: "ORD-3",
        total: 400,
        cancelling: true,
        onCancel: vi.fn(),
      }),
    );
    assertCleanMarkup(cancellingHtml);
    expect(cancellingHtml).toMatch(/<button[^>]*\bdisabled(?:="")?[^>]*>Cancel order<\/button>/);

    const idleHtml = renderHtml(
      React.createElement(RouteTracker, {
        status: "PLACED",
        etaMinutes: 20,
        restaurantName: "Nagarjuna",
        orderId: "ORD-3",
        total: 400,
        cancelling: false,
        onCancel: vi.fn(),
      }),
    );
    const idleMatch = /<button[^>]*>Cancel order<\/button>/.exec(idleHtml);
    expect(idleMatch).not.toBeNull();
    expect(idleMatch![0]).not.toMatch(/\sdisabled(?:="")?(?=[\s>])/);

    const root = process.cwd();
    const menuPrimitivesSrc = fs.readFileSync(
      path.join(root, "src/components/MenuPrimitives.tsx"),
      "utf8",
    );
    expect(menuPrimitivesSrc).toContain("orderId !== prevOrderId");
    expect(menuPrimitivesSrc).toContain("setConfirmingCancel(false)");
    expect(menuPrimitivesSrc).toMatch(/!canCancel[\s\S]*?setConfirmingCancel\(false\)/);
    expect(menuPrimitivesSrc).toMatch(/try\s*\{[\s\S]*?await onCancel\(\);[\s\S]*?\}\s*finally\s*\{[\s\S]*?setConfirmingCancel\(false\)/);
    expect(menuPrimitivesSrc).toMatch(/disabled=\{cancelling\}[\s\S]{0,300}Cancel order/);

    const callers = [
      "src/app/orders/page.tsx",
      "src/components/GenieApp.tsx",
      "src/components/concierge/CartBillPanel.tsx",
    ];
    for (const rel of callers) {
      const src = fs.readFileSync(path.join(root, rel), "utf8");
      const trackerMatch = /<RouteTracker[\s\S]*?\/>/.exec(src);
      expect(trackerMatch, `Expected <RouteTracker /> in ${rel}`).not.toBeNull();
      const trackerJsx = trackerMatch![0];
      expect(trackerJsx, `${rel} must pass key={...} to RouteTracker`).toMatch(/\bkey=\{[^}]+\}/);
      expect(
        trackerJsx,
        `${rel} must not discard cancel Promise with void in RouteTracker onCancel`,
      ).not.toMatch(/onCancel=\{[^}]*\bvoid\b/);
    }

    const genieSrc = fs.readFileSync(
      path.join(root, "src/components/GenieApp.tsx"),
      "utf8",
    );
    expect(genieSrc).toMatch(/handleCancelOrder[\s\S]{0,140}return streamChat\(/);
  });

  it("renders DishCard badges, allergen warning, veg/jain mark, and spice meter", () => {
    const html = renderHtml(
      React.createElement(DishCard, {
        dish: { ...SAMPLE_DISH, jain_friendly: true },
        inCartQty: 3,
        busy: false,
        onAdd: vi.fn(),
      }),
    );
    assertCleanMarkup(html);
    expect(html).toContain("Veg Manchurian");
    expect(html).toContain("3 in cart");
    expect(html).toContain("Contains gluten, soy");
    expect(html).toContain("Jain");
    expect(html).toContain('aria-label="Spice level 2 of 5"');
    expect(html).toContain("₹231");
    expect(html).toContain("26m");
    expect(html).toContain("Add");

    const cleanDishHtml = renderHtml(
      React.createElement(DishCard, {
        dish: {
          ...SAMPLE_DISH,
          veg_type: "nonveg",
          jain_friendly: false,
          allergens: [],
          spice_level: 5,
        },
        inCartQty: 0,
        busy: true,
        onAdd: vi.fn(),
      }),
    );
    assertCleanMarkup(cleanDishHtml);
    expect(cleanDishHtml).not.toContain("in cart");
    expect(cleanDishHtml).not.toContain("Contains");
    expect(cleanDishHtml).toContain('title="nonveg"');
    expect(cleanDishHtml).toContain('aria-label="Spice level 5 of 5"');
    expect(cleanDishHtml).toContain("disabled");

    // Direct primitive checks
    expect(
      renderHtml(React.createElement(StatusPill, { label: "Safe", tone: "ok" })),
    ).toContain("Safe");
    expect(
      renderHtml(React.createElement(VegMark, { type: "egg" })),
    ).toContain('title="egg"');
    expect(
      renderHtml(React.createElement(SpiceMeter, { level: 9 })),
    ).toContain('aria-label="Spice level 5 of 5"');
  });
});

describe("AppHeader, page shells, and concierge subcomponents SSR contracts", () => {
  beforeEach(() => {
    mockState.pathname = "/";
  });

  it("renders AppHeader nav links, active aria-current='page', and auth CTA cleanly", () => {
    for (const path of ["/", "/orders", "/settings"]) {
      mockState.pathname = path;
      const html = renderHtml(
        React.createElement(AppHeader, {
          authed: true,
          profileSummary: "Bengaluru, veg, no peanut, ₹500",
        }),
      );
      assertCleanMarkup(html);
      expect(html).toContain('href="/"');
      expect(html).toContain('href="/orders"');
      expect(html).toContain('href="/settings"');
      expect(html).toContain('aria-current="page"');
      expect(html).toContain("Bengaluru, veg, no peanut, ₹500");
    }

    const anonHtml = renderHtml(React.createElement(AppHeader, { authed: false }));
    assertCleanMarkup(anonHtml);
    expect(anonHtml).toContain('href="/login"');
    expect(anonHtml).toContain("Sign in");
  });

  it("renders LandingShowcase with <main id='main-content'>, single <h1>, and aria-pressed sandbox controls", () => {
    const html = renderHtml(React.createElement(LandingShowcase));
    assertCleanMarkup(html);
    expect(html).toContain('<main id="main-content"');
    expect(countOccurrences(html, "<h1")).toBe(1);
    expect(html).toContain("Order food your AI cannot mess up.");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("Fish Fry");
  });

  it("renders GenieApp initial auth skeleton with <main id='main-content'> and single <h1>", () => {
    const html = renderHtml(React.createElement(GenieApp));
    assertCleanMarkup(html);
    expect(html).toContain('<main id="main-content"');
    expect(countOccurrences(html, "<h1")).toBe(1);
    expect(html).toContain('aria-busy="true"');
  });

  it("renders LoginPage, OrdersPage, and SettingsPage SSR shells without errors or leaks", () => {
    const pages = [
      { name: "LoginPage", el: React.createElement(LoginPage), h1: "Sign in" },
      { name: "OrdersPage", el: React.createElement(OrdersPage), h1: "Orders" },
      { name: "SettingsPage", el: React.createElement(SettingsPage), h1: "Settings" },
    ];

    for (const p of pages) {
      const html = renderHtml(p.el);
      assertCleanMarkup(html);
      expect(html, p.name).toContain('<main id="main-content"');
      expect(countOccurrences(html, "<h1"), p.name).toBe(1);
      expect(html, p.name).toContain(p.h1);
    }

    const loginHtml = renderHtml(React.createElement(LoginPage));
    expect(loginHtml).toContain('aria-pressed="true"');
    expect(loginHtml).toContain('autoComplete="email"');
    expect(loginHtml).toContain('autoComplete="current-password"');
  });

  it("renders all extracted src/components/concierge/* subcomponents across key states", () => {
    const assistantMsg: ChatMessage = {
      id: "m-2",
      role: "assistant",
      content: "Found **Veg Manchurian** (`D0051`) safely within budget.\n- No peanuts",
      dishes: [SAMPLE_DISH],
      tools: [
        {
          name: "search_restaurants",
          ok: true,
          duration_ms: 42,
          args: { cuisine: "Chinese" },
        },
        {
          name: "add_to_cart",
          ok: false,
          error_code: "ALLERGEN_BLOCKED",
        },
      ],
      meta: { model: "openai/gpt-oss-120b", latency_ms: 310 },
      error: "Simulated tool notice",
      retryPrompt: "Try another dish",
    };

    const streamingMsg: ChatMessage = {
      id: "m-3",
      role: "assistant",
      content: "",
    };

    const bubbleHtml = renderHtml(
      React.createElement(ChatMessageBubble, {
        message: assistantMsg,
        isStreaming: false,
        statusLine: null,
        busy: false,
        cartQuantities: { D0051: 2 },
        onRetry: vi.fn(),
        onAddDish: vi.fn(),
      }),
    );
    assertCleanMarkup(bubbleHtml);
    expect(bubbleHtml).toContain("Veg Manchurian");
    expect(bubbleHtml).toContain("2 in cart");
    expect(bubbleHtml).toContain("search_restaurants");
    expect(bubbleHtml).toContain("ALLERGEN_BLOCKED");
    expect(bubbleHtml).toContain("Retry");

    const streamingHtml = renderHtml(
      React.createElement(ChatMessageBubble, {
        message: streamingMsg,
        isStreaming: true,
        statusLine: "Searching safe kitchens",
        busy: true,
        onRetry: vi.fn(),
        onAddDish: vi.fn(),
      }),
    );
    assertCleanMarkup(streamingHtml);
    expect(streamingHtml).toContain("Searching safe kitchens");

    const ticketReadyHtml = renderHtml(
      React.createElement(ConfirmationTicket, {
        preview: SAMPLE_PREVIEW_READY,
        busy: false,
        onAcknowledgeHighValue: vi.fn(),
        onConfirmOrder: vi.fn(),
        onEditCart: vi.fn(),
      }),
    );
    assertCleanMarkup(ticketReadyHtml);
    expect(ticketReadyHtml).toContain("Place order (₹462)");
    expect(ticketReadyHtml).toContain("Edit cart");

    const ticketHighValueHtml = renderHtml(
      React.createElement(ConfirmationTicket, {
        preview: {
          ...SAMPLE_PREVIEW_READY,
          status: "needs_high_value_confirmation",
          confirmation_id: null,
          total: 2450,
          threshold: 2000,
        },
        busy: false,
        onAcknowledgeHighValue: vi.fn(),
        onConfirmOrder: vi.fn(),
        onEditCart: vi.fn(),
      }),
    );
    assertCleanMarkup(ticketHighValueHtml);
    expect(ticketHighValueHtml).toContain("Acknowledge ₹2450");

    const billHtml = renderHtml(
      React.createElement(CartBillPanel, {
        rightTab: "bill",
        onTabChange: vi.fn(),
        itemCount: 2,
        authed: true,
        cart: SAMPLE_CART,
        cartError: null,
        busy: false,
        activeOrder: SAMPLE_ACTIVE_ORDER,
        copiedMcp: false,
        mcpUrl: "https://twiggy-genie-psi-gray.vercel.app/mcp",
        onRefreshCart: vi.fn(),
        onUpdateItem: vi.fn(),
        onManualPreview: vi.fn(),
        onCancelOrder: vi.fn(),
        onCopyMcpUrl: vi.fn(),
      }),
    );
    assertCleanMarkup(billHtml);
    expect(billHtml).toContain("Bill (2)");
    expect(billHtml).toContain("Review &amp; checkout");

    const trackHtml = renderHtml(
      React.createElement(CartBillPanel, {
        rightTab: "track",
        onTabChange: vi.fn(),
        itemCount: 0,
        authed: true,
        cart: null,
        cartError: null,
        busy: false,
        activeOrder: SAMPLE_ACTIVE_ORDER,
        copiedMcp: false,
        mcpUrl: "https://twiggy-genie-psi-gray.vercel.app/mcp",
        onRefreshCart: vi.fn(),
        onUpdateItem: vi.fn(),
        onManualPreview: vi.fn(),
        onCancelOrder: vi.fn(),
        onCopyMcpUrl: vi.fn(),
      }),
    );
    assertCleanMarkup(trackHtml);
    expect(trackHtml).toContain('role="progressbar"');
    expect(trackHtml).toContain("ORD-9001");

    const agentState: SessionState = {
      extra_allergens: ["sesame"],
      stricter_diet: "jain",
      max_total: 450,
    };
    const sidebarHtml = renderHtml(
      React.createElement(CockpitSidebar, {
        quickPrompts: [{ label: "Spicy under ₹300", prompt: "Spicy veg under 300" }],
        busy: false,
        onSendPrompt: vi.fn(),
        profileSummary: "Bengaluru, veg, ₹500",
        agentState,
      }),
    );
    assertCleanMarkup(sidebarHtml);
    expect(sidebarHtml).toContain("Rules locked in code");
    expect(sidebarHtml).toContain(SAFETY_TRAP_DEMOS[0]!.label);
    expect(sidebarHtml).toContain("+jain");
    expect(sidebarHtml).toContain("+no sesame");
    expect(sidebarHtml).toContain("≤₹450");

    const composerHtml = renderHtml(
      React.createElement(ComposerBar, {
        input: "Order idli",
        onInputChange: vi.fn(),
        onSubmit: vi.fn(),
        busy: false,
        onStop: vi.fn(),
        speechSupported: true,
        listening: true,
        onToggleVoice: vi.fn(),
        onRepeatUsual: vi.fn(),
      }),
    );
    assertCleanMarkup(composerHtml);
    expect(composerHtml).toContain('aria-pressed="true"');
    expect(composerHtml).toContain("Listening for voice input...");
    expect(composerHtml).toContain("Repeat usual");
  });
});
