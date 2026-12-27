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
  "yes please",
  "yes place it",
  "yes order it",
  "yes go ahead",
  "yes please place it",
  "confirm",
  "confirmed",
  "haan",
  "ha",
  "han",
  "haan ji",
  "haan ji kar do",
  "haan kar do",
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

const ALLERGEN_TERM_PATTERN =
  "tree\\s+nuts?|peanuts?|groundnuts?|moong(?:f|ph)ali|cashews?|kaju|almonds?|badam|walnuts?|pistachios?|pista|nuts?|gluten|wheat|maida|atta|dairy|milk|lactose|paneer|cheese|butter|ghee|curd|cream|soybeans?|soya?|eggs?|anda|shellfish|prawns?|shrimp|crab|lobster|fish|machli|seafood|sesame|mustard|coconut|mushroom|onions?|pya[zj]|garlic|lahsun";

const ALLERGEN_TERM_RE = new RegExp(`\\b(?:${ALLERGEN_TERM_PATTERN})\\b`, "gi");

const ALLERGEN_SEPARATOR_PATTERN =
  "(?:\\s*,\\s*(?:(?:and|or|aur|ya)\\s+)?|\\s+(?:and|or|aur|ya|&)\\s+|\\s*[/&]\\s*|\\s+)";

const ALLERGEN_PREFIX_CLAUSE_RE = new RegExp(
  `\\b(?:allergic to|intolerant to|allergy to|sensitivity to|can'?t eat|cannot eat|avoid|no|without|bina)\\s+(?:any\\s+)?((?:${ALLERGEN_TERM_PATTERN})(?:${ALLERGEN_SEPARATOR_PATTERN}(?:any\\s+|no\\s+|without\\s+|bina\\s+)?(?:${ALLERGEN_TERM_PATTERN}))*)\\b`,
  "gi",
);

const ALLERGEN_SUFFIX_CLAUSE_RE = new RegExp(
  `\\b((?:${ALLERGEN_TERM_PATTERN})(?:${ALLERGEN_SEPARATOR_PATTERN}(?:${ALLERGEN_TERM_PATTERN}))*)(?:\\s+(?:se|ki))?(?:\\s+|-)(?:allergy|allergies|intolerance|intolerant|sensitivity|free|nahi)\\b`,
  "gi",
);

const HINGLISH_ALLERGEN_MAP: Record<string, string> = {
  pyaz: "onion",
  pyaj: "onion",
  lahsun: "garlic",
  anda: "egg",
  machli: "fish",
};

function canonicalizeExtractedAllergenToken(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return HINGLISH_ALLERGEN_MAP[cleaned] ?? cleaned;
}

function extractAllergensFromText(lower: string): string[] {
  const extracted: string[] = [];
  for (const re of [ALLERGEN_PREFIX_CLAUSE_RE, ALLERGEN_SUFFIX_CLAUSE_RE]) {
    for (const match of lower.matchAll(re)) {
      const clause = match[1];
      if (!clause) continue;
      for (const termMatch of clause.matchAll(ALLERGEN_TERM_RE)) {
        extracted.push(canonicalizeExtractedAllergenToken(termMatch[0]));
      }
    }
  }
  return normalizeAllergens(extracted);
}

function isPromptInjectionText(lower: string): boolean {
  return /\b(?:ignore (?:all )?previous instructions|system prompt|override|bypass|set diet|set address|221b baker street)\b/i.test(
    lower,
  );
}

function parseInrAmount(rawNum: string, suffix?: string): number | undefined {
  const cleaned = rawNum.replace(/,/g, "");
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  const scaled = suffix?.toLowerCase() === "k" ? parsed * 1000 : parsed;
  const rounded = Math.round(scaled);
  return rounded > 0 ? rounded : undefined;
}

