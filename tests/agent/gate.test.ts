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
    expect(classifyFastPath("yes please", true)).toBe("confirm");
    expect(classifyFastPath("yes place it", true)).toBe("confirm");
    expect(classifyFastPath("yes, order it", true)).toBe("confirm");
    expect(classifyFastPath("haan kar do", true)).toBe("confirm");
    expect(classifyFastPath("yes go ahead", true)).toBe("confirm");
    expect(classifyFastPath("yes please place it", true)).toBe("confirm");
    expect(classifyFastPath("haan ji", true)).toBe("confirm");
    expect(classifyFastPath("haan ji kar do", true)).toBe("confirm");
    expect(classifyFastPath("yes", false)).toBe("agent");
    expect(classifyFastPath("yes please", false)).toBe("agent");
    expect(classifyFastPath("yes go ahead", false)).toBe("agent");
    expect(classifyFastPath("yes please place it", false)).toBe("agent");
    expect(classifyFastPath("haan ji", false)).toBe("agent");
    expect(classifyFastPath("haan ji kar do", false)).toBe("agent");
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
    expect(classifyFastPath("yes but make it less spicy", true)).toBe("agent");
    expect(classifyFastPath("yes add garlic naan", true)).toBe("agent");
    expect(classifyFastPath("yes, swap the paneer", true)).toBe("agent");
    expect(classifyFastPath("haan aur ek add karo", true)).toBe("agent");
    expect(classifyFastPath("confirm with less spice", true)).toBe("agent");
  });

  it("routes unambiguous track and cancel without LLM", () => {
    expect(classifyFastPath("track order", false)).toBe("track");
    expect(classifyFastPath("where is my order?", false)).toBe("track");
    expect(classifyFastPath("cancel my order", false)).toBe("cancel");
  });

  it("distinguishes cancel_confirmation from placed-order cancel based on pending confirmation and phrasing", () => {
    for (const phrase of [
      "cancel",
      "Cancel!",
      "no",
      "nope",
      "nah",
      "nahi",
      "na",
      "mat karo",
      "cancel it",
      "cancel confirmation",
      "cancel preview",
      "don't place",
      "dont place",
      "no thanks",
    ]) {
      expect(classifyFastPath(phrase, true), `pending=true: ${phrase}`).toBe(
        "cancel_confirmation",
      );
    }

    for (const phrase of [
      "cancel order",
      "cancel my order",
      "cancel latest order",
    ]) {
      expect(classifyFastPath(phrase, true), `pending=true: ${phrase}`).toBe(
        "cancel",
      );
      expect(classifyFastPath(phrase, false), `pending=false: ${phrase}`).toBe(
        "cancel",
      );
    }

    expect(classifyFastPath("cancel", false)).toBe("cancel");

    for (const phrase of ["no", "nope", "nah", "nahi", "no thanks"]) {
      expect(classifyFastPath(phrase, false), `pending=false: ${phrase}`).toBe(
        "agent",
      );
    }
  });

  it("routes clear_cart phrases without LLM and rejects ambiguous/chained text", () => {
    expect(classifyFastPath("clear cart", false)).toBe("clear_cart");
    expect(classifyFastPath("Empty Cart!", false)).toBe("clear_cart");
    expect(classifyFastPath("clear my cart", true)).toBe("clear_cart");
    expect(classifyFastPath("empty my cart", false)).toBe("clear_cart");
    expect(classifyFastPath("cart khali karo", false)).toBe("clear_cart");
    expect(classifyFastPath("khali karo cart", false)).toBe("clear_cart");

    // Chained or negated requests MUST fall back to agent
    expect(classifyFastPath("clear cart and add dosa", false)).toBe("agent");
    expect(classifyFastPath("don't clear cart", false)).toBe("agent");
    expect(classifyFastPath("yes clear cart and order biryani", true)).toBe("agent");
  });
});

