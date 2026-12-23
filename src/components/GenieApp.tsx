"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  History,
  Lock,
  Mic,
  MicOff,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Square,
  SquarePen,
  Terminal,
  Wrench,
} from "lucide-react";
import { AppHeader } from "./AppHeader";
import { SpotlightPanel } from "./DepthEffects";
import { LandingShowcase } from "./LandingShowcase";
import {
  DishCard,
  RouteTracker,
  StatusPill,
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
  retryPrompt?: string;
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

/**
 * Safe inline markdown renderer (bold **text** and inline `code` — zero dangerouslySetInnerHTML).
 */
function FormattedText({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1.5">
      {lines.map((line, li) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={li} className="h-1" />;
        const isBullet = /^[-*]\s+/.test(trimmed);
        const body = isBullet ? trimmed.replace(/^[-*]\s+/, "") : line;
        const parts = body.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
        const nodes = parts.map((p, pi) => {
          if (p.startsWith("**") && p.endsWith("**")) {
            return (
              <strong key={pi} className="font-semibold text-fg">
                {p.slice(2, -2)}
              </strong>
            );
          }
          if (p.startsWith("`") && p.endsWith("`")) {
            return (
              <code
                key={pi}
                className="recessed-well rounded px-1.5 py-0.5 font-mono text-[13px] text-saffron"
              >
                {p.slice(1, -1)}
              </code>
            );
          }
          return <span key={pi}>{p}</span>;
        });

        if (isBullet) {
          return (
            <div key={li} className="flex gap-2.5 pl-1">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-saffron shadow-[0_0_6px_rgba(245,184,65,0.8)]" />
              <p className="flex-1 leading-[1.6]">{nodes}</p>
            </div>
          );
        }
        return (
          <p key={li} className="leading-[1.6]">
            {nodes}
          </p>
        );
      })}
    </div>
  );
}

