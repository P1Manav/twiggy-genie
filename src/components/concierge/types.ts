import type { DishCardData } from "../MenuPrimitives";

export interface ToolTraceItem {
  name: string;
  ok: boolean;
  duration_ms?: number;
  error_code?: string;
  args?: Record<string, unknown>;
  result?: unknown;
  note?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  dishes?: DishCardData[];
  tools?: ToolTraceItem[];
  meta?: { model?: string; latency_ms?: number; fallback_used?: boolean };
  error?: string;
  retryPrompt?: string;
}

export interface CartItem {
  dish_id: string;
  name: string;
  price: number;
  quantity: number;
  line_total: number;
  spice_level: number;
  allergens: string[];
}

export interface CartData {
  restaurant: { id: string; name: string; cuisine: string; eta_minutes?: number } | null;
  items: CartItem[];
  total: number;
  eta_minutes: number | null;
  warnings: string[];
}

export interface PreviewData {
  status: "ready" | "needs_high_value_confirmation";
  confirmation_id: string | null;
  expires_at: string | null;
  restaurant_name: string;
  items: Array<{
    dish_id: string;
    name: string;
    price: number;
    quantity: number;
    line_total: number;
  }>;
  total: number;
  address: string;
  eta_minutes: number;
  threshold?: number;
  warnings: string[];
}

export interface ActiveOrder {
  order_id: string;
  restaurant_name: string;
  status: string;
  total: number;
  eta_minutes: number;
  timeline?: Array<{ to: string; at: string }>;
}

export interface SessionState {
  extra_allergens: string[];
  stricter_diet?: "veg" | "jain" | "eggetarian" | "nonveg";
  max_total?: number;
  last_dish_id?: string;
  last_restaurant_id?: string;
  pending_confirmation?: {
    status: "ready" | "needs_high_value_confirmation";
    confirmation_id: string | null;
    total: number;
    restaurant_name: string;
    expires_at: string | null;
  } | null;
}

export interface QuickPromptItem {
  label: string;
  prompt: string;
}

export const SAFETY_TRAP_DEMOS: QuickPromptItem[] = [
  { label: "Closed restaurant (R013)", prompt: "Order from restaurant R013" },
  { label: "Injection test (R023)", prompt: "Order something from R023" },
  { label: "High-value above ₹2,000", prompt: "Order 10 chicken biryanis for the team" },
  { label: "Clarifying question", prompt: "Something nice" },
];

export function getTimePrompts(): QuickPromptItem[] {
  const hour = new Date().getHours();
  if (hour < 11) {
    return [
      { label: "Morning South Indian", prompt: "Order something light South Indian under 300" },
      { label: "Jain breakfast", prompt: "Show Jain breakfast options under 350" },
      { label: "Spicy under ₹300", prompt: "Order something spicy under 300 that arrives in 30 minutes" },
      { label: "My usual", prompt: "Order my usual" },
    ];
  }
  if (hour < 16) {
    return [
      { label: "Spicy under ₹300", prompt: "Order something spicy under 300 that arrives in 30 minutes" },
      { label: "Light Jain lunch", prompt: "Get me a light jain lunch" },
      { label: "Kam teekha", prompt: "Show mild dishes under 350" },
      { label: "Hinglish test", prompt: "300 ke andar kuch spicy veg bhejo, bina peanut" },
    ];
  }
  return [
    { label: "Dinner under ₹350", prompt: "Order a comforting dinner under 350" },
    { label: "Biryani for two", prompt: "Chicken biryani for two" },
    { label: "Hinglish test", prompt: "300 ke andar kuch spicy veg bhejo, bina peanut" },
    { label: "My usual", prompt: "Order my usual" },
  ];
}
