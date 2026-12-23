"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  History,
  Mic,
  MicOff,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Terminal,
} from "lucide-react";
import { AppHeader } from "./AppHeader";
import {
  DishCard,
  RouteTracker,
  SpiceMeter,
  VegMark,
  type DishCardData,
} from "./MenuPrimitives";

interface ToolTraceItem {
  name: string;
  ok: boolean;
  duration_ms?: number;
  error_code?: string;
  args?: Record<string, unknown>;
  result?: unknown;
  note?: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  dishes?: DishCardData[];
  tools?: ToolTraceItem[];
  meta?: { model?: string; latency_ms?: number; fallback_used?: boolean };
  error?: string;
}

interface CartItem {
  dish_id: string;
  name: string;
  price: number;
  quantity: number;
  line_total: number;
  spice_level: number;
  allergens: string[];
}

interface CartData {
  restaurant: { id: string; name: string; cuisine: string; eta_minutes?: number } | null;
  items: CartItem[];
  total: number;
  eta_minutes: number | null;
  warnings: string[];
}

interface PreviewData {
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

interface ActiveOrder {
  order_id: string;
  restaurant_name: string;
  status: string;
  total: number;
  eta_minutes: number;
  timeline?: Array<{ to: string; at: string }>;
}

interface SessionState {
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

type SpeechRecognitionCtor = new () => {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getTimePrompts(): Array<{ label: string; prompt: string }> {
  const hour = new Date().getHours();
  if (hour < 11) {
    return [
      { label: "Morning South Indian", prompt: "Order something light South Indian under 300" },
      { label: "Jain breakfast", prompt: "Show Jain breakfast options under 350" },
      { label: "Spice it up", prompt: "Order something spicy under 300 that arrives in 30 minutes" },
      { label: "My usual", prompt: "Order my usual" },
    ];
  }
  if (hour < 16) {
    return [
      { label: "Spicy under ₹300", prompt: "Order something spicy under 300 that arrives in 30 minutes" },
      { label: "Light Jain lunch", prompt: "Get me a light jain lunch" },
      { label: "Kam teekha", prompt: "Show mild dishes under 350" },
      { label: "My usual", prompt: "Order my usual" },
    ];
  }
  if (hour < 19) {
    return [
      { label: "Evening street food", prompt: "Show Street Food options under 250" },
      { label: "Sweet under ₹200", prompt: "Show desserts under 200" },
      { label: "Track latest order", prompt: "Track my order" },
      { label: "My usual", prompt: "Order my usual" },
    ];
  }
  return [
    { label: "Dinner under ₹350", prompt: "Order a comforting dinner under 350" },
    { label: "Biryani for two", prompt: "Chicken biryani for two" },
    { label: "Mild Jain dinner", prompt: "Show mild jain dishes under 350" },
    { label: "My usual", prompt: "Order my usual" },
  ];
}

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Illustrative signed-out product moment using exact menu fields & palette.
function LandingPreviewMoment() {
  return (
    <div className="animate-rise relative space-y-3 rounded-2xl border border-line bg-surface p-5 shadow-[0_8px_24px_rgba(31,27,22,0.06)]">
      <div className="flex items-center justify-between border-b border-line pb-3">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-ok" />
          <span className="text-[13px] font-medium text-ink">
            Guardrails active
          </span>
        </div>
        <span className="font-mono text-[11px] text-ink-muted">
          Bengaluru · veg · no peanut
        </span>
      </div>

      {/* Request bubble */}
      <div className="flex justify-end">
        <p className="max-w-[85%] rounded-xl bg-ink px-3.5 py-2 text-[13px] text-paper">
          Spicy veg under ₹300, arriving in 30 min
        </p>
      </div>

      {/* Printed menu dish card moment */}
      <div className="rounded-xl border border-line bg-paper p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <VegMark type="veg" />
              <span className="font-mono text-[11px] text-ink-muted">D0008</span>
            </div>
            <p className="text-[14px] font-medium text-ink">
              Mysore Masala Dosa (Regular)
            </p>
            <p className="text-[12px] text-ink-secondary">
              South Indian · 4.6 rating · peanut free
            </p>
          </div>
          <span className="font-mono text-[15px] font-medium text-ink tabular-nums">
            ₹272
          </span>
        </div>
        <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5 text-[11px] text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            Spice <SpiceMeter level={4} />
          </span>
          <span className="font-mono tabular-nums">19 min ETA</span>
        </div>
      </div>

      {/* Signature route line preview */}
      <div className="rounded-xl border border-line bg-paper p-3.5">
        <div className="flex items-center justify-between text-[12px]">
          <span className="font-medium text-ink">Preview bound to cart</span>
          <span className="font-mono text-[11px] text-accent">10 min TTL</span>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-accent" />
          <div className="h-[2px] flex-1 bg-line">
            <div className="h-full w-2/3 bg-accent" />
          </div>
          <span className="h-2 w-2 rounded-full border border-accent bg-surface" />
        </div>
        <div className="mt-1.5 flex justify-between font-mono text-[10px] text-ink-muted">
          <span>PREVIEWED</span>
          <span>AWAITING YES</span>
          <span>DELIVERED</span>
        </div>
      </div>
    </div>
  );
}

export function GenieApp() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [profileSummary, setProfileSummary] = useState<string>("");
  const [cart, setCart] = useState<CartData | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [activeOrder, setActiveOrder] = useState<ActiveOrder | null>(null);
  const [sessionId] = useState(() => makeId());
  const [agentState, setAgentState] = useState<SessionState>({ extra_allergens: [] });
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [quickPrompts, setQuickPrompts] = useState<Array<{ label: string; prompt: string }>>([]);
  const [cartError, setCartError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<InstanceType<SpeechRecognitionCtor> | null>(null);

  useEffect(() => {
    setQuickPrompts(getTimePrompts());
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    if (w.SpeechRecognition || w.webkitSpeechRecognition) {
      setSpeechSupported(true);
    }
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, preview, activeOrder, statusLine]);

  useEffect(() => {
    let active = true;
    Promise.all([fetch("/api/profile"), fetch("/api/cart")])
      .then(async ([pRes, cRes]) => {
        if (!active) return;
        if (pRes.status === 401) {
          setAuthed(false);
          return;
        }
        if (pRes.ok) {
          const p = await pRes.json();
          setAuthed(true);
          const pr = p.profile;
          const al = pr.allergens?.length ? ` · no ${pr.allergens.join(", ")}` : "";
          setProfileSummary(`${pr.city} · ${pr.diet}${al} · ₹${pr.default_budget}`);
        }
        if (cRes.ok) {
          setCart(await cRes.json());
        }
      })
      .catch(() => {
        if (active) setAuthed(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // G3: Live order tracking over SSE
  useEffect(() => {
    const id = activeOrder?.order_id;
    if (!id) return;
    if (activeOrder.status === "DELIVERED" || activeOrder.status === "CANCELLED") return;

    const es = new EventSource(`/api/orders/${encodeURIComponent(id)}/stream`);
    es.addEventListener("order", (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as ActiveOrder;
        setActiveOrder(data);
      } catch {
        // ignore parse error
      }
    });
    es.addEventListener("done", () => es.close());
    return () => es.close();
  }, [activeOrder?.order_id, activeOrder?.status]);

  async function refreshCart() {
    const res = await fetch("/api/cart");
    if (res.ok) setCart(await res.json());
  }

  function toggleVoice() {
    if (!speechSupported) return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }

  async function streamChat(payload: Record<string, unknown>, userBubble?: string) {
    setBusy(true);
    setStatusLine("Thinking");
    setCartError(null);
    const assistantId = makeId();

    setMessages((prev) => [
      ...prev,
      ...(userBubble ? [{ id: makeId(), role: "user" as const, content: userBubble }] : []),
      { id: assistantId, role: "assistant" as const, content: "", tools: [], dishes: [] },
    ]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: sessionId,
          state: agentState,
          ...payload,
        }),
      });

      if (res.status === 401) {
        setAuthed(false);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, error: "Sign in to chat with Twiggy Genie." }
              : m,
          ),
        );
        return;
      }

      if (!res.body) throw new Error("Empty response stream.");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line) as { type: string; data: unknown };

