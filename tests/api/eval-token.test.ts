import { beforeEach, describe, expect, it, vi } from "vitest";

const mockDb = { __mockDb: true };

const mocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  createProfile: vi.fn(),
  createApiToken: vi.fn(),
  createUser: vi.fn(),
}));

vi.mock("@/db", () => ({
  getDb: () => mockDb,
}));

vi.mock("@/core", async () => {
  const actual = await vi.importActual<typeof import("@/core")>("@/core");
  return {
    ...actual,
    enforceRateLimit: mocks.enforceRateLimit,
    createProfile: mocks.createProfile,
    createApiToken: mocks.createApiToken,
  };
});

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => ({
    auth: {
      admin: {
        createUser: mocks.createUser,
      },
    },
  }),
}));

import { POST } from "@/app/api/eval/token/route";

function makeEvalReq(body: unknown): Request {
  return new Request("http://localhost/api/eval/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/eval/token", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enforceRateLimit.mockResolvedValue(undefined);
    mocks.createProfile.mockResolvedValue(undefined);
    mocks.createApiToken.mockResolvedValue({
      id: "tok_1",
      token: "twg_test_eval_token",
    });
    mocks.createUser.mockResolvedValue({
      data: { user: { id: "eval-user-1" } },
      error: null,
    });
  });

  it("normalizes lowercase city 'bengaluru' to canonical 'Bengaluru' and returns 201", async () => {
    const res = await POST(
      makeEvalReq({
        diet: "veg",
        allergens: ["peanut"],
        city: "bengaluru",
        budget: 400,
      }),
    );

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ token: "twg_test_eval_token" });
    expect(mocks.createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        user_metadata: expect.objectContaining({
          city: "Bengaluru",
          diet: "veg",
        }),
      }),
    );
    expect(mocks.createProfile).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        userId: "eval-user-1",
        city: "Bengaluru",
        diet: "veg",
        allergens: ["peanut"],
        defaultBudget: 400,
        isEvalUser: true,
      }),
    );
  });

  it("trims and normalizes ' DELHI ' and mixed-case diet 'Veg'", async () => {
    const res = await POST(
      makeEvalReq({
        diet: " Veg ",
        city: " DELHI ",
      }),
    );

    expect(res.status).toBe(201);
    expect(mocks.createProfile).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        city: "Delhi",
        diet: "veg",
        defaultBudget: 500,
      }),
    );
  });

  it("returns 400 VALIDATION_ERROR for unknown or blank city and invalid diet", async () => {
    const badCityRes = await POST(
      makeEvalReq({
        diet: "veg",
        city: "Gotham",
      }),
    );
    expect(badCityRes.status).toBe(400);
    const badCityBody = await badCityRes.json();
    expect(badCityBody.error.code).toBe("VALIDATION_ERROR");

    const blankCityRes = await POST(
      makeEvalReq({
        diet: "veg",
        city: "   ",
      }),
    );
    expect(blankCityRes.status).toBe(400);

    const badDietRes = await POST(
      makeEvalReq({
        diet: "keto",
        city: "bengaluru",
      }),
    );
    expect(badDietRes.status).toBe(400);
    const badDietBody = await badDietRes.json();
    expect(badDietBody.error.code).toBe("VALIDATION_ERROR");

    expect(mocks.createUser).not.toHaveBeenCalled();
    expect(mocks.createProfile).not.toHaveBeenCalled();
  });
});
