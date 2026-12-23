"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { AlertTriangle, ArrowDown, Check, Copy, SquarePen, Terminal } from "lucide-react";
import { AppHeader } from "./AppHeader";
import { DepthField } from "./DepthCanvas";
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
  SAFETY_TRAP_DEMOS,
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
  const [pendingSwitch, setPendingSwitch] = useState<{
    dish: DishCardData;
    currentRestaurant: string;
  } | null>(null);
  const [rightTab, setRightTab] = useState<"bill" | "track" | "mcp">("bill");
  const [mobileView, setMobileView] = useState<"chat" | "bill" | "track" | "rules">("chat");
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const mountedRef = useRef(true);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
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
    mountedRef.current = true;
    setQuickPrompts(getTimePrompts());
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    if (w.SpeechRecognition || w.webkitSpeechRecognition) {
      setSpeechSupported(true);
    }
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      if (recognitionRef.current) {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore already-stopped recognition
        }
      }
      if (mcpTimerRef.current) clearTimeout(mcpTimerRef.current);
    };
  }, []);

  const scrollToBottom = useCallback((force = false) => {
    if (!force && !isNearBottomRef.current) return;
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    endRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
    if (force) {
      isNearBottomRef.current = true;
      setShowJumpToLatest(false);
    }
  }, []);

  const handleChatScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distanceFromBottom <= 96;
    isNearBottomRef.current = near;
    setShowJumpToLatest((prev) => (prev === !near ? prev : !near));
  }, []);

  useEffect(() => {
    scrollToBottom(false);
  }, [messages, preview, activeOrder, statusLine, scrollToBottom]);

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
    setPendingSwitch(null);
    setStatusLine(null);
    setBusy(false);
    setStreamingId(null);
    setAgentState({ extra_allergens: [] });
    setSessionId(makeId());
    setMobileView("chat");
    isNearBottomRef.current = true;
    setShowJumpToLatest(false);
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
              setMobileView("track");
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
      setMobileView("chat");
      void onSend(prompt);
    },
    [onSend],
  );

  const addDishDirect = useCallback(
    async (dish: DishCardData, replaceCart = false): Promise<boolean> => {
      setCartError(null);
      if (replaceCart) setPendingSwitch(null);
      const existing = cartRef.current?.items.find((i) => i.dish_id === dish.id);
      const nextQty = replaceCart ? 1 : (existing?.quantity ?? 0) + 1;
      try {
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
          setPendingSwitch(null);
          setRightTab("bill");
          setAgentState((prev) => ({
            ...prev,
            last_dish_id: dish.id,
            last_restaurant_id: dish.restaurant_id,
            pending_confirmation: null,
          }));
          return true;
        }
        const err = await res.json().catch(() => null);
        if (err?.error?.code === "DIFFERENT_RESTAURANT" && !replaceCart) {
          setPendingSwitch({
            dish,
            currentRestaurant:
              cartRef.current?.restaurant?.name ?? "another restaurant",
          });
          return false;
        }
        setCartError(err?.error?.message ?? "Could not add dish.");
        return false;
      } catch {
        setCartError("Network error while adding dish.");
        return false;
      }
    },
    [],
  );

  const handleAddDish = useCallback(
    (dish: DishCardData) => addDishDirect(dish),
    [addDishDirect],
  );

  const handleConfirmSwitch = useCallback(() => {
    if (!pendingSwitch) return;
    void addDishDirect(pendingSwitch.dish, true);
  }, [pendingSwitch, addDishDirect]);

  const handleCancelSwitch = useCallback(() => {
    setPendingSwitch(null);
  }, []);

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
      return streamChat({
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
      if (!mountedRef.current) return;
      setCopiedMcp(true);
      if (mcpTimerRef.current) clearTimeout(mcpTimerRef.current);
      mcpTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedMcp(false);
      }, 1800);
    } catch {
      // Clipboard unavailable or denied; fail quietly.
    }
  }, []);

  const handleMobileSwitch = useCallback((view: "chat" | "bill" | "track" | "rules") => {
    setMobileView(view);
    if (view === "bill") setRightTab("bill");
    if (view === "track") setRightTab("track");
  }, []);

  const cartQuantities = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of cart?.items ?? []) {
      map[item.dish_id] = item.quantity;
    }
    return map;
  }, [cart?.items]);

  const conflictBanner = useMemo(() => {
    if (!pendingSwitch) return null;
    return (
      <div
        role="alert"
        className="animate-rise rounded-2xl border border-warn/40 bg-warn-soft/85 p-3.5 text-[13px] text-fg shadow-lg"
      >
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" strokeWidth={2} />
          <div className="min-w-0 flex-1 space-y-2.5">
            <p className="leading-snug text-fg">
              Cart has items from{" "}
              <strong className="font-semibold">{pendingSwitch.currentRestaurant}</strong>.
              Replace cart and add{" "}
              <strong className="font-semibold">{pendingSwitch.dish.name}</strong>?
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmSwitch}
                className="ember-btn h-9 rounded-lg px-3.5 text-[12px] font-semibold text-white disabled:opacity-50"
              >
                Replace cart
              </button>
              <button
                type="button"
                onClick={handleCancelSwitch}
                className="h-9 rounded-lg border border-border-strong bg-bg/70 px-3.5 text-[12px] font-medium text-fg-secondary hover:text-fg"
              >
                Keep current
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }, [pendingSwitch, busy, handleConfirmSwitch, handleCancelSwitch]);

  const mobileMcpCard = useMemo(
    () => (
      <div className="space-y-3 rounded-2xl border border-border bg-[#150e0b]/60 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-2 text-[14px] font-semibold text-fg">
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
        <code className="recessed-well block break-all rounded-xl p-2.5 font-mono text-[11px] text-fg">
          {MCP_URL}
        </code>
        <p className="text-[12px] leading-relaxed text-fg-secondary">
          Create a bearer token in{" "}
          <Link href="/settings" className="font-semibold text-saffron hover:underline">
            Settings
          </Link>{" "}
          to connect Claude Desktop, Cursor, or MCP Inspector.
        </p>
      </div>
    ),
    [copiedMcp, copyMcpUrl],
  );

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
          <h1 className="sr-only">Twiggy Genie Concierge</h1>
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
    <div className="canvas-atmosphere relative flex min-h-dvh flex-col text-fg lg:h-dvh lg:overflow-hidden">
      {/* Subtle culinary texture & calm 3D ambient node field behind panels */}
      <div
        className="pointer-events-none fixed inset-0 bg-cover bg-center opacity-[0.14]"
        style={{ backgroundImage: "url('/spice-backdrop.jpg')" }}
        aria-hidden="true"
      />
      <div className="pointer-events-none fixed inset-0" aria-hidden="true">
        <DepthField density={34} showRings={false} intensity={0.45} />
      </div>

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

      {/* Mobile/tablet view switcher (< 1024px) */}
      <div className="relative z-30 border-b border-border bg-[#120c0a]/88 px-3 py-2 backdrop-blur-xl lg:hidden">
        <div
          className="recessed-well mx-auto flex max-w-[1520px] gap-1 rounded-xl p-1 text-[12px]"
          role="tablist"
          aria-label="Workspace views"
        >
          {(
            [
              { id: "chat", label: "Chat" },
              { id: "bill", label: itemCount ? `Bill (${itemCount})` : "Bill" },
              { id: "track", label: activeOrder ? "Track (Live)" : "Track" },
              { id: "rules", label: "Rules & MCP" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={mobileView === tab.id}
              onClick={() => handleMobileSwitch(tab.id)}
              className={`min-h-[36px] flex-1 truncate rounded-lg px-2 font-semibold transition-colors ${
                mobileView === tab.id
                  ? "border border-border-strong bg-surface-2 text-fg"
                  : "text-fg-muted hover:text-fg"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Three-Panel Cockpit — symmetric sidebars keep center panel dead-center */}
      <main
        id="main-content"
        className="relative mx-auto grid w-full max-w-[1520px] flex-1 gap-4 p-3 sm:p-4 lg:min-h-0 lg:grid-cols-[296px_minmax(0,1fr)_296px] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden"
      >
        <CockpitSidebar
          quickPrompts={quickPrompts}
          busy={busy}
          onSendPrompt={handleSendPrompt}
          profileSummary={profileSummary}
          agentState={agentState}
          mobileMcpSlot={mobileMcpCard}
          className={
            mobileView === "rules"
              ? "flex lg:flex lg:h-full"
              : "hidden lg:flex lg:h-full"
          }
        />

        {/* CENTER PANEL: Streaming Chat */}
        <SpotlightPanel
          as="section"
          className={`glass-panel min-w-0 flex-col overflow-hidden rounded-2xl lg:h-full lg:min-h-0 ${
            mobileView === "chat"
              ? "flex min-h-[calc(100dvh-176px)] lg:flex lg:min-h-0"
              : "hidden lg:flex lg:min-h-0"
          }`}
        >
          <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden">
            <div
              ref={scrollContainerRef}
              onScroll={handleChatScroll}
              className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-6 sm:px-8"
            >
              {messages.length > 0 ? (
                <h1 className="sr-only">Twiggy Genie Concierge</h1>
              ) : null}
              {messages.length === 0 && (
                <div className="mx-auto my-auto flex w-full max-w-2xl flex-col items-start justify-center py-2">
                  <div className="dish-photo-frame relative mb-6 h-40 w-full overflow-hidden rounded-xl border border-border-strong sm:h-44">
                    <Image
                      src="/hero-feast.jpg"
                      alt="Steaming Indian dishes served in copper and brass"
                      fill
                      unoptimized
                      sizes="(max-width: 768px) 100vw, 672px"
                      className="object-cover object-[76%_50%]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-r from-[#12100f]/92 via-[#12100f]/55 to-transparent" />
                    <div className="absolute inset-0 flex flex-col justify-end p-5 sm:p-6">
                      <span className="w-fit rounded-md border border-saffron/35 bg-bg/80 px-2.5 py-1 font-mono text-[11px] font-medium text-saffron">
                        English, Hinglish, or voice
                      </span>
                      <h1 className="mt-3 text-[clamp(1.75rem,3.6vw,2.75rem)] font-semibold leading-[1.06] tracking-[-0.03em] text-fg">
                        What are you craving tonight?
                      </h1>
                    </div>
                  </div>

                  <p className="text-[15px] leading-[1.6] text-fg-secondary sm:text-[16px]">
                    Tell Genie your budget, spice level, or allergies. It finds
                    safe dishes, builds your bill, and waits for your explicit yes
                    before placing any order.
                  </p>

                  {/* Horizontal quick-action strip for mobile/tablet (< lg) */}
                  <div className="mt-5 w-full space-y-2 lg:hidden">
                    <p className="font-mono text-[11px] font-semibold text-fg-muted">
                      Quick prompts & safety demos
                    </p>
                    <div className="flex gap-2 overflow-x-auto pb-2">
                      {[...quickPrompts, ...SAFETY_TRAP_DEMOS].map((item) => (
                        <button
                          key={item.label}
                          type="button"
                          disabled={busy}
                          onClick={() => handleSendPrompt(item.prompt)}
                          className="glass-card shrink-0 rounded-xl px-3.5 py-2 text-[13px] font-semibold text-fg disabled:opacity-50"
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-7 hidden w-full gap-3 sm:grid-cols-2 lg:grid">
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
                  cartQuantities={cartQuantities}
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
                  key={activeOrder.order_id}
                  orderId={activeOrder.order_id}
                  restaurantName={activeOrder.restaurant_name}
                  status={activeOrder.status}
                  total={activeOrder.total}
                  etaMinutes={activeOrder.eta_minutes}
                  timeline={activeOrder.timeline}
                  cancelling={busy}
                  onCancel={() => handleCancelOrder(activeOrder.order_id)}
                />
              )}

              <div ref={endRef} />
            </div>

            {showJumpToLatest && messages.length > 0 && (
              <div className="pointer-events-none absolute inset-x-0 bottom-[106px] z-20 flex justify-center px-4">
                <button
                  type="button"
                  onClick={() => scrollToBottom(true)}
                  className="pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full border border-border-strong bg-surface-2/95 px-3.5 text-[12px] font-semibold text-fg shadow-lg backdrop-blur-md transition-colors hover:border-saffron/60 hover:text-saffron"
                >
                  <ArrowDown className="h-3.5 w-3.5" strokeWidth={2} />
                  Jump to latest
                </button>
              </div>
            )}

            {conflictBanner && (
              <div className="border-t border-border bg-[#120c0a]/80 px-3 py-2.5 sm:px-4">
                {conflictBanner}
              </div>
            )}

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
          rightTab={
            mobileView === "bill"
              ? "bill"
              : mobileView === "track"
                ? "track"
                : rightTab
          }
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
          conflictSlot={conflictBanner}
          mobilePreviewSlot={
            preview ? (
              <ConfirmationTicket
                preview={preview}
                busy={busy}
                onAcknowledgeHighValue={handleAcknowledgeHighValue}
                onConfirmOrder={handleConfirmOrder}
                onEditCart={handleEditCart}
              />
            ) : undefined
          }
          className={
            mobileView === "bill" || mobileView === "track"
              ? "flex lg:flex lg:h-full"
              : "hidden lg:flex lg:h-full"
          }
        />
      </main>
    </div>
  );
}
