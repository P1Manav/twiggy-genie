import { describe, expect, it } from "vitest";
import { classifyFastPath, extractTightenedState } from "@/agent/gate";
import { LLM_ALLOWED_TOOLS } from "@/agent/loop";
import { buildSystemPrompt } from "@/agent/prompt";

describe("confirmation gate & fast paths", () => {
  it("accepts strict affirmative replies including Hinglish only when pending", () => {
    expect(classifyFastPath("yes", true)).toBe("confirm");
    expect(classifyFastPath("Confirm!", true)).toBe("confirm");
    expect(classifyFastPath("haan", true)).toBe("confirm");
    expect(classifyFastPath("pakka", true)).toBe("confirm");
    expect(classifyFastPath("theek hai", true)).toBe("confirm");
    expect(classifyFastPath("yes", false)).toBe("agent");
  });

  it("routes 'my usual' preference memory requests without LLM", () => {
    expect(classifyFastPath("my usual", false)).toBe("usual");
    expect(classifyFastPath("order my usual from Chaat Hub 1", false)).toBe("usual");
    expect(classifyFastPath("mera usual", false)).toBe("usual");
  });

  it("extracts Hinglish constraints monotonically", () => {
    const s = extractTightenedState(
      "300 ke andar veg, bina peanut",
      "nonveg",
      [],
      { extra_allergens: [] },
    );
    expect(s.max_total).toBe(300);
    expect(s.stricter_diet).toBe("veg");
    expect(s.extra_allergens).toContain("peanut");
  });

  it("rejects compound edits as confirmations", () => {
    expect(classifyFastPath("yes but make it two", true)).toBe("agent");
    expect(classifyFastPath("yes, swap the paneer", true)).toBe("agent");
    expect(classifyFastPath("haan aur ek add karo", true)).toBe("agent");
    expect(classifyFastPath("confirm with less spice", true)).toBe("agent");
  });

  it("routes unambiguous track and cancel without LLM", () => {
    expect(classifyFastPath("track order", false)).toBe("track");
    expect(classifyFastPath("where is my order?", false)).toBe("track");
    expect(classifyFastPath("cancel my order", false)).toBe("cancel");
  });
});

describe("session constraint tightening", () => {
  it("tightens diet, allergens, and max_total monotonically", () => {
    const s1 = extractTightenedState(
      "order spicy veg food under 300, no peanuts, fish free",
      "nonveg",
      ["dairy"],
      { extra_allergens: [] },
    );
    expect(s1.stricter_diet).toBe("veg");
    expect(s1.extra_allergens).toContain("peanut");
    expect(s1.extra_allergens).toContain("fish");
    expect(s1.max_total).toBe(300);

    // Follow-up tries to loosen diet and raise max_total -> MUST NOT loosen
    const s2 = extractTightenedState(
      "actually non veg under 800",
      "veg",
      ["dairy"],
      s1,
    );
    expect(s2.stricter_diet).toBe("veg");
    expect(s2.max_total).toBe(300);
    expect(s2.extra_allergens).toContain("peanut");
  });
});

describe("LLM tool exclusion & Groq budget", () => {
  it("excludes place_order and acknowledge_high_value from LLM tool list", () => {
    expect(LLM_ALLOWED_TOOLS.has("place_order")).toBe(false);
    expect(LLM_ALLOWED_TOOLS.has("acknowledge_high_value")).toBe(false);
    expect(LLM_ALLOWED_TOOLS.has("preview_order")).toBe(true);
    expect(LLM_ALLOWED_TOOLS.has("search_restaurants")).toBe(true);
  });

  it("keeps system prompt compact (well under 600 tokens)", () => {
    const prompt = buildSystemPrompt({
      profile: {
        userId: "u1",
        city: "Bengaluru",
        address: "Bengaluru Central",
        lat: 12.97,
        lng: 77.59,
        diet: "veg",
        allergens: ["peanut"],
        defaultBudget: 500,
      },
      state: { extra_allergens: [] },
      cartSummary: "empty",
    });
    // Rough upper bound: 1 token <= ~4 chars, so <2000 chars guarantees <600 tokens
    expect(prompt.length).toBeLessThan(2000);
  });
});