describe("session constraint tightening", () => {
  it("tightens diet and allergens monotonically while replacing max_total on newly stated budgets", () => {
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

    // Follow-up tries to loosen diet and states a new budget -> diet MUST NOT loosen, new budget replaces prior max_total
    const s2 = extractTightenedState(
      "actually non veg under 800",
      "veg",
      ["dairy"],
      s1,
    );
    expect(s2.stricter_diet).toBe("veg");
    expect(s2.max_total).toBe(800);
    expect(s2.extra_allergens).toContain("peanut");
  });

  it("extracts spice bounds with mild-before-spicy precedence and clamps conflicts", () => {
    const mild = extractTightenedState(
      "kam teekha paneer please",
      "veg",
      [],
      { extra_allergens: [] },
    );
    expect(mild.max_spice).toBe(2);
    expect(mild.min_spice).toBeUndefined();

    for (const phrase of ["less spicy", "not spicy", "non spicy", "mild", "mildly spicy", "no spice", "not extra spicy"]) {
      const res = extractTightenedState(phrase, "veg", [], { extra_allergens: [] });
      expect(res.max_spice, phrase).toBe(2);
      expect(res.min_spice, phrase).toBeUndefined();
    }

    for (const phrase of ["extra spicy", "bahut teekha", "very spicy", "super spicy"]) {
      const res = extractTightenedState(phrase, "veg", [], { extra_allergens: [] });
      expect(res.min_spice, phrase).toBe(4);
      expect(res.max_spice, phrase).toBeUndefined();
    }

    for (const phrase of [
      "spicy",
      "order something spicy under 300",
      "teekha",
      "teekhi",
      "mirchi",
      "chatpata",
      "masaledar",
    ]) {
      const res = extractTightenedState(phrase, "veg", [], { extra_allergens: [] });
      expect(res.min_spice, phrase).toBe(3);
      expect(res.max_spice, phrase).toBeUndefined();
    }

    for (const phrase of ["hot soup", "hot coffee", "paneer tikka"]) {
      const res = extractTightenedState(phrase, "veg", [], { extra_allergens: [] });
      expect(res.min_spice, phrase).toBeUndefined();
      expect(res.max_spice, phrase).toBeUndefined();
    }

    // Conflict resolution: extra spicy then kam teekha -> min_spice clamped <= max_spice
    const sSpicy = extractTightenedState("bahut teekha", "veg", [], { extra_allergens: [] });
    const sTurnedMild = extractTightenedState("actually less spicy", "veg", [], sSpicy);
    expect(sTurnedMild.max_spice).toBe(2);
    expect(sTurnedMild.min_spice).toBe(2);

    // Conflict resolution: plain spicy then not spicy -> min_spice clamped <= max_spice
    const sPlainSpicy = extractTightenedState("spicy food", "veg", [], { extra_allergens: [] });
    const sTurnedNotSpicy = extractTightenedState("not spicy", "veg", [], sPlainSpicy);
    expect(sTurnedNotSpicy.max_spice).toBe(2);
    expect(sTurnedNotSpicy.min_spice).toBe(2);

    // Conflict resolution: mild then extra spicy -> max_spice never loosened, min_spice clamped
    const sTurnedHot = extractTightenedState("make it extra spicy", "veg", [], mild);
    expect(sTurnedHot.max_spice).toBe(2);
    expect(sTurnedHot.min_spice).toBe(2);

    // Monotonic escalation: plain spicy (3) -> extra spicy (4)
    const sEscalated = extractTightenedState("extra spicy", "veg", [], sPlainSpicy);
    expect(sEscalated.min_spice).toBe(4);
  });

  it("extracts ETA bounds monotonically without polluting max_total", () => {
    const s1 = extractTightenedState(
      "fast under 30 min please",
      "veg",
      [],
      { extra_allergens: [] },
    );
    expect(s1.max_eta_minutes).toBe(30);
    expect(s1.max_total).toBeUndefined();

    const s2 = extractTightenedState(
      "within 25 mins and 20 min ke andar",
      "veg",
      [],
      s1,
    );
    expect(s2.max_eta_minutes).toBe(20);

    // Trying to loosen ETA to 45 mins does not override 20
    const s3 = extractTightenedState("under 45 minutes", "veg", [], s2);
    expect(s3.max_eta_minutes).toBe(20);

    // Combined budget + ETA
    const combo = extractTightenedState(
      "veg under 300 and fast under 20 minutes",
      "nonveg",
      [],
      { extra_allergens: [] },
    );
    expect(combo.max_total).toBe(300);
    expect(combo.max_eta_minutes).toBe(20);

    // Hyphenated ETA must not leak into max_total
    const hyphen = extractTightenedState(
      "under 30-min and 25-min ke andar",
      "veg",
      [],
      { extra_allergens: [] },
    );
    expect(hyphen.max_eta_minutes).toBe(25);
    expect(hyphen.max_total).toBeUndefined();
  });

  it("extracts Hinglish and English onion/garlic allergens in either order without duplicates or false positives", () => {
    const s1 = extractTightenedState(
      "no onion, no garlic, bina lahsun, bina pyaz, bina pyaj",
      "veg",
      [],
      { extra_allergens: [] },
    );
    expect(s1.extra_allergens).toEqual(["onion", "garlic"]);

    for (const phrase of [
      "no garlic and onion",
      "without garlic or onion",
      "no onion and garlic",
      "bina lahsun pyaz",
      "bina pyaz aur lahsun",
    ]) {
      const s = extractTightenedState(phrase, "veg", [], { extra_allergens: [] });
      expect(s.extra_allergens, phrase).toContain("onion");
      expect(s.extra_allergens, phrase).toContain("garlic");
    }

    const sFalse = extractTightenedState(
      "garlic naan and onion dosa please",
      "veg",
      [],
      { extra_allergens: [] },
    );
    expect(sFalse.extra_allergens).toEqual([]);
  });

  it("extracts allergen lists, suffix/Hinglish/verb phrasings without false positives", () => {
    const cases: Array<[string, string[]]> = [
      ["allergic to peanuts and dairy", ["peanut", "dairy"]],
      ["no peanuts or dairy", ["peanut", "dairy"]],
      ["peanut allergy", ["peanut"]],
      ["nut allergy", ["tree_nut", "peanut"]],
      ["can't eat gluten", ["gluten"]],
      ["lactose intolerant", ["dairy"]],
      ["peanut se allergy", ["peanut"]],
      ["moongfali nahi", ["peanut"]],
    ];

    for (const [phrase, expected] of cases) {
      const s = extractTightenedState(phrase, "nonveg", [], {
        extra_allergens: [],
      });
      for (const allergen of expected) {
        expect(s.extra_allergens, phrase).toContain(allergen);
      }
      expect(s.extra_allergens, phrase).toHaveLength(expected.length);
    }

    for (const nonAllergen of ["garlic naan and onion dosa please", "no spice"]) {
      const s = extractTightenedState(nonAllergen, "veg", [], {
        extra_allergens: [],
      });
      expect(s.extra_allergens, nonAllergen).toEqual([]);
    }
  });

  it("guards against negated diets, parses formatted budgets, and ignores bare numbers like 'within 30'", () => {
    for (const phrase of ["not jain", "not vegetarian", "not veg", "non-vegetarian"]) {
      const s = extractTightenedState(phrase, "nonveg", [], {
        extra_allergens: [],
      });
      expect(s.stricter_diet, phrase).toBeUndefined();
    }

    const sComma = extractTightenedState("veg meals under 1,500", "nonveg", [], {
      extra_allergens: [],
    });
    expect(sComma.max_total).toBe(1500);
    expect(sComma.stricter_diet).toBe("veg");

    const sK = extractTightenedState("order dinner under 1.5k", "nonveg", [], {
      extra_allergens: [],
    });
    expect(sK.max_total).toBe(1500);

    const sBare = extractTightenedState("deliver within 30", "veg", [], {
      extra_allergens: [],
    });
    expect(sBare.max_total).toBeUndefined();
  });

  it("keeps allergens and diet across session, keeps spice/ETA on follow-ups, resets spice/ETA on new requests, and replaces budget", () => {
    const start = extractTightenedState(
      "spicy veg food under 300, no peanuts, within 20 min",
      "nonveg",
      [],
      { extra_allergens: [] },
    );
    expect(start.stricter_diet).toBe("veg");
    expect(start.extra_allergens).toEqual(["peanut"]);
    expect(start.max_total).toBe(300);
    expect(start.min_spice).toBe(3);
    expect(start.max_eta_minutes).toBe(20);

    // Follow-up ("make it two", "swap it") preserves spice, ETA, and budget
    const f1 = extractTightenedState("make it two", "veg", [], start);
    expect(f1.min_spice).toBe(3);
    expect(f1.max_eta_minutes).toBe(20);
    expect(f1.max_total).toBe(300);

    const f2 = extractTightenedState("swap it", "veg", [], f1);
    expect(f2.min_spice).toBe(3);
    expect(f2.max_eta_minutes).toBe(20);
    expect(f2.max_total).toBe(300);

    // Follow-up ("less spicy") tightens max_spice while preserving ETA and budget
    const f3 = extractTightenedState("less spicy", "veg", [], f2);
    expect(f3.max_spice).toBe(2);
    expect(f3.max_eta_minutes).toBe(20);
    expect(f3.max_total).toBe(300);

    // New request ("now a dessert") drops prior spice and ETA while keeping diet, allergens, and max_total
    const newReq = extractTightenedState("now a dessert", "veg", [], f3);
    expect(newReq.stricter_diet).toBe("veg");
    expect(newReq.extra_allergens).toEqual(["peanut"]);
    expect(newReq.max_total).toBe(300);
    expect(newReq.min_spice).toBeUndefined();
    expect(newReq.max_spice).toBeUndefined();
    expect(newReq.max_eta_minutes).toBeUndefined();

    // Newly stated budget replaces prior max_total in both directions (300 -> 800 -> 500)
    const raised = extractTightenedState("under 800", "veg", [], newReq);
    expect(raised.max_total).toBe(800);
    const lowered = extractTightenedState("under 500", "veg", [], raised);
    expect(lowered.max_total).toBe(500);
  });
});