          if (ev.type === "status") {
            setStatusLine(String(ev.data ?? "Working"));
          } else if (ev.type === "text") {
            setStatusLine(null);
            const chunk = String(ev.data ?? "");
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + chunk } : m,
              ),
            );
          } else if (ev.type === "dishes") {
            const list = ev.data as DishCardData[];
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, dishes: list } : m,
              ),
            );
          } else if (ev.type === "tool") {
            const item = ev.data as ToolTraceItem;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, tools: [...(m.tools ?? []), item] }
                  : m,
              ),
            );
          } else if (ev.type === "cart") {
            setCart(ev.data as CartData);
          } else if (ev.type === "preview") {
            const p = ev.data as PreviewData;
            setPreview(p);
            setAgentState((prev) => ({
              ...prev,
              pending_confirmation: {
                status: p.status,
                confirmation_id: p.confirmation_id,
                total: p.total,
                restaurant_name: p.restaurant_name,
                expires_at: p.expires_at,
              },
            }));
          } else if (ev.type === "order") {
            const o = ev.data as ActiveOrder;
            setActiveOrder(o);
            setPreview(null);
            setAgentState((prev) => ({ ...prev, pending_confirmation: null }));
          } else if (ev.type === "meta") {
            const meta = ev.data as {
              model?: string;
              latency_ms?: number;
              fallback_used?: boolean;
              state?: SessionState;
            };
            if (meta.state) setAgentState(meta.state);
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, meta } : m)),
            );
          } else if (ev.type === "error") {
            const err = ev.data as { message?: string };
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, error: err.message ?? "Something went wrong." }
                  : m,
              ),
            );
          }
        }
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                error: err instanceof Error ? err.message : "Network error.",
              }
            : m,
        ),
      );
    } finally {
      setBusy(false);
      setStatusLine(null);
    }
  }

  async function onSend(text?: string) {
    const content = (text ?? input).trim();
    if (!content || busy) return;
    setInput("");
    const history = [
      ...messages
        .filter((m) => !m.error && m.content.trim().length > 0)
        .map((m) => ({ role: m.role, content: m.content })),
      { role: "user" as const, content },
    ];
    await streamChat({ messages: history }, content);
  }

  async function addDishDirect(dish: DishCardData, replaceCart = false) {
    setCartError(null);
    const existing = cart?.items.find((i) => i.dish_id === dish.id);
    const nextQty = (existing?.quantity ?? 0) + 1;
    const res = await fetch("/api/cart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dish_id: dish.id,
        quantity: nextQty,
        replace_cart: replaceCart,
      }),
    });
    if (res.ok) {
      const updated = (await res.json()) as CartData;
      setCart(updated);
      setPreview(null);
      setAgentState((prev) => ({
        ...prev,
        last_dish_id: dish.id,
        last_restaurant_id: dish.restaurant_id,
        pending_confirmation: null,
      }));
      return;
    }
    const err = await res.json().catch(() => null);
    if (err?.error?.code === "DIFFERENT_RESTAURANT" && !replaceCart) {
      const ok = window.confirm(
        "Your cart holds dishes from another restaurant. Replace your cart and switch?",
      );
      if (ok) await addDishDirect(dish, true);
      return;
    }
    setCartError(err?.error?.message ?? "Could not add dish.");
  }

  async function updateCartItem(dishId: string, quantity: number) {
    setCartError(null);
    const res = await fetch("/api/cart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dish_id: dishId, quantity: Math.max(0, quantity) }),
    });
    if (res.ok) {
      setCart(await res.json());
      setPreview(null);
      setAgentState((prev) => ({ ...prev, pending_confirmation: null }));
    } else {
      const err = await res.json().catch(() => null);
      setCartError(err?.error?.message ?? "Could not update cart.");
    }
  }

  async function manualPreview() {
    setCartError(null);
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "preview", max_total: agentState.max_total }),
    });
    if (res.ok) {
      const p = (await res.json()) as PreviewData;
      setPreview(p);
      setAgentState((prev) => ({
        ...prev,
        pending_confirmation: {
          status: p.status,
          confirmation_id: p.confirmation_id,
          total: p.total,
          restaurant_name: p.restaurant_name,
          expires_at: p.expires_at,
        },
      }));
    } else {
      const err = await res.json().catch(() => null);
      setCartError(err?.error?.message ?? "Could not preview order.");
    }
  }

  const mcpUrl = "https://twiggy-genie-psi-gray.vercel.app/mcp";

  function copyMcpUrl() {
    void navigator.clipboard.writeText(mcpUrl).then(() => {
      setCopiedMcp(true);
      setTimeout(() => setCopiedMcp(false), 1800);
    });
  }

  // Signed-out editorial landing view (asymmetric split, calm rice-paper space, real product moment)
  if (authed === false) {
    return (
      <div className="min-h-screen bg-paper text-ink">
        <AppHeader authed={false} />
        <main className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-16 lg:min-h-[calc(100vh-56px)] lg:grid-cols-12 lg:py-12">
          <div className="animate-rise space-y-6 lg:col-span-6">
            <h1 className="font-serif text-[44px] leading-[1.04] tracking-[-0.02em] text-ink sm:text-[64px]">
              Order safely, in plain words
            </h1>
            <p className="max-w-lg text-[16px] leading-[1.6] text-ink-secondary">
              Describe what you want to eat from Twiggy or any MCP client. Diet,
              allergen, budget, and confirmation checks run in server code on
              every step before anything is placed.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href="/login"
                className="inline-flex h-11 items-center rounded-xl bg-accent px-5 text-[14px] font-medium text-paper transition-colors hover:bg-accent-hover"
              >
                Sign in to order
              </Link>
              <Link
                href="/settings"
                className="inline-flex h-11 items-center rounded-xl border border-line-strong bg-surface px-5 text-[14px] font-medium text-ink transition-colors hover:bg-raised"
              >
                Connect MCP client
              </Link>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 border-t border-line pt-6 font-mono text-[12px] text-ink-muted tabular-nums">
              <span>6 Indian cities</span>
              <span>120 restaurants</span>
              <span>3,000 dishes</span>
              <span>8 MCP tools</span>
            </div>
          </div>

          <div className="lg:col-span-6">
            <LandingPreviewMoment />
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <AppHeader authed={authed} profileSummary={profileSummary} />

      <main className="mx-auto grid w-full max-w-[1440px] flex-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-12">
        {/* Conversation column */}
        <section className="flex min-h-[calc(100vh-120px)] flex-col overflow-hidden rounded-2xl border border-line bg-surface lg:col-span-8">
          <div className="flex-1 space-y-6 overflow-y-auto p-5 sm:p-6">
            {messages.length === 0 && (
              <div className="mx-auto flex max-w-xl flex-col items-start justify-center py-12 sm:py-16">
                <h1 className="font-serif text-[38px] leading-[1.08] tracking-[-0.02em] text-ink sm:text-[46px]">
                  What are you in the mood for
                </h1>
                <p className="mt-3 text-[15px] leading-[1.55] text-ink-secondary">
                  Ask in English or Hinglish. Your diet, allergens, city, and
                  budget guardrails apply automatically on every search, edit,
                  and checkout.
                </p>

                <div className="mt-8 grid w-full gap-2 sm:grid-cols-2">
                  {quickPrompts.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => void onSend(item.prompt)}
                      className="flex flex-col items-start rounded-xl border border-line bg-paper p-3.5 text-left transition-colors hover:border-line-strong hover:bg-raised/60"
                    >
                      <span className="text-[13px] font-medium text-ink">
                        {item.label}
                      </span>
                      <span className="mt-0.5 line-clamp-1 text-[12px] text-ink-muted">
                        {item.prompt}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`animate-rise flex flex-col ${
                  m.role === "user" ? "items-end" : "items-start"
                }`}
              >
                {m.role === "user" ? (
                  <div className="max-w-[80%] rounded-2xl bg-ink px-4 py-2.5 text-[14px] leading-relaxed text-paper">
                    {m.content}
                  </div>
                ) : (
                  <div className="w-full max-w-[92%] space-y-3">
                    {(m.content || m.error) && (
                      <div className="text-[14px] leading-[1.6] text-ink whitespace-pre-wrap">
                        {m.content}
                        {m.error && (
                          <div className="mt-1 flex items-start gap-2 rounded-xl border border-danger/20 bg-danger-soft px-3.5 py-2.5 text-[13px] text-danger">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.6} />
                            <span>{m.error}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Real interactive dish cards from verified MCP tool results */}
                    {m.dishes && m.dishes.length > 0 && (
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        {m.dishes.map((d) => (
                          <DishCard
                            key={d.id}
                            dish={d}
                            busy={busy}
                            onAdd={(selected) => void addDishDirect(selected)}
                          />
                        ))}
                      </div>
                    )}

                    {/* Quiet collapsible tool trace */}
                    {m.tools && m.tools.length > 0 && (
                      <details className="group rounded-lg border border-line bg-paper px-3 py-2 text-[12px] text-ink-secondary">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 select-none">
                          <span className="inline-flex items-center gap-2 font-mono text-[11px] text-ink-muted">
                            <Terminal className="h-3.5 w-3.5" strokeWidth={1.6} />
                            <span>
                              {m.tools.length} tool {m.tools.length === 1 ? "call" : "calls"}
                              {m.meta?.model ? ` · ${m.meta.model}` : ""}
                              {m.meta?.latency_ms ? ` · ${m.meta.latency_ms}ms` : ""}
                            </span>
                          </span>
                          <ChevronDown
                            className="h-3.5 w-3.5 text-ink-muted transition-transform group-open:rotate-180"
                            strokeWidth={1.6}
                          />
                        </summary>
                        <ul className="mt-2.5 space-y-2 border-t border-line pt-2.5">
                          {m.tools.map((t, i) => (
                            <li key={i} className="space-y-0.5 font-mono text-[11px]">
                              <div className="flex items-center gap-2">
                                <span
                                  className={
                                    t.ok
                                      ? "font-medium text-ok"
                                      : "font-medium text-danger"
                                  }
                                >
                                  {t.ok ? "OK" : t.error_code ?? "ERR"}
                                </span>
                                <span className="font-medium text-ink">{t.name}</span>
                                {t.duration_ms !== undefined && (
                                  <span className="text-ink-muted tabular-nums">
                                    {t.duration_ms}ms
                                  </span>
                                )}
                              </div>
                              {t.args && (
                                <p className="truncate text-ink-muted">
                                  {JSON.stringify(t.args)}
                                </p>
                              )}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                )}
              </div>
            ))}

            {busy && statusLine && (
              <div className="inline-flex items-center gap-2 font-mono text-[12px] text-ink-muted">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" strokeWidth={1.6} />
                <span>{statusLine}</span>
              </div>
            )}

            {/* Printed-receipt Confirmation Card (human-in-the-loop gate) */}
            {preview && (
              <div className="animate-rise rounded-2xl border border-warn/30 bg-warn-soft p-5 text-[14px]">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-[15px] font-medium text-ink">
                      {preview.status === "needs_high_value_confirmation"
                        ? `Confirm high-value total above ₹${preview.threshold ?? 2000}`
                        : "Confirm your order"}
                    </p>
                    <p className="mt-0.5 text-[12px] text-ink-secondary">
                      {preview.restaurant_name} · {preview.eta_minutes} min ETA ·{" "}
                      {preview.address}
                    </p>
                  </div>
                  {preview.confirmation_id && (
                    <span className="font-mono text-[11px] text-warn">
                      10 min TTL
                    </span>
                  )}
                </div>

                <ul className="mt-4 space-y-1.5 border-t border-warn/20 pt-3 text-[13px]">
                  {preview.items.map((item) => (
                    <li key={item.dish_id} className="flex justify-between gap-4">
                      <span className="text-ink">
                        <span className="font-mono text-ink-secondary tabular-nums">
                          {item.quantity}×
                        </span>{" "}
                        {item.name}
                      </span>
                      <span className="font-mono font-medium text-ink tabular-nums">
                        ₹{item.line_total}
                      </span>
                    </li>
                  ))}
                  <li className="flex justify-between border-t border-warn/20 pt-2 text-[15px] font-medium">
                    <span>Total</span>
                    <span className="font-mono tabular-nums">₹{preview.total}</span>
                  </li>
                </ul>

                {preview.warnings.length > 0 && (
                  <ul className="mt-3 space-y-1 border-t border-warn/20 pt-2.5 text-[12px] text-warn">
                    {preview.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                )}

                <div className="mt-4 flex flex-wrap gap-2">
                  {preview.status === "needs_high_value_confirmation" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void streamChat({ action: "acknowledge_high_value" })
                      }
                      className="h-9 rounded-lg bg-ink px-4 text-[13px] font-medium text-paper transition-colors hover:bg-ink/90 disabled:opacity-50"
                    >
                      Acknowledge ₹{preview.total}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || !preview.confirmation_id}
                      onClick={() =>
                        void streamChat({
                          action: "confirm_order",
                          confirmation_id: preview.confirmation_id,
                        })
                      }
                      className="h-9 rounded-lg bg-accent px-4 text-[13px] font-medium text-paper transition-colors hover:bg-accent-hover disabled:opacity-50"
                    >
                      Place order · ₹{preview.total}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreview(null)}
                    className="h-9 rounded-lg border border-line-strong bg-surface px-4 text-[13px] font-medium text-ink transition-colors hover:bg-raised"
                  >
                    Edit cart
                  </button>
                </div>
              </div>
            )}

            {/* Signature live route-line order tracker */}
            {activeOrder && (
              <RouteTracker
                orderId={activeOrder.order_id}
                restaurantName={activeOrder.restaurant_name}
                status={activeOrder.status}
                total={activeOrder.total}
                etaMinutes={activeOrder.eta_minutes}
                timeline={activeOrder.timeline}
                onCancel={() =>
                  void streamChat({
                    action: "cancel",
                    order_id: activeOrder.order_id,
                  })
                }
              />
            )}

            <div ref={endRef} />
          </div>

          {/* Sticky Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void onSend();
            }}
            className="border-t border-line bg-surface p-3 sm:p-4"
          >
            <div className="flex items-center gap-2 rounded-xl border border-line-strong bg-paper px-2 py-1.5 focus-within:border-ink">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={busy}
                placeholder="Ask in English or Hinglish"
                className="flex-1 bg-transparent px-2 py-1.5 text-[14px] text-ink placeholder:text-ink-muted focus:outline-none disabled:opacity-60"
              />
              {speechSupported && (
                <button
                  type="button"
                  onClick={toggleVoice}
                  aria-label={listening ? "Stop voice input" : "Start voice input"}
                  className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                    listening
                      ? "bg-accent text-paper"
                      : "text-ink-secondary hover:bg-raised hover:text-ink"
                  }`}
                >
                  {listening ? (
                    <MicOff className="h-4 w-4" strokeWidth={1.6} />
                  ) : (
                    <Mic className="h-4 w-4" strokeWidth={1.6} />
                  )}
                </button>
              )}
              <button
                type="submit"
                disabled={busy || !input.trim()}
                aria-label="Send message"
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-paper transition-colors hover:bg-accent disabled:opacity-40"
              >
                <ArrowUp className="h-4 w-4" strokeWidth={1.8} />
              </button>
            </div>
            <div className="mt-2 flex items-center justify-between px-1 text-[11px] text-ink-muted">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3 w-3 text-ok" strokeWidth={1.7} />
                Guardrails enforced in server code
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onSend("Order my usual")}
                className="inline-flex items-center gap-1 font-medium text-ink-secondary transition-colors hover:text-ink disabled:opacity-50"
              >
                <History className="h-3 w-3" strokeWidth={1.6} />
                Repeat usual
              </button>
            </div>
          </form>
        </section>

        {/* Cart & MCP Rail */}
        <aside className="space-y-4 lg:col-span-4">
          <div className="rounded-2xl border border-line bg-surface p-5">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h2 className="inline-flex items-center gap-2 text-[14px] font-medium text-ink">
                <ShoppingBag className="h-4 w-4 text-ink-muted" strokeWidth={1.6} />
                Your bill
              </h2>
              {authed && (
                <button
                  type="button"
                  onClick={() => void refreshCart()}
                  className="inline-flex items-center gap-1 text-[12px] text-ink-muted transition-colors hover:text-ink"
                >
                  <RefreshCw className="h-3 w-3" strokeWidth={1.6} />
                  Refresh
                </button>
              )}
            </div>

            {cartError && (
              <p className="mt-3 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-[12px] text-danger">
                {cartError}
              </p>
            )}

            {!cart || cart.items.length === 0 ? (
              <p className="py-10 text-center text-[13px] text-ink-muted">
                Nothing added yet. Pick a dish from chat to start your order.
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                {cart.restaurant && (
                  <div>
                    <p className="text-[14px] font-medium text-ink">
                      {cart.restaurant.name}
                    </p>
                    <p className="text-[12px] text-ink-muted">
                      {cart.restaurant.cuisine}
                    </p>
                  </div>
                )}

                <ul className="divide-y divide-line">
                  {cart.items.map((item) => (
                    <li
                      key={item.dish_id}
                      className="flex items-center justify-between gap-2 py-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-ink">
                          {item.name}
                        </p>
                        <p className="font-mono text-[11px] text-ink-muted tabular-nums">
                          ₹{item.price} · {item.dish_id}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            void updateCartItem(item.dish_id, item.quantity - 1)
                          }
                          aria-label={`Decrease quantity of ${item.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-line-strong text-ink transition-colors hover:bg-raised"
                        >
                          <Minus className="h-3 w-3" strokeWidth={1.8} />
                        </button>
                        <span className="w-6 text-center font-mono text-[13px] font-medium tabular-nums">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void updateCartItem(item.dish_id, item.quantity + 1)
                          }
                          aria-label={`Increase quantity of ${item.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-line-strong text-ink transition-colors hover:bg-raised"
                        >
                          <Plus className="h-3 w-3" strokeWidth={1.8} />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>

                <div className="space-y-1 border-t border-line pt-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[13px] text-ink-secondary">Total</span>
                    <span className="font-mono text-[22px] font-medium text-ink tabular-nums">
                      ₹{cart.total}
                    </span>
                  </div>
                  {cart.eta_minutes !== null && (
                    <p className="font-mono text-[11px] text-ink-muted tabular-nums">
                      Estimated arrival: {cart.eta_minutes} min · no tax or fee
                    </p>
                  )}
                </div>

                {cart.warnings.length > 0 && (
                  <ul className="space-y-1 rounded-lg border border-warn/25 bg-warn-soft p-3 text-[12px] text-warn">
                    {cart.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void manualPreview()}
                  className="h-10 w-full rounded-xl bg-accent px-4 text-[13px] font-medium text-paper transition-colors hover:bg-accent-hover disabled:opacity-50"
                >
                  Review and checkout
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-line bg-surface p-5">
            <div className="flex items-center justify-between">
              <p className="text-[13px] font-medium text-ink">Remote MCP endpoint</p>
              <button
                type="button"
                onClick={copyMcpUrl}
                className="inline-flex items-center gap-1 text-[12px] text-ink-secondary transition-colors hover:text-ink"
              >
                {copiedMcp ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-ok" strokeWidth={1.8} />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />
                    Copy
                  </>
                )}
              </button>
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-ink-secondary">
              Use with Claude Desktop, Cursor, or MCP Inspector using a bearer
              token from{" "}
              <Link href="/settings" className="underline underline-offset-2 hover:text-ink">
                Settings
              </Link>
              .
            </p>
            <code className="mt-3 block break-all rounded-lg border border-line bg-paper px-3 py-2 font-mono text-[11px] text-ink">
              {mcpUrl}
            </code>
          </div>
        </aside>
      </main>
    </div>
  );
}