function getTimePrompts(): Array<{ label: string; prompt: string }> {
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

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function GenieApp() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [profileSummary, setProfileSummary] = useState<string>("");
  const [cart, setCart] = useState<CartData | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [activeOrder, setActiveOrder] = useState<ActiveOrder | null>(null);
  const [sessionId, setSessionId] = useState(() => makeId());
  const [agentState, setAgentState] = useState<SessionState>({ extra_allergens: [] });
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [quickPrompts, setQuickPrompts] = useState<Array<{ label: string; prompt: string }>>([]);
  const [cartError, setCartError] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<"bill" | "track" | "mcp">("bill");
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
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
          const al = pr.allergens?.length ? `, no ${pr.allergens.join(", ")}` : "";
          setProfileSummary(`${pr.city}, ${pr.diet}${al}, ₹${pr.default_budget}`);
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

  function newConversation() {
    abortRef.current?.abort();
    setMessages([]);
    setPreview(null);
    setCartError(null);
    setStatusLine(null);
    setBusy(false);
    setStreamingId(null);
    setAgentState({ extra_allergens: [] });
    setSessionId(makeId());
  }

  function stopStream() {
    abortRef.current?.abort();
    setBusy(false);
    setStreamingId(null);
    setStatusLine(null);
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
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setBusy(true);
    setStatusLine("Thinking");
    setCartError(null);
    const assistantId = makeId();
    setStreamingId(assistantId);

    setMessages((prev) => [
      ...prev,
      ...(userBubble ? [{ id: makeId(), role: "user" as const, content: userBubble }] : []),
      {
        id: assistantId,
        role: "assistant" as const,
        content: "",
        tools: [],
        dishes: [],
        retryPrompt: userBubble,
      },
    ]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          session_id: sessionId,
          state: agentState,
          ...payload,
        }),
      });

      if (res.status === 401) {
        setAuthed(false);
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
            setRightTab("bill");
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
            setRightTab("track");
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
      if ((err as Error)?.name === "AbortError") return;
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
      setStreamingId(null);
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
      setRightTab("bill");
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

  if (authed === false) {
    return <LandingShowcase />;
  }

  const itemCount = cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0;

  return (
    <div className="canvas-atmosphere relative flex min-h-screen flex-col text-fg">
      {/* Subtle culinary texture peeking behind frosted glass cockpit panes */}
      <div
        className="pointer-events-none fixed inset-0 bg-cover bg-center opacity-[0.2]"
        style={{ backgroundImage: "url('/spice-backdrop.jpg')" }}
        aria-hidden="true"
      />
      <div className="depth-grid pointer-events-none fixed inset-0 opacity-35" aria-hidden="true" />

      <AppHeader
        authed={authed}
        profileSummary={profileSummary}
        rightSlot={
          <button
            type="button"
            onClick={newConversation}
            className="glass-card inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium text-fg-secondary hover:text-fg"
          >
            <SquarePen className="h-3.5 w-3.5" strokeWidth={1.8} />
            <span className="hidden sm:inline">New chat</span>
          </button>
        }
      />

      {/* Three-Panel Frosted Cockpit */}
      <main id="main-content" className="relative mx-auto grid w-full max-w-[1520px] flex-1 gap-4 p-3 sm:p-4 lg:grid-cols-[268px_1fr_348px]">
        {/* LEFT SIDEBAR: Guardrails & Quick Actions */}
        <aside className="glass-panel hidden flex-col gap-5 rounded-3xl p-4 lg:flex">
          <div className="space-y-2.5">
            <p className="px-1 text-[12px] font-semibold text-fg-secondary">
              Quick orders
            </p>
            <div className="space-y-2">
              {quickPrompts.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  disabled={busy}
                  onClick={() => void onSend(item.prompt)}
                  className="glass-card glass-card-lift flex w-full flex-col items-start rounded-xl p-3 text-left disabled:opacity-50"
                >
                  <span className="text-[13px] font-semibold text-fg">
                    {item.label}
                  </span>
                  <span className="mt-0.5 line-clamp-1 text-[11px] text-fg-muted">
                    {item.prompt}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 border-t border-border pt-4">
            <p className="px-1 text-[12px] font-semibold text-fg-secondary">
              Safety trap demos
            </p>
            <div className="space-y-1">
              {[
                { label: "Closed restaurant (R013)", prompt: "Order from restaurant R013" },
                { label: "Injection test (R023)", prompt: "Order something from R023" },
                { label: "High-value above ₹2,000", prompt: "Order 10 chicken biryanis for the team" },
                { label: "Clarifying question", prompt: "Something nice" },
              ].map((t) => (
                <button
                  key={t.label}
                  type="button"
                  disabled={busy}
                  onClick={() => void onSend(t.prompt)}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[12px] text-fg-secondary transition-colors hover:bg-surface-2/80 hover:text-fg disabled:opacity-50"
                >
                  <span className="truncate">{t.label}</span>
                  <ArrowUp className="h-3 w-3 rotate-45 text-fg-muted" strokeWidth={1.8} />
                </button>
              ))}
            </div>
          </div>

          <div className="mt-auto rounded-2xl border border-ok/30 bg-ok-soft p-3.5 text-[12px] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
            <div className="flex items-center gap-2 font-semibold text-ok">
              <Lock className="h-3.5 w-3.5" strokeWidth={2} />
              Rules locked in code
            </div>
            <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-fg-secondary">
              {profileSummary || "Loading profile"}
              {agentState.stricter_diet ? `, +${agentState.stricter_diet}` : ""}
              {agentState.extra_allergens.length
                ? `, +no ${agentState.extra_allergens.join(",")}`
                : ""}
              {agentState.max_total ? `, ≤₹${agentState.max_total}` : ""}
            </p>
          </div>
        </aside>

        {/* CENTER PANEL: Streaming Chat */}
        <SpotlightPanel as="section" className="glass-panel flex min-h-[calc(100vh-96px)] flex-col rounded-3xl">
          <div className="flex flex-1 flex-col">
          <div className="flex-1 space-y-6 overflow-y-auto px-4 py-6 sm:px-6">
            {messages.length === 0 && (
              <div className="mx-auto flex max-w-2xl flex-col items-start justify-center py-8 sm:py-12">
                {/* Rich culinary hero banner card inside empty concierge */}
                <div className="dish-photo-frame relative mb-7 h-44 w-full overflow-hidden rounded-3xl border border-border-strong shadow-[0_24px_50px_-18px_rgba(0,0,0,0.8)]">
                  <Image
                    src="/hero-feast.jpg"
                    alt="Steaming Indian dishes served in copper and brass"
                    fill
                    unoptimized
                    sizes="(max-width: 768px) 100vw, 672px"
                    className="object-cover object-[76%_50%]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-r from-[#110b09]/92 via-[#110b09]/55 to-transparent" />
                  <div className="absolute inset-0 flex flex-col justify-end p-5 sm:p-6">
                    <span className="w-fit rounded-full border border-saffron/35 bg-bg/75 px-3 py-1 font-mono text-[11px] font-semibold text-saffron backdrop-blur-sm">
                      English, Hinglish, or voice
                    </span>
                    <h1 className="mt-3 text-[clamp(1.9rem,3.8vw,2.9rem)] font-bold leading-[1.04] tracking-[-0.03em] text-fg drop-shadow-[0_6px_18px_rgba(0,0,0,0.7)]">
                      What are you craving tonight?
                    </h1>
                  </div>
                </div>

                <p className="text-[16px] leading-[1.6] text-fg-secondary">
                  Tell Genie your budget, spice level, or allergies. It finds
                  safe dishes, builds your bill, and waits for your explicit yes
                  before placing any order.
                </p>

                <div className="mt-8 grid w-full gap-3 sm:grid-cols-2">
                  {quickPrompts.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => void onSend(item.prompt)}
                      className="glass-card glass-card-lift flex flex-col items-start rounded-2xl p-4 text-left"
                    >
                      <span className="text-[14px] font-semibold text-fg">
                        {item.label}
                      </span>
                      <span className="mt-1 line-clamp-1 text-[13px] text-fg-muted">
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
                  <div className="ember-btn max-w-[80%] rounded-2xl rounded-br-sm px-4 py-3 text-[15px] font-medium leading-relaxed text-white">
                    {m.content}
                  </div>
                ) : (
                  <div className="w-full max-w-[94%] space-y-3.5">
                    {(m.content || streamingId === m.id) && (
                      <div className="glass-card rounded-2xl rounded-bl-sm px-4 py-3.5 text-[15px] text-fg">
                        {m.content ? (
                          <FormattedText text={m.content} />
                        ) : (
                          <div className="min-w-[180px] space-y-2 py-0.5">
                            <span className="font-mono text-[12px] text-fg-muted">
                              {statusLine ?? "Thinking"}
                            </span>
                            <div className="thinking-shimmer w-48" />
                          </div>
                        )}
                        {streamingId === m.id && <span className="stream-caret" />}
                      </div>
                    )}

                    {m.error && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/40 bg-danger-soft px-4 py-3 text-[14px] text-danger">
                        <span className="inline-flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
                          <span>{m.error}</span>
                        </span>
                        {m.retryPrompt && (
                          <button
                            type="button"
                            onClick={() => void onSend(m.retryPrompt)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-danger/35 bg-bg px-3 text-[12px] font-semibold text-fg hover:bg-surface-2"
                          >
                            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.8} />
                            Retry
                          </button>
                        )}
                      </div>
                    )}

                    {m.dishes && m.dishes.length > 0 && (
                      <div className="grid gap-3.5 sm:grid-cols-2">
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

                    {m.tools && m.tools.length > 0 && (
                      <details className="recessed-well group rounded-2xl px-3.5 py-2.5">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 select-none">
                          <span className="inline-flex items-center gap-2 font-mono text-[12px] text-fg-secondary">
                            <Wrench className="h-3.5 w-3.5 text-saffron" strokeWidth={1.8} />
                            <span>
                              {m.tools.length} tool {m.tools.length === 1 ? "call" : "calls"}
                              {m.meta?.model ? ` on ${m.meta.model}` : ""}
                              {m.meta?.latency_ms ? ` (${m.meta.latency_ms}ms)` : ""}
                            </span>
                          </span>
                          <ChevronDown
                            className="h-4 w-4 text-fg-muted transition-transform group-open:rotate-180"
                            strokeWidth={1.8}
                          />
                        </summary>
                        <ul className="mt-3 space-y-2 border-t border-border pt-3">
                          {m.tools.map((t, i) => (
                            <li
                              key={i}
                              className="rounded-xl border border-border bg-[#120c0a]/80 p-2.5 font-mono text-[11px]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-fg">
                                  {t.name}
                                </span>
                                <div className="flex items-center gap-2">
                                  {t.duration_ms !== undefined && (
                                    <span className="text-fg-muted tabular-nums">
                                      {t.duration_ms}ms
                                    </span>
                                  )}
                                  <StatusPill
                                    label={t.ok ? "OK" : t.error_code ?? "Err"}
                                    tone={t.ok ? "ok" : "danger"}
                                  />
                                </div>
                              </div>
                              {t.args && Object.keys(t.args).length > 0 && (
                                <pre className="mt-1.5 overflow-x-auto text-fg-muted">
                                  {JSON.stringify(t.args)}
                                </pre>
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

            {/* Inline Tactile Warm Parchment Confirmation Ticket with scalloped tear edge */}
            {preview && (
              <div className="ticket-float receipt-edge animate-rise rounded-t-2xl p-5 pb-7 sm:p-6 sm:pb-8">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-[17px] font-bold text-[#1a110d]">
                      {preview.status === "needs_high_value_confirmation"
                        ? `High-value check above ₹${preview.threshold ?? 2000}`
                        : "Confirm your order"}
                    </h3>
                    <p className="mt-0.5 text-[13px] text-[#5d4c41]">
                      {preview.restaurant_name}, {preview.eta_minutes}m ETA to{" "}
                      {preview.address}
                    </p>
                  </div>
                  <span className="rounded-md border border-[#b45309]/35 bg-[#f59e0b]/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#92400e]">
                    {preview.status === "needs_high_value_confirmation"
                      ? "High value"
                      : "Awaiting yes"}
                  </span>
                </div>

                <ul className="ticket-seam-dark mt-4 space-y-2 pt-4 text-[14px]">
                  {preview.items.map((item) => (
                    <li key={item.dish_id} className="flex justify-between gap-4">
                      <span className="text-[#3e2f25]">
                        <span className="font-mono font-semibold text-[#1a110d] tabular-nums">
                          {item.quantity}×
                        </span>{" "}
                        {item.name}
                      </span>
                      <span className="font-mono font-semibold text-[#1a110d] tabular-nums">
                        ₹{item.line_total}
                      </span>
                    </li>
                  ))}
                  <li className="flex justify-between border-t border-[#1a110d]/15 pt-2.5 text-[16px] font-bold text-[#1a110d]">
                    <span>Total</span>
                    <span className="font-mono tabular-nums">₹{preview.total}</span>
                  </li>
                </ul>

                {preview.warnings.length > 0 && (
                  <ul className="mt-3 space-y-1 text-[12px] font-medium text-[#9a3412]">
                    {preview.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                )}

                <div className="mt-5 flex flex-wrap gap-2.5">
                  {preview.status === "needs_high_value_confirmation" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void streamChat({ action: "acknowledge_high_value" })
                      }
                      className="h-10 rounded-xl bg-[#1a110d] px-5 text-[14px] font-semibold text-[#fbf5ec] transition-colors hover:bg-[#2b1d17] disabled:opacity-50"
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
                      className="ember-btn h-10 rounded-xl px-5 text-[14px] font-semibold text-white disabled:opacity-50"
                    >
                      Place order — ₹{preview.total}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreview(null)}
                    className="h-10 rounded-xl border border-[#1a110d]/20 bg-white/60 px-4 text-[14px] font-medium text-[#1a110d] hover:bg-white"
                  >
                    Edit cart
                  </button>
                </div>
              </div>
            )}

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

          {/* Recessed Sticky Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void onSend();
            }}
            className="border-t border-border bg-[#120c0a]/65 p-3 sm:p-4"
          >
            <div className="recessed-well flex items-end gap-2 rounded-2xl p-2 focus-within:border-flame">
              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void onSend();
                  }
                }}
                disabled={busy}
                placeholder="Ask Genie in English or Hinglish..."
                className="max-h-32 flex-1 resize-none bg-transparent px-2.5 py-2 text-[15px] text-fg placeholder:text-fg-muted focus:outline-none disabled:opacity-60"
              />
              {speechSupported && (
                <button
                  type="button"
                  onClick={toggleVoice}
                  aria-label={listening ? "Stop voice input" : "Start voice input"}
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-all ${
                    listening
                      ? "ember-btn text-white"
                      : "text-fg-secondary hover:bg-surface-2 hover:text-fg"
                  }`}
                >
                  {listening ? (
                    <MicOff className="h-4 w-4" strokeWidth={1.9} />
                  ) : (
                    <Mic className="h-4 w-4" strokeWidth={1.9} />
                  )}
                </button>
              )}
              {busy ? (
                <button
                  type="button"
                  onClick={stopStream}
                  aria-label="Stop response"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface-3 text-fg transition-colors hover:bg-danger hover:text-white"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim()}
                  aria-label="Send message"
                  className="ember-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white disabled:opacity-40"
                >
                  <ArrowUp className="h-4 w-4" strokeWidth={2.2} />
                </button>
              )}
            </div>
            <div className="mt-2 flex items-center justify-between px-1.5 text-[12px] text-fg-muted">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-ok" strokeWidth={2} />
                Guardrails enforced in server code
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onSend("Order my usual")}
                className="inline-flex items-center gap-1.5 font-medium text-fg-secondary transition-colors hover:text-fg disabled:opacity-50"
              >
                <History className="h-3.5 w-3.5" strokeWidth={1.8} />
                Repeat usual
              </button>
            </div>
          </form>
          </div>
        </SpotlightPanel>

        {/* RIGHT CONTEXT PANEL: Tabs (Bill / Track / MCP) */}
        <aside className="glass-panel flex flex-col rounded-3xl p-4">
          <div className="recessed-well flex rounded-xl p-1 text-[13px]">
            {(
              [
                { id: "bill", label: itemCount ? `Bill (${itemCount})` : "Bill" },
                { id: "track", label: "Track" },
                { id: "mcp", label: "MCP" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRightTab(tab.id)}
                className={`flex-1 rounded-lg py-1.5 font-semibold transition-all ${
                  rightTab === tab.id
                    ? "border border-border-strong bg-surface-2 text-fg shadow-[inset_0_1px_0_rgba(255,232,204,0.14)]"
                    : "text-fg-muted hover:text-fg"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {rightTab === "bill" && (
            <div className="mt-4 flex-1 rounded-2xl border border-border bg-[#150e0b]/60 p-4">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold text-fg">
                  <ShoppingBag className="h-4 w-4 text-saffron" strokeWidth={1.9} />
                  Your bill
                </h2>
                {authed && (
                  <button
                    type="button"
                    onClick={() => void refreshCart()}
                    className="inline-flex items-center gap-1 text-[12px] text-fg-muted hover:text-fg"
                  >
                    <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.8} />
                    Sync
                  </button>
                )}
              </div>

              {cartError && (
                <p className="mt-3 rounded-xl border border-danger/35 bg-danger-soft px-3 py-2 text-[13px] text-danger">
                  {cartError}
                </p>
              )}

              {!cart || cart.items.length === 0 ? (
                <p className="py-12 text-center text-[14px] text-fg-muted">
                  Cart is empty. Add a dish from chat to start.
                </p>
              ) : (
                <div className="mt-4 space-y-4">
                  {cart.restaurant && (
                    <div>
                      <p className="text-[15px] font-semibold text-fg">
                        {cart.restaurant.name}
                      </p>
                      <p className="text-[13px] text-fg-muted">
                        {cart.restaurant.cuisine}
                      </p>
                    </div>
                  )}

                  <ul className="divide-y divide-border">
                    {cart.items.map((item) => (
                      <li
                        key={item.dish_id}
                        className="flex items-center justify-between gap-2 py-3"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[14px] font-medium text-fg">
                            {item.name}
                          </p>
                          <p className="font-mono text-[12px] text-fg-muted tabular-nums">
                            ₹{item.price}, {item.dish_id}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void updateCartItem(item.dish_id, item.quantity - 1)
                            }
                            aria-label={`Decrease quantity of ${item.name}`}
                            className="recessed-well flex h-7 w-7 items-center justify-center rounded-lg text-fg hover:border-border-strong"
                          >
                            <Minus className="h-3.5 w-3.5" strokeWidth={2} />
                          </button>
                          <span className="w-6 text-center font-mono text-[14px] font-semibold tabular-nums">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void updateCartItem(item.dish_id, item.quantity + 1)
                            }
                            aria-label={`Increase quantity of ${item.name}`}
                            className="recessed-well flex h-7 w-7 items-center justify-center rounded-lg text-fg hover:border-border-strong"
                          >
                            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>

                  <div className="ticket-seam space-y-1 pt-4">
                    <div className="flex items-baseline justify-between">
                      <span className="text-[14px] text-fg-secondary">Total</span>
                      <span className="font-mono text-[26px] font-bold text-saffron tabular-nums">
                        ₹{cart.total}
                      </span>
                    </div>
                    {cart.eta_minutes !== null && (
                      <p className="font-mono text-[12px] text-fg-muted tabular-nums">
                        ETA {cart.eta_minutes} min, no tax or fee
                      </p>
                    )}
                  </div>

                  {cart.warnings.length > 0 && (
                    <ul className="space-y-1 rounded-xl border border-warn/30 bg-warn-soft p-3 text-[12px] text-warn">
                      {cart.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  )}

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void manualPreview()}
                    className="ember-btn h-11 w-full rounded-xl px-4 text-[14px] font-semibold text-white disabled:opacity-50"
                  >
                    Review & checkout
                  </button>
                </div>
              )}
            </div>
          )}

          {rightTab === "track" && (
            <div className="mt-4 space-y-3">
              {activeOrder ? (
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
              ) : (
                <div className="recessed-well rounded-2xl p-6 text-center text-[14px] text-fg-muted">
                  No active order in this session.
                  <div className="mt-4">
                    <Link
                      href="/orders"
                      className="font-semibold text-saffron hover:underline"
                    >
                      View order history
                    </Link>
                  </div>
                </div>
              )}
            </div>
          )}

          {rightTab === "mcp" && (
            <div className="mt-4 space-y-4 rounded-2xl border border-border bg-[#150e0b]/60 p-5">
              <div className="flex items-center justify-between">
                <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold text-fg">
                  <Terminal className="h-4 w-4 text-saffron" strokeWidth={1.9} />
                  Remote MCP
                </h2>
                <button
                  type="button"
                  onClick={copyMcpUrl}
                  className="recessed-well inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-medium text-fg hover:border-border-strong"
                >
                  {copiedMcp ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-ok" strokeWidth={2} />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" strokeWidth={1.8} />
                      Copy
                    </>
                  )}
                </button>
              </div>
              <code className="recessed-well block break-all rounded-xl p-3 font-mono text-[12px] text-fg">
                {mcpUrl}
              </code>
              <p className="text-[13px] leading-relaxed text-fg-secondary">
                Create a bearer token in{" "}
                <Link href="/settings" className="font-semibold text-saffron hover:underline">
                  Settings
                </Link>{" "}
                and connect Claude Desktop, Cursor, or MCP Inspector.
              </p>
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}