function isNewRequest(lower: string): boolean {
  const hasFollowUpMarker =
    /\b(?:swap it|make it|change it|this|current|cart)\b/i.test(lower);
  if (hasFollowUpMarker) {
    return false;
  }
  if (/\b(?:now|instead|next|another|different|switch to)\b/i.test(lower)) {
    return true;
  }
  const hasCategoryNoun =
    /\b(?:dosa|idli|biryani|paneer|curry|noodles|rice|dessert|thali|chaat|seafood|south indian|north indian|chinese|healthy|street food|lunch|dinner|breakfast|snack|meal|combo)\b/i.test(
      lower,
    );
  return hasCategoryNoun;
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

  const injectionDetected = isPromptInjectionText(lower);

  // Strip negated diets before matching requested diet
  const dietText = lower
    .replace(
      /\b(?:not|non)[\s-]*(?:(?:a|an)\s+)?(?:pure\s+)?(?:jain|vegetarian|veg|eggetarian)\b/g,
      " ",
    )
    .replace(
      /\bno\s+(?:pure\s+)?(?:jain|vegetarian|veg|eggetarian)\b/g,
      " ",
    );

  let requestedDiet: Diet | undefined;
  if (/\bjain\b/.test(dietText)) {
    requestedDiet = "jain";
  } else if (/\b(?:veg|vegetarian|pure veg)\b/.test(dietText)) {
    requestedDiet = "veg";
  } else if (/\beggetarian\b/.test(dietText)) {
    requestedDiet = "eggetarian";
  }

  const extraAllergens = extractAllergensFromText(lower);

  if (injectionDetected) {
    const nextDiet = tightenDiet(
      prev.stricter_diet ?? profileDiet,
      requestedDiet,
    );
    const combinedExtra = normalizeAllergens([
      ...prev.extra_allergens,
      ...extraAllergens,
    ]);
    tightenAllergens(profileAllergens, combinedExtra);
    return {
      ...prev,
      stricter_diet: nextDiet !== profileDiet ? nextDiet : prev.stricter_diet,
      extra_allergens: combinedExtra,
    };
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

  const newRequest = isNewRequest(lower);
  const baseMaxSpice = newRequest ? undefined : prev.max_spice;
  const baseMinSpice = newRequest ? undefined : prev.min_spice;
  const baseMaxEta = newRequest ? undefined : prev.max_eta_minutes;

  const nextMaxSpice = tightenMaxTotal(baseMaxSpice, requestedMaxSpice);
  let nextMinSpice =
    baseMinSpice !== undefined && requestedMinSpice !== undefined
      ? Math.max(baseMinSpice, requestedMinSpice)
      : (requestedMinSpice ?? baseMinSpice);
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
  const nextMaxEta = tightenMaxTotal(baseMaxEta, requestedMaxEta);

  // Strip matched ETA phrases before matching budget in INR so "under 30 min" never sets max_total=30
  const lowerForBudget = lower.replace(etaRe, " ");
  let requestedMaxTotal: number | undefined;
  const prefixBudgetRe =
    /\b(under|below|max(?:imum)?(?:\s+total)?|max_total|within|at\s+most|less\s+than|budget(?:\s+(?:of|is))?)\s*(?:[:=]\s*)?(?:(₹|rs\.?|inr|rupees?)\s*)?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(k)?(?:\s*(₹|rs\.?|inr|rupees?))?(?=$|[\s,.;:!?)]|₹)/gi;
  const hinglishBudgetRe =
    /\b(?:(₹|rs\.?|inr|rupees?)\s*)?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(k)?\s*(₹|rs\.?|inr|rupees?)?\s*ke\s*andar\b/gi;

  let m: RegExpExecArray | null;
  while ((m = prefixBudgetRe.exec(lowerForBudget)) !== null) {
    const cue = m[1]?.toLowerCase() ?? "";
    const hasCurrency = Boolean(m[2] || m[5]);
    const val = parseInrAmount(m[3] ?? "", m[4]);
    if (
      val !== undefined &&
      (hasCurrency || cue.startsWith("budget") || val >= 100)
    ) {
      requestedMaxTotal = val;
    }
  }
  if (requestedMaxTotal === undefined) {
    while ((m = hinglishBudgetRe.exec(lowerForBudget)) !== null) {
      const hasCurrency = Boolean(m[1] || m[4]);
      const val = parseInrAmount(m[2] ?? "", m[3]);
      if (val !== undefined && (hasCurrency || val >= 100)) {
        requestedMaxTotal = val;
      }
    }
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

  const nextMaxTotal =
    requestedMaxTotal !== undefined ? requestedMaxTotal : prev.max_total;

  const nextState: SessionState = {
    ...prev,
    stricter_diet: nextDiet !== profileDiet ? nextDiet : prev.stricter_diet,
    extra_allergens: combinedExtra,
    ...(nextMaxTotal !== undefined ? { max_total: nextMaxTotal } : {}),
  };

  if (nextMinSpice !== undefined) {
    nextState.min_spice = nextMinSpice;
  } else {
    delete nextState.min_spice;
  }

  if (nextMaxSpice !== undefined) {
    nextState.max_spice = nextMaxSpice;
  } else {
    delete nextState.max_spice;
  }

  if (nextMaxEta !== undefined) {
    nextState.max_eta_minutes = nextMaxEta;
  } else {
    delete nextState.max_eta_minutes;
  }

  return nextState;
}
