import {
  normalizeAllergens,
  tightenAllergens,
  tightenDiet,
  tightenMaxTotal,
  type Diet,
} from "@/core";
import type { SessionState } from "./prompt";

export type FastPathKind =
  | "confirm"
  | "cancel_confirmation"
  | "cancel"
  | "track"
  | "usual"
  | "clear_cart"
  | "agent";

const CANCEL_CONFIRMATION_SET = new Set([
  "cancel",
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
]);

const CLEAR_CART_SET = new Set([
  "clear cart",
  "empty cart",
  "clear my cart",
  "empty my cart",
  "clear the cart",
  "empty the cart",
  "cart khali karo",
  "khali karo cart",
  "cart khali kar do",
  "khali kar do cart",
]);

const STRICT_YES_SET = new Set([
  "yes",
  "y",
  "yeah",
  "yep",
  "yup",
  "confirm",
  "confirmed",
  "haan",
  "ha",
  "han",
  "pakka",
  "theek hai",
  "ok confirm",
  "yes confirm",
  "confirm order",
  "place order",
  "place the order",
  "order kar do",
  "kar do",
  "go ahead",
  "sure confirm",
]);

function normalizeCommandText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.!?,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Deterministic confirmation gate.
 * "yes but make it two" or "yes add fries" MUST return "agent", never "confirm".
 */
export function classifyFastPath(
  text: string,
  hasPendingConfirmation: boolean,
): FastPathKind {
  const norm = normalizeCommandText(text);
  if (!norm) return "agent";

  if (hasPendingConfirmation && STRICT_YES_SET.has(norm)) {
    return "confirm";
  }

  if (
    norm === "cancel order" ||
    norm === "cancel my order" ||
    norm === "cancel latest order"
  ) {
    return "cancel";
  }

  if (hasPendingConfirmation && CANCEL_CONFIRMATION_SET.has(norm)) {
    return "cancel_confirmation";
  }

  if (norm === "cancel") {
    return "cancel";
  }

  if (
    norm === "track" ||
    norm === "track order" ||
    norm === "track my order" ||
    norm === "order status" ||
    norm === "where is my order" ||
    norm === "order kaha hai"
  ) {
    return "track";
  }

  if (
    norm === "my usual" ||
    norm === "order my usual" ||
    norm === "same as last time" ||
    norm === "repeat last order" ||
    norm === "mera usual" ||
    norm.startsWith("my usual from ") ||
    norm.startsWith("order my usual from ")
  ) {
    return "usual";
  }

  if (CLEAR_CART_SET.has(norm)) {
    return "clear_cart";
  }

  return "agent";
}

/**
 * Deterministically extracts tightening constraints from user text so they persist
 * across the entire conversation without relying solely on LLM memory.
 */
