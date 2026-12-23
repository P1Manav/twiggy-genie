import {
  normalizeAllergens,
  tightenAllergens,
  tightenDiet,
  tightenMaxTotal,
  type Diet,
} from "@/core";
import type { SessionState } from "./prompt";

export type FastPathKind = "confirm" | "cancel" | "track" | "usual" | "agent";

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
    norm === "cancel" ||
    norm === "cancel order" ||
    norm === "cancel my order" ||
    norm === "cancel latest order"
  ) {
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
  ];
  for (const [re, name] of allergenPatterns) {
    if (re.test(lower)) extraAllergens.push(name);
  }

  let requestedMaxTotal: number | undefined;
  const maxMatch =
    /\b(?:under|below|max(?:imum)?|within|at most|less than|budget(?: of)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b/i.exec(
      lower,
    ) ?? /\b(\d{2,6})\s*(?:₹|rs\.?|inr)?\s*ke\s*andar\b/i.exec(lower);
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
  };
}
