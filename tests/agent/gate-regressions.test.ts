import { describe, expect, it } from "vitest";
import { extractTightenedState } from "@/agent/gate";

describe("Gate parsing & state edge-case regressions", () => {
  it("extracts explicit budget following bare 'within 30' delivery-time phrase", () => {
    const state = extractTightenedState(
      "veg dosa within 30, under 400",
      "nonveg",
      [],
      { extra_allergens: [] },
    );
    expect(state.stricter_diet).toBe("veg");
    expect(state.max_total).toBe(400);
  });

  it("does not tighten diet on 'not a vegetarian'", () => {
    const state = extractTightenedState(
      "I am not a vegetarian",
      "nonveg",
      [],
      { extra_allergens: [] },
    );
    expect(state.stricter_diet).toBeUndefined();
  });

  it("preserves spice and ETA on follow-up phrasing containing 'now' ('make it two now')", () => {
    const prev = {
      extra_allergens: ["peanut"],
      stricter_diet: "veg" as const,
      max_total: 300,
      min_spice: 3,
      max_eta_minutes: 20,
    };
    const next = extractTightenedState("make it two now", "veg", [], prev);
    expect(next.min_spice).toBe(3);
    expect(next.max_eta_minutes).toBe(20);
    expect(next.max_total).toBe(300);
  });
});