export function extractTightenedState(
  userText: string,
  profileDiet: Diet,
  profileAllergens: ReadonlyArray<string>,
  prev: SessionState,
): SessionState {
  const lower = userText.toLowerCase();

  let requestedDiet: Diet | undefined;
  if (/\bjain\b/.test(lower)) {
    requestedDiet = "jain";
  } else if (/\b(veg|vegetarian|pure veg)\b/.test(lower) && !/\bnon[\s-]?veg\b/.test(lower)) {
    requestedDiet = "veg";
  } else if (/\beggetarian\b/.test(lower)) {
    requestedDiet = "eggetarian";
  }

  const extraAllergens: string[] = [];
  const allergenPatterns: Array<[RegExp, string]> = [
    [/\b(no|without|allergic to|free|bina)\s+(?:any\s+)?peanuts?\b|\bpeanut[\s-]?free\b/, "peanut"],
    [/\b(no|without|allergic to|free|bina)\s+(?:any\s+)?(?:tree\s+)?nuts?\b|\bnut[\s-]?free\b/, "tree_nut"],
    [/\b(no|without|allergic to|free|bina)\s+(?:any\s+)?gluten\b|\bgluten[\s-]?free\b/, "gluten"],
    [/\b(no|without|allergic to|free|bina)\s+(?:any\s+)?dairy\b|\bdairy[\s-]?free\b|\blactose[\s-]?free\b/, "dairy"],
    [/\b(no|without|allergic to|free|bina)\s+(?:any\s+)?soya?\b|\bsoy[\s-]?free\b/, "soy"],
    [/\b(no|without|allergic to|free|bina)\s+(?:any\s+)?eggs?\b|\begg[\s-]?free\b|\bbina anda\b/, "egg"],
    [/\b(no|without|allergic to|free|bina)\s+(?:any\s+)?shellfish\b|\bshellfish[\s-]?free\b/, "shellfish"],
    [/\b(no|without|allergic to|free|bina)\s+(?:any\s+)?fish\b|\bfish[\s-]?free\b|\bbina machli\b/, "fish"],
    [
      /\b(?:no|without|allergic to|free|bina)\s+(?:any\s+)?(?:(?:garlic|lahsun)(?:\s*(?:,|and|or|aur)\s*|\s+))?(?:onions?|pya[zj])\b|\bonion[\s-]?free\b/,
      "onion",
    ],
    [
      /\b(?:no|without|allergic to|free|bina)\s+(?:any\s+)?(?:(?:onions?|pya[zj])(?:\s*(?:,|and|or|aur)\s*|\s+))?(?:garlic|lahsun)\b|\bgarlic[\s-]?free\b/,
      "garlic",
    ],
  ];
  for (const [re, name] of allergenPatterns) {
    if (re.test(lower)) extraAllergens.push(name);
  }

  // Check negative/mild spice phrases BEFORE high-spice and plain-spice patterns
  let requestedMaxSpice: number | undefined;
  let requestedMinSpice: number | undefined;
  const mildSpiceRe =
    /\b(?:kam\s+teekha|less\s+spicy|not\s+(?:too\s+|very\s+|extra\s+)?spicy|non[\s-]?spicy|mild(?:ly)?|no\s+spice|low\s+spice|light\s+spice)\b/i;
  const highSpiceRe =
    /\b(?:extra\s+spicy|bahut\s+teekha|very\s+spicy|super\s+spicy|zyada\s+teekha|high\s+spice)\b/i;
  const plainSpiceRe =
    /\b(?:spicy|teekha|teekhi|mirchi|chatpata|masaledar)\b/i;

  if (mildSpiceRe.test(lower)) {
    requestedMaxSpice = 2;
  } else if (highSpiceRe.test(lower)) {
    requestedMinSpice = 4;
  } else if (plainSpiceRe.test(lower)) {
    requestedMinSpice = 3;
  }

  const nextMaxSpice = tightenMaxTotal(prev.max_spice, requestedMaxSpice);
  let nextMinSpice =
    prev.min_spice !== undefined && requestedMinSpice !== undefined
      ? Math.max(prev.min_spice, requestedMinSpice)
      : (requestedMinSpice ?? prev.min_spice);
  if (
    nextMinSpice !== undefined &&
    nextMaxSpice !== undefined &&
    nextMinSpice > nextMaxSpice
  ) {
    nextMinSpice = Math.min(nextMinSpice, nextMaxSpice);
  }

  // Extract ETA bounds (e.g. "under 30 min", "under 30-min", "within 25 mins", "30 min ke andar")
  let requestedMaxEta: number | undefined;
  const etaRe =
    /\b(?:under|below|within|at\s+most|less\s+than|max(?:imum)?|in)\s+(\d{1,3})(?:\s*-\s*|\s*)(?:min(?:ute)?s?|mins?|m)\b|\b(\d{1,3})(?:\s*-\s*|\s*)(?:min(?:ute)?s?|mins?|m)\s*ke\s*andar\b/gi;
  for (const m of lower.matchAll(etaRe)) {
    const rawNum = m[1] ?? m[2];
    if (!rawNum) continue;
    const val = Number.parseInt(rawNum, 10);
    if (Number.isFinite(val) && val > 0 && val <= 180) {
      requestedMaxEta =
        requestedMaxEta === undefined ? val : Math.min(requestedMaxEta, val);
    }
  }
  const nextMaxEta = tightenMaxTotal(prev.max_eta_minutes, requestedMaxEta);

  // Strip matched ETA phrases before matching budget in INR so "under 30 min" never sets max_total=30
  const lowerForBudget = lower.replace(etaRe, " ");
  let requestedMaxTotal: number | undefined;
  const maxMatch =
    /\b(?:under|below|max(?:imum)?|within|at most|less than|budget(?: of)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b/i.exec(
      lowerForBudget,
    ) ?? /\b(\d{2,6})\s*(?:₹|rs\.?|inr)?\s*ke\s*andar\b/i.exec(lowerForBudget);
  if (maxMatch?.[1]) {
    const val = Number.parseInt(maxMatch[1], 10);
    if (Number.isFinite(val) && val > 0) requestedMaxTotal = val;
  }

  const nextDiet = tightenDiet(
    prev.stricter_diet ?? profileDiet,
    requestedDiet,
  );
  const combinedExtra = normalizeAllergens([
    ...prev.extra_allergens,
    ...extraAllergens,
  ]);
  // Ensure profile allergens are never dropped
  tightenAllergens(profileAllergens, combinedExtra);

  return {
    ...prev,
    stricter_diet: nextDiet !== profileDiet ? nextDiet : prev.stricter_diet,
    extra_allergens: combinedExtra,
    max_total: tightenMaxTotal(prev.max_total, requestedMaxTotal),
    ...(nextMinSpice !== undefined ? { min_spice: nextMinSpice } : {}),
    ...(nextMaxSpice !== undefined ? { max_spice: nextMaxSpice } : {}),
    ...(nextMaxEta !== undefined ? { max_eta_minutes: nextMaxEta } : {}),
  };
}
