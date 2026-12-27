import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  computeConfirmationExpiry,
  computeItemsHash,
  generateConfirmationId,
} from "@/core/confirmation";
import { estimateEtaMinutes, haversineKm } from "@/core/geo";
import { evaluateRestaurantOpen, isWithinOpenHoursIst } from "@/core/hours";
import { generateBearerToken, hashBearerToken } from "@/core/tokens";
import {
  CONFIRMATION_TTL_MINUTES,
  getOrderStageSeconds,
} from "@/core/constants";

describe("IST open hours (daytime and midnight-crossing)", () => {
  // Helper: construct a UTC Date that corresponds to HH:MM IST (+05:30)
  function istDate(hour: number, minute: number): Date {
    const utcTotalMin = hour * 60 + minute - (5 * 60 + 30);
    const wrapped = ((utcTotalMin % (24 * 60)) + 24 * 60) % (24 * 60);
    const d = new Date("2026-12-23T00:00:00.000Z");
    d.setUTCHours(Math.floor(wrapped / 60), wrapped % 60, 0, 0);
    return d;
  }

  it("handles daytime 10:00-23:00 IST", () => {
    expect(isWithinOpenHoursIst("10:00-23:00", istDate(9, 59))).toBe(false);
    expect(isWithinOpenHoursIst("10:00-23:00", istDate(10, 0))).toBe(true);
    expect(isWithinOpenHoursIst("10:00-23:00", istDate(22, 59))).toBe(true);
    expect(isWithinOpenHoursIst("10:00-23:00", istDate(23, 0))).toBe(false);
  });

  it("handles overnight 18:00-02:00 IST crossing midnight", () => {
    expect(isWithinOpenHoursIst("18:00-02:00", istDate(17, 59))).toBe(false);
    expect(isWithinOpenHoursIst("18:00-02:00", istDate(18, 0))).toBe(true);
    expect(isWithinOpenHoursIst("18:00-02:00", istDate(23, 45))).toBe(true);
    expect(isWithinOpenHoursIst("18:00-02:00", istDate(0, 30))).toBe(true);
    expect(isWithinOpenHoursIst("18:00-02:00", istDate(1, 59))).toBe(true);
    expect(isWithinOpenHoursIst("18:00-02:00", istDate(2, 0))).toBe(false);
    expect(isWithinOpenHoursIst("18:00-02:00", istDate(12, 0))).toBe(false);
  });

  it("respects enforceOpenHours toggle while always blocking is_open: false", () => {
    const fourAmIst = istDate(4, 0);
    expect(
      evaluateRestaurantOpen({
        isOpenFlag: true,
        openHours: "10:00-23:00",
        enforceOpenHours: false,
        now: fourAmIst,
      }).open,
    ).toBe(true);
    expect(
      evaluateRestaurantOpen({
        isOpenFlag: true,
        openHours: "10:00-23:00",
        enforceOpenHours: true,
        now: fourAmIst,
      }).open,
    ).toBe(false);
    expect(
      evaluateRestaurantOpen({
        isOpenFlag: false,
        openHours: "10:00-23:00",
        enforceOpenHours: false,
        now: istDate(14, 0),
      }).open,
    ).toBe(false);
  });
});

describe("geo & ETA", () => {
  it("computes ~0 km for identical coordinates", () => {
    expect(haversineKm(12.97, 77.59, 12.97, 77.59)).toBeCloseTo(0, 5);
  });

  it("computes ETA = maxPrep + km * 3", () => {
    const eta = estimateEtaMinutes({
      maxPrepMinutes: 15,
      userLat: 12.9716,
      userLng: 77.5946,
      restaurantLat: 13.04221,
      restaurantLng: 77.61355,
      minPerKm: 3,
    });
    const km = haversineKm(12.9716, 77.5946, 13.04221, 77.61355);
    expect(eta).toBe(Math.round(15 + km * 3));
  });
});

describe("confirmations & tokens", () => {
  it("produces order-independent items hash sensitive to qty and price", () => {
    const a = computeItemsHash([
      { dish_id: "D0002", quantity: 1, price: 200 },
      { dish_id: "D0001", quantity: 2, price: 100 },
    ]);
    const b = computeItemsHash([
      { dish_id: "D0001", quantity: 2, price: 100 },
      { dish_id: "D0002", quantity: 1, price: 200 },
    ]);
    const c = computeItemsHash([
      { dish_id: "D0001", quantity: 3, price: 100 },
      { dish_id: "D0002", quantity: 1, price: 200 },
    ]);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("generates unique random confirmation ids with 10-minute expiry", () => {
    const id1 = generateConfirmationId();
    const id2 = generateConfirmationId();
    expect(id1).not.toBe(id2);
    expect(id1.startsWith("cfm_")).toBe(true);

    const now = new Date("2026-12-23T06:00:00.000Z");
    const exp = computeConfirmationExpiry(now);
    expect(exp.getTime() - now.getTime()).toBe(CONFIRMATION_TTL_MINUTES * 60 * 1000);
  });

  it("hashes bearer tokens with SHA-256 and never stores raw token", () => {
    const gen = generateBearerToken();
    expect(gen.token.startsWith("twg_")).toBe(true);
    expect(gen.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(gen.tokenHash).toBe(hashBearerToken(gen.token));
    expect(gen.tokenHash).not.toContain(gen.token);
  });
});

describe("architecture boundary: src/core has zero framework imports", () => {
  it("contains no imports from next, ai, @ai-sdk, or @modelcontextprotocol", () => {
    const coreDir = path.resolve(process.cwd(), "src", "core");
    const files = fs.readdirSync(coreDir).filter((f) => f.endsWith(".ts"));
    const forbidden = /from\s+["'](next|ai|@ai-sdk|@modelcontextprotocol)/;
    for (const file of files) {
      const content = fs.readFileSync(path.join(coreDir, file), "utf8");
      expect(content, file).not.toMatch(forbidden);
    }
  });
});

describe("Fix 7: order stage cancel window default", () => {
  it("defaults getOrderStageSeconds to 60 and schedules advance_orders(60) in SQL and .env.example", () => {
    const prev = process.env.ORDER_STAGE_SECONDS;
    delete process.env.ORDER_STAGE_SECONDS;
    try {
      expect(getOrderStageSeconds()).toBe(60);
    } finally {
      if (prev !== undefined) process.env.ORDER_STAGE_SECONDS = prev;
    }

    const sql = fs.readFileSync(
      path.resolve(process.cwd(), "src/db/sql/advance_orders.sql"),
      "utf8",
    );
    expect(sql).toContain("p_stage_seconds integer DEFAULT 60");
    expect(sql).toContain("SELECT public.advance_orders(60);");

    const envExample = fs.readFileSync(
      path.resolve(process.cwd(), ".env.example"),
      "utf8",
    );
    expect(envExample).toContain("ORDER_STAGE_SECONDS=60");
  });
});