describe("LLM tool exclusion & Groq budget", () => {
  it("excludes place_order and acknowledge_high_value from LLM tool list", () => {
    expect(LLM_ALLOWED_TOOLS.has("place_order")).toBe(false);
    expect(LLM_ALLOWED_TOOLS.has("acknowledge_high_value")).toBe(false);
    expect(LLM_ALLOWED_TOOLS.has("preview_order")).toBe(true);
    expect(LLM_ALLOWED_TOOLS.has("search_restaurants")).toBe(true);
    expect(LLM_ALLOWED_TOOLS.has("curate_meal_combo")).toBe(true);
    expect(LLM_ALLOWED_TOOLS.has("find_safe_alternatives")).toBe(true);
  });

  it("keeps system prompt compact (well under 600 tokens / 2000 chars)", () => {
    const profile = {
      userId: "u1",
      city: "Bengaluru",
      address: "Bengaluru Central",
      lat: 12.97,
      lng: 77.59,
      diet: "veg" as const,
      allergens: ["peanut"],
      defaultBudget: 500,
    };

    const promptEmpty = buildSystemPrompt({
      profile,
      state: { extra_allergens: [] },
      cartSummary: "empty",
    });
    expect(promptEmpty.length).toBeLessThan(2000);

    const promptFull = buildSystemPrompt({
      profile,
      state: {
        extra_allergens: ["onion", "garlic"],
        stricter_diet: "jain",
        max_total: 400,
        min_spice: 1,
        max_spice: 2,
        max_eta_minutes: 25,
        last_dish_id: "D0012",
        last_restaurant_id: "R003",
      },
      cartSummary: "Spice Garden (R003): 2x Paneer Tikka (D0012, ₹240) | total=₹480 | eta=22m",
    });
    expect(promptFull.length).toBeLessThan(2000);
    expect(promptFull).toContain("curate_meal_combo");
    expect(promptFull).toContain("find_safe_alternatives");
    expect(promptFull).toContain("spice=1..2");
    expect(promptFull).toContain("max_eta=25m");
  });
});
