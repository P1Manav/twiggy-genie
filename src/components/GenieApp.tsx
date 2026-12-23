"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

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
  items: Array<{ dish_id: string; name: string; price: number; quantity: number; line_total: number }>;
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

const ORDER_STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

const QUICK_PROMPTS = [
  "Something spicy under 300 in 30 min",
  "A light jain lunch",
  "Something nice",
  "Track my order",
];

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function GenieApp() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [profileBadge, setProfileBadge] = useState<string>("");
  const [cart, setCart] = useState<CartData | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [activeOrder, setActiveOrder] = useState<ActiveOrder | null>(null);
  const [sessionId] = useState(() => makeId());
  const [agentState, setAgentState] = useState<SessionState>({ extra_allergens: [] });
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, preview, activeOrder]);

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
          setProfileBadge(`${pr.city} · ${pr.diet}${al} · ₹${pr.default_budget}`);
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

  async function streamChat(payload: Record<string, unknown>, userBubble?: string) {
    setBusy(true);
    const assistantId = makeId();

    setMessages((prev) => [
      ...prev,
      ...(userBubble ? [{ id: makeId(), role: "user" as const, content: userBubble }] : []),
      { id: assistantId, role: "assistant" as const, content: "", tools: [] },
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
              ? { ...m, error: "Please log in to chat with Twiggy Genie." }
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

          if (ev.type === "text") {
            const chunk = String(ev.data ?? "");
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + chunk } : m,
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
              prev.map((m) =>
                m.id === assistantId ? { ...m, meta } : m,
              ),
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

  async function updateCartItem(dishId: string, quantity: number) {
    const res = await fetch("/api/cart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dish_id: dishId, quantity: Math.max(0, quantity) }),
    });
    if (res.ok) {
      setCart(await res.json());
      setPreview(null);
      setAgentState((prev) => ({ ...prev, pending_confirmation: null }));
    }
  }

  async function manualPreview() {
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
      setMessages((prev) => [
        ...prev,
        {
          id: makeId(),
          role: "assistant",
          content: "",
          error: err?.error?.message ?? "Could not preview order.",
        },
      ]);
    }
  }

  const stageIdx = activeOrder
    ? ORDER_STAGES.indexOf(activeOrder.status)
    : -1;

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <header className="sticky top-0 z-10 border-b border-stone-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-4">
            <span className="text-base font-semibold tracking-tight text-stone-900">
              Twiggy Genie
            </span>
            {profileBadge && (
              <span className="hidden rounded-full bg-stone-100 px-2.5 py-0.5 text-xs text-stone-600 md:inline">
                {profileBadge}
              </span>
            )}
          </div>
          <nav className="flex items-center gap-4 text-sm text-stone-600">
            <Link href="/orders" className="hover:text-stone-900">
              Orders
            </Link>
            <Link href="/settings" className="hover:text-stone-900">
              Settings
            </Link>
            {authed === false && (
              <Link
                href="/login"
                className="rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
              >
                Log in
              </Link>
            )}
          </nav>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-12">
        {/* Chat column */}
        <section className="flex min-h-[72vh] flex-col rounded-xl border border-stone-200 bg-white lg:col-span-8">
          {authed === false ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
              <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
                Safe food ordering over MCP
              </h1>
              <p className="max-w-md text-sm leading-relaxed text-stone-600">
                Sign in to order with diet, allergen, budget, and confirmation
                guardrails enforced in server code — or connect any MCP client
                to <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">/mcp</code>.
              </p>
              <Link
                href="/login"
                className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800"
              >
                Log in or sign up
              </Link>
            </div>
          ) : (
            <>
              <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
                {messages.length === 0 && (
                  <div className="space-y-4 py-8 text-center">
                    <h1 className="text-xl font-semibold text-stone-900">
                      What are you craving?
                    </h1>
                    <p className="mx-auto max-w-md text-sm text-stone-500">
                      Every search, cart edit, and checkout runs your diet and
                      allergen rules in server code before anything is ordered.
                    </p>
                    <div className="flex flex-wrap justify-center gap-2 pt-2">
                      {QUICK_PROMPTS.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => void onSend(q)}
                          className="rounded-full border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs text-stone-700 hover:border-stone-400 hover:bg-white"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${
                      m.role === "user" ? "items-end" : "items-start"
                    }`}
                  >
                    <div
                      className={`max-w-[85%] rounded-xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                        m.role === "user"
                          ? "bg-stone-900 text-white"
                          : "border border-stone-200 bg-stone-50 text-stone-900"
                      }`}
                    >
                      {m.content || (m.error ? "" : busy ? "Thinking..." : "")}
                      {m.error && (
                        <p className="text-red-700">{m.error}</p>
                      )}
                    </div>

                    {m.role === "assistant" && m.tools && m.tools.length > 0 && (
                      <details className="mt-1.5 max-w-[85%] rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs text-stone-600">
                        <summary className="cursor-pointer select-none font-medium text-stone-700">
                          Tool trace ({m.tools.length})
                          {m.meta?.model ? ` · ${m.meta.model}` : ""}
                          {m.meta?.latency_ms ? ` · ${m.meta.latency_ms}ms` : ""}
                        </summary>
                        <ul className="mt-2 space-y-1.5 border-t border-stone-100 pt-2">
                          {m.tools.map((t, i) => (
                            <li key={i} className="space-y-0.5 font-mono text-[11px]">
                              <div className="flex items-center gap-2">
                                <span
                                  className={
                                    t.ok ? "text-emerald-700" : "text-red-700"
                                  }
                                >
                                  {t.ok ? "OK" : t.error_code ?? "ERR"}
                                </span>
                                <span className="font-semibold text-stone-900">
                                  {t.name}
                                </span>
                                {t.duration_ms !== undefined && (
                                  <span className="text-stone-400">
                                    {t.duration_ms}ms
                                  </span>
                                )}
                              </div>
                              {t.args && (
                                <p className="truncate text-stone-500">
                                  {JSON.stringify(t.args)}
                                </p>
                              )}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                ))}

                {/* Confirmation card (human-in-the-loop gate) */}
                {preview && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">
                    <p className="font-semibold text-amber-950">
                      {preview.status === "needs_high_value_confirmation"
                        ? `High-value order check (over ₹${preview.threshold ?? 2000})`
                        : "Confirm your order"}
                    </p>
                    <p className="mt-0.5 text-xs text-amber-900/80">
                      {preview.restaurant_name} · ETA ~{preview.eta_minutes} min ·{" "}
                      {preview.address}
                    </p>
                    <ul className="mt-3 space-y-1 border-t border-amber-200 pt-2 text-xs">
                      {preview.items.map((item) => (
                        <li key={item.dish_id} className="flex justify-between">
                          <span>
                            {item.quantity} × {item.name}
                          </span>
                          <span className="font-medium">₹{item.line_total}</span>
                        </li>
                      ))}
                      <li className="flex justify-between border-t border-amber-200 pt-1.5 text-sm font-semibold">
                        <span>Total</span>
                        <span>₹{preview.total}</span>
                      </li>
                    </ul>
                    {preview.warnings.length > 0 && (
                      <ul className="mt-2 list-disc pl-4 text-xs text-amber-900">
                        {preview.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {preview.status === "needs_high_value_confirmation" ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void streamChat({ action: "acknowledge_high_value" })
                          }
                          className="rounded-lg bg-amber-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-amber-800 disabled:opacity-50"
                        >
                          Yes, I acknowledge ₹{preview.total}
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
                          className="rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          Confirm & place order (₹{preview.total})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPreview(null)}
                        className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100"
                      >
                        Not yet
                      </button>
                    </div>
                  </div>
                )}

                {/* G3: Live order tracking card */}
                {activeOrder && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm">
                    <div className="flex items-center justify-between">
                      <p className="font-semibold text-emerald-950">
                        {activeOrder.restaurant_name} · {activeOrder.status}
                      </p>
                      <span className="font-mono text-xs text-emerald-800">
                        {activeOrder.order_id}
                      </span>
                    </div>
                    {activeOrder.status !== "CANCELLED" && (
                      <ol className="mt-2.5 flex flex-wrap gap-1.5">
                        {ORDER_STAGES.map((stage, i) => (
                          <li
                            key={stage}
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                              i <= stageIdx
                                ? "bg-emerald-700 text-white"
                                : "bg-white text-emerald-800"
                            }`}
                          >
                            {stage.replaceAll("_", " ")}
                          </li>
                        ))}
                      </ol>
                    )}
                    <div className="mt-2 flex items-center justify-between text-xs text-emerald-900">
                      <span>
                        ₹{activeOrder.total} · ETA {activeOrder.eta_minutes}m
                      </span>
                      {(activeOrder.status === "PLACED" ||
                        activeOrder.status === "ACCEPTED") && (
                        <button
                          type="button"
                          onClick={() =>
                            void streamChat({
                              action: "cancel",
                              order_id: activeOrder.order_id,
                            })
                          }
                          className="font-medium text-red-700 underline"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div ref={endRef} />
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void onSend();
                }}
                className="flex gap-2 border-t border-stone-200 p-3"
              >
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={busy}
                  placeholder="Ask Genie: e.g. spicy veg under 300, no peanuts..."
                  className="flex-1 rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-stone-900 focus:outline-none disabled:bg-stone-50"
                />
                <button
                  type="submit"
                  disabled={busy || !input.trim()}
                  className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                >
                  {busy ? "..." : "Send"}
                </button>
              </form>
            </>
          )}
        </section>

        {/* Live Cart panel */}
        <aside className="space-y-4 lg:col-span-4">
          <div className="rounded-xl border border-stone-200 bg-white p-4">
            <div className="flex items-center justify-between border-b border-stone-100 pb-2.5">
              <h2 className="text-sm font-semibold text-stone-900">Your cart</h2>
              {authed && (
                <button
                  type="button"
                  onClick={() => void refreshCart()}
                  className="text-xs text-stone-500 hover:text-stone-900"
                >
                  Refresh
                </button>
              )}
            </div>

            {!cart || cart.items.length === 0 ? (
              <p className="py-6 text-center text-xs text-stone-500">
                Your cart is empty.
              </p>
            ) : (
              <div className="mt-3 space-y-3">
                {cart.restaurant && (
                  <p className="text-xs font-medium text-stone-600">
                    {cart.restaurant.name} · {cart.restaurant.cuisine}
                  </p>
                )}

                <ul className="divide-y divide-stone-100">
                  {cart.items.map((item) => (
                    <li key={item.dish_id} className="flex items-center justify-between py-2 text-xs">
                      <div className="min-w-0 pr-2">
                        <p className="truncate font-medium text-stone-900">
                          {item.name}
                        </p>
                        <p className="text-stone-500">
                          ₹{item.price} · {item.dish_id}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void updateCartItem(item.dish_id, item.quantity - 1)
                          }
                          className="h-6 w-6 rounded border border-stone-300 text-stone-700 hover:bg-stone-100"
                        >
                          −
                        </button>
                        <span className="w-5 text-center font-medium">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void updateCartItem(item.dish_id, item.quantity + 1)
                          }
                          className="h-6 w-6 rounded border border-stone-300 text-stone-700 hover:bg-stone-100"
                        >
                          +
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>

                <div className="space-y-1 border-t border-stone-100 pt-2 text-xs">
                  <div className="flex justify-between text-sm font-semibold text-stone-900">
                    <span>Total</span>
                    <span>₹{cart.total}</span>
                  </div>
                  {cart.eta_minutes !== null && (
                    <p className="text-stone-500">
                      Estimated arrival: ~{cart.eta_minutes} min (no tax/fee)
                    </p>
                  )}
                </div>

                {cart.warnings.length > 0 && (
                  <ul className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
                    {cart.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void manualPreview()}
                  className="w-full rounded-lg bg-stone-900 px-3 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                >
                  Review & checkout
                </button>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-stone-200 bg-white p-4 text-xs text-stone-600">
            <p className="font-semibold text-stone-900">MCP Endpoint</p>
            <p className="mt-1">
              Connect Claude Desktop, Cursor, or MCP Inspector with your bearer
              token from Settings:
            </p>
            <code className="mt-2 block break-all rounded bg-stone-100 p-2 text-[11px] text-stone-800">
              https://twiggy-genie-psi-gray.vercel.app/mcp
            </code>
          </div>
        </aside>
      </main>
    </div>
  );
}
