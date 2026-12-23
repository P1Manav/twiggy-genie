"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { SquarePen } from "lucide-react";
import { AppHeader } from "./AppHeader";
import { SpotlightPanel } from "./DepthEffects";
import { LandingShowcase } from "./LandingShowcase";
import { RouteTracker, type DishCardData } from "./MenuPrimitives";
import { CartBillPanel } from "./concierge/CartBillPanel";
import { ChatMessageBubble } from "./concierge/ChatMessageBubble";
import { CockpitSidebar } from "./concierge/CockpitSidebar";
import { ComposerBar } from "./concierge/ComposerBar";
import { ConfirmationTicket } from "./concierge/ConfirmationTicket";
import {
  getTimePrompts,
  type ActiveOrder,
  type CartData,
  type ChatMessage,
  type PreviewData,
  type QuickPromptItem,
  type SessionState,
  type ToolTraceItem,
} from "./concierge/types";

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

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const MCP_URL = "https://twiggy-genie-psi-gray.vercel.app/mcp";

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
  const [quickPrompts, setQuickPrompts] = useState<QuickPromptItem[]>([]);
  const [cartError, setCartError] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<"bill" | "track" | "mcp">("bill");

  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<InstanceType<SpeechRecognitionCtor> | null>(null);
  const mcpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Refs for latest values so memoized children receive stable callbacks across keystrokes.
  const inputRef = useRef(input);
  inputRef.current = input;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const agentStateRef = useRef(agentState);
  agentStateRef.current = agentState;
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const cartRef = useRef(cart);
  cartRef.current = cart;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    setQuickPrompts(getTimePrompts());
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    if (w.SpeechRecognition || w.webkitSpeechRecognition) {
      setSpeechSupported(true);
    }
    return () => {
      abortRef.current?.abort();
      recognitionRef.current?.stop();
      if (mcpTimerRef.current) clearTimeout(mcpTimerRef.current);
    };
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

  const refreshCart = useCallback(async () => {
    const res = await fetch("/api/cart");
    if (res.ok) setCart(await res.json());
  }, []);

  const newConversation = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
    setPreview(null);
    setCartError(null);
    setStatusLine(null);
    setBusy(false);
    setStreamingId(null);
    setAgentState({ extra_allergens: [] });
    setSessionId(makeId());
  }, []);

  const stopStream = useCallback(() => {
    abortRef.current?.abort();
    setBusy(false);
    setStreamingId(null);
    setStatusLine(null);
  }, []);

  const toggleVoice = useCallback(() => {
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
  }, [listening, speechSupported]);

  const streamChat = useCallback(
    async (payload: Record<string, unknown>, userBubble?: string) => {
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
            session_id: sessionIdRef.current,
            state: agentStateRef.current,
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
    },
    [],
  );

  const onSend = useCallback(
    async (text?: string) => {
      const content = (text ?? inputRef.current).trim();
      if (!content || busyRef.current) return;
      setInput("");
      const history = [
        ...messagesRef.current
          .filter((m) => !m.error && m.content.trim().length > 0)
          .map((m) => ({ role: m.role, content: m.content })),
        { role: "user" as const, content },
      ];
      await streamChat({ messages: history }, content);
    },
    [streamChat],
  );

  const handleComposerSubmit = useCallback(() => {
    void onSend();
  }, [onSend]);

  const handleRepeatUsual = useCallback(() => {
    void onSend("Order my usual");
  }, [onSend]);

  const handleSendPrompt = useCallback(
    (prompt: string) => {
      void onSend(prompt);
    },
    [onSend],
  );

  const addDishDirect = useCallback(
    async (dish: DishCardData, replaceCart = false): Promise<void> => {
      setCartError(null);
      const existing = cartRef.current?.items.find((i) => i.dish_id === dish.id);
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
    },
    [],
  );

  const handleAddDish = useCallback(
    (dish: DishCardData) => addDishDirect(dish),
    [addDishDirect],
  );

  const updateCartItem = useCallback(async (dishId: string, quantity: number) => {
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
  }, []);

  const manualPreview = useCallback(async () => {
    setCartError(null);
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "preview", max_total: agentStateRef.current.max_total }),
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
  }, []);

  const handleAcknowledgeHighValue = useCallback(() => {
    void streamChat({ action: "acknowledge_high_value" });
  }, [streamChat]);

  const handleConfirmOrder = useCallback(
    (confirmationId: string) => {
      void streamChat({
        action: "confirm_order",
        confirmation_id: confirmationId,
      });
    },
    [streamChat],
  );

  const handleEditCart = useCallback(() => {
    setPreview(null);
  }, []);

  const handleCancelOrder = useCallback(
    (orderId: string) => {
      void streamChat({
        action: "cancel",
        order_id: orderId,
      });
    },
    [streamChat],
  );

  const copyMcpUrl = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(MCP_URL);
      setCopiedMcp(true);
      if (mcpTimerRef.current) clearTimeout(mcpTimerRef.current);
      mcpTimerRef.current = setTimeout(() => setCopiedMcp(false), 1800);
    } catch {
      // Clipboard unavailable or denied; fail quietly.
    }
  }, []);

  if (authed === false) {
    return <LandingShowcase />;
  }

  if (authed === null) {
    return (
      <div className="canvas-atmosphere relative flex min-h-screen flex-col text-fg">
        <div className="depth-grid pointer-events-none fixed inset-0 opacity-35" aria-hidden="true" />
        <AppHeader authed={null} />
        <main
          id="main-content"
          className="relative mx-auto flex w-full max-w-[1520px] flex-1 items-center justify-center px-4 py-12 sm:px-6"
        >
          <div className="glass-panel w-full max-w-lg space-y-4 rounded-3xl p-6 sm:p-8" aria-busy="true" aria-label="Loading workspace">
            <div className="flex items-center justify-between">
              <div className="h-4 w-32 rounded-full bg-surface-3/80" />
              <div className="h-4 w-16 rounded-full bg-surface-2/80" />
            </div>
            <div className="thinking-shimmer w-full" />
            <div className="space-y-2.5 pt-2">
              <div className="h-10 w-3/4 rounded-xl bg-surface-2/70" />
              <div className="h-4 w-5/6 rounded-lg bg-surface-2/50" />
              <div className="h-4 w-2/3 rounded-lg bg-surface-2/50" />
            </div>
          </div>
        </main>
      </div>
    );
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
      <main
        id="main-content"
        className="relative mx-auto grid w-full max-w-[1520px] flex-1 gap-4 p-3 sm:p-4 lg:grid-cols-[268px_1fr_348px]"
      >
        <CockpitSidebar
          quickPrompts={quickPrompts}
          busy={busy}
          onSendPrompt={handleSendPrompt}
          profileSummary={profileSummary}
          agentState={agentState}
        />

        {/* CENTER PANEL: Streaming Chat */}
        <SpotlightPanel as="section" className="glass-panel flex min-h-[calc(100vh-96px)] min-w-0 flex-col rounded-3xl">
          <div className="flex flex-1 flex-col">
            <div className="flex-1 space-y-6 overflow-y-auto px-4 py-6 sm:px-6">
              {messages.length === 0 && (
                <div className="mx-auto flex max-w-2xl flex-col items-start justify-center py-8 sm:py-12">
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
                        onClick={() => handleSendPrompt(item.prompt)}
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
                <ChatMessageBubble
                  key={m.id}
                  message={m}
                  isStreaming={streamingId === m.id}
                  statusLine={streamingId === m.id ? statusLine : null}
                  busy={busy}
                  onRetry={handleSendPrompt}
                  onAddDish={handleAddDish}
                />
              ))}

              {preview && (
                <ConfirmationTicket
                  preview={preview}
                  busy={busy}
                  onAcknowledgeHighValue={handleAcknowledgeHighValue}
                  onConfirmOrder={handleConfirmOrder}
                  onEditCart={handleEditCart}
                />
              )}

              {activeOrder && (
                <RouteTracker
                  orderId={activeOrder.order_id}
                  restaurantName={activeOrder.restaurant_name}
                  status={activeOrder.status}
                  total={activeOrder.total}
                  etaMinutes={activeOrder.eta_minutes}
                  timeline={activeOrder.timeline}
                  onCancel={() => handleCancelOrder(activeOrder.order_id)}
                />
              )}

              <div ref={endRef} />
            </div>

            <ComposerBar
              input={input}
              onInputChange={setInput}
              onSubmit={handleComposerSubmit}
              busy={busy}
              onStop={stopStream}
              speechSupported={speechSupported}
              listening={listening}
              onToggleVoice={toggleVoice}
              onRepeatUsual={handleRepeatUsual}
            />
          </div>
        </SpotlightPanel>

        <CartBillPanel
          rightTab={rightTab}
          onTabChange={setRightTab}
          itemCount={itemCount}
          authed={authed}
          cart={cart}
          cartError={cartError}
          busy={busy}
          activeOrder={activeOrder}
          copiedMcp={copiedMcp}
          mcpUrl={MCP_URL}
          onRefreshCart={refreshCart}
          onUpdateItem={updateCartItem}
          onManualPreview={manualPreview}
          onCancelOrder={handleCancelOrder}
          onCopyMcpUrl={copyMcpUrl}
        />
      </main>
    </div>
  );
}
