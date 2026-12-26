"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  Copy,
  Download,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { RouteTracker, StatusPill } from "@/components/MenuPrimitives";

interface OrderSummary {
  order_id: string;
  restaurant_name: string;
  status: string;
  total: number;
  eta_minutes: number;
  address: string;
  created_at: string;
  items: Array<{ dish_id: string; name: string; quantity: number; price: number }>;
}

interface OrderAnalytics {
  total_orders: number;
  active_orders: number;
  delivered_orders: number;
  cancelled_orders: number;
  total_spend: number;
  avg_order_value: number;
  avg_eta_minutes: number | null;
  within_budget_count: number;
  default_budget: number;
  top_restaurants: Array<{
    restaurant_id: string;
    restaurant_name: string;
    orders: number;
    spend: number;
  }>;
  top_dishes: Array<{
    dish_id: string;
    name: string;
    count: number;
  }>;
}

interface TimelineEvent {
  from?: string | null;
  to: string;
  actor?: string | null;
  at: string;
}

interface ReorderFeedback {
  order_id: string;
  restaurant_name: string;
  added: Array<{ dish_id: string; name: string; quantity: number; price: number }>;
  skipped: Array<{ dish_id: string; name: string; reason: string }>;
}

type StatusFilter = "ALL" | "ACTIVE" | "DELIVERED" | "CANCELLED";

function formatOrderDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatEventTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function OrdersPage() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [analytics, setAnalytics] = useState<OrderAnalytics | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTimeline, setDetailTimeline] = useState<{
    orderId: string;
    timeline: TimelineEvent[];
  } | null>(null);
  const [loadingReceipt, setLoadingReceipt] = useState(false);
  const [liveStream, setLiveStream] = useState<{
    orderId: string;
    status: string;
    timeline: TimelineEvent[];
  } | null>(null);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [advancingId, setAdvancingId] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [copiedOrderId, setCopiedOrderId] = useState(false);
  const [copiedReceipt, setCopiedReceipt] = useState(false);
  const [receiptActionBusy, setReceiptActionBusy] = useState<
    "copy" | "download" | "download-json" | null
  >(null);
  const [receiptNotice, setReceiptNotice] = useState<string | null>(null);
  const [reorderingId, setReorderingId] = useState<string | null>(null);
  const [reorderConflictId, setReorderConflictId] = useState<string | null>(null);
  const [reorderFeedback, setReorderFeedback] = useState<ReorderFeedback | null>(null);

  const mountedRef = useRef(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const receiptCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (receiptCopyTimerRef.current) clearTimeout(receiptCopyTimerRef.current);
    };
  }, []);

  const applyOrdersResult = useCallback(
    (result: {
      authed: boolean;
      orders?: OrderSummary[];
      analytics?: OrderAnalytics | null;
      error: string | null;
    }) => {
      if (!mountedRef.current) return;
      setAuthed(result.authed);
      setError(result.error);
      if (result.orders !== undefined) {
        const list = result.orders;
        setOrders(list);
        setSelectedId((prev) =>
          prev && list.some((o) => o.order_id === prev)
            ? prev
            : list[0]?.order_id ?? null,
        );
      } else if (!result.authed) {
        setOrders([]);
        setSelectedId(null);
      }
      if (result.analytics !== undefined) {
        setAnalytics(result.analytics);
      } else if (!result.authed) {
        setAnalytics(null);
      }
      setLoading(false);
      setRefreshing(false);
    },
    [],
  );

  const fetchOrders = useCallback(async () => {
    try {
      const [ordersRes, analyticsRes] = await Promise.all([
        fetch("/api/orders"),
        fetch("/api/orders/analytics"),
      ]);
      if (ordersRes.status === 401) {
        return { authed: false, error: null };
      }
      if (!ordersRes.ok) {
        return { authed: true, error: "Failed to fetch orders." };
      }
      const body = await ordersRes.json();
      const analyticsBody = analyticsRes.ok
        ? ((await analyticsRes.json()) as OrderAnalytics)
        : null;
      return {
        authed: true,
        orders: (body.orders ?? []) as OrderSummary[],
        analytics: analyticsBody,
        error: null,
      };
    } catch {
      return { authed: true, error: "Failed to fetch orders." };
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetchOrders().then((result) => {
      if (active) applyOrdersResult(result);
    });
    return () => {
      active = false;
    };
  }, [fetchOrders, applyOrdersResult]);

  function handleRefresh() {
    setRefreshing(true);
    setError(null);
    void fetchOrders().then(applyOrdersResult);
  }

  const filterCounts = useMemo(() => {
    let activeCount = 0;
    let deliveredCount = 0;
    let cancelledCount = 0;
    for (const o of orders) {
      if (o.status === "DELIVERED") deliveredCount += 1;
      else if (o.status === "CANCELLED") cancelledCount += 1;
      else activeCount += 1;
    }
    return {
      ALL: orders.length,
      ACTIVE: activeCount,
      DELIVERED: deliveredCount,
      CANCELLED: cancelledCount,
    };
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((o) => {
      if (filter === "ACTIVE" && (o.status === "DELIVERED" || o.status === "CANCELLED")) {
        return false;
      }
      if ((filter === "DELIVERED" || filter === "CANCELLED") && o.status !== filter) {
        return false;
      }
      if (!q) return true;
      if (o.order_id.toLowerCase().includes(q)) return true;
      if (o.restaurant_name.toLowerCase().includes(q)) return true;
      return o.items.some((item) => item.name.toLowerCase().includes(q));
    });
  }, [orders, filter, searchQuery]);

  const selected = useMemo(() => {
    if (filteredOrders.length === 0) return null;
    return filteredOrders.find((o) => o.order_id === selectedId) ?? filteredOrders[0] ?? null;
  }, [filteredOrders, selectedId]);

  const activeSelectedId = selected?.order_id ?? null;

  useEffect(() => {
    if (!activeSelectedId) {
      return;
    }
    let active = true;
    void Promise.resolve()
      .then(() => {
        if (!active || !mountedRef.current) return null;
        setLoadingReceipt(true);
        setReceiptNotice(null);
        return fetch(`/api/orders/${encodeURIComponent(activeSelectedId)}/receipt`);
      })
      .then(async (res) => {
        if (!res || !res.ok) return null;
        return (await res.json()) as {
          order?: { order_id: string; status?: string; timeline?: TimelineEvent[] };
        };
      })
      .then((data) => {
        if (!active || !mountedRef.current || !data?.order) return;
        setDetailTimeline({
          orderId: data.order.order_id,
          timeline: data.order.timeline ?? [],
        });
      })
      .catch(() => {
        // Ignore receipt detail prefetch failure; SSE and summary remain active.
      })
      .finally(() => {
        if (active && mountedRef.current) setLoadingReceipt(false);
      });

    return () => {
      active = false;
    };
  }, [activeSelectedId]);

  useEffect(() => {
    if (!activeSelectedId) return;
    const es = new EventSource(`/api/orders/${encodeURIComponent(activeSelectedId)}/stream`);
    es.addEventListener("order", (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data);
        if (data.order_id !== activeSelectedId) return;
        setLiveStream({
          orderId: data.order_id,
          status: data.status,
          timeline: data.timeline ?? [],
        });
        setOrders((prev) =>
          prev.map((o) =>
            o.order_id === data.order_id ? { ...o, status: data.status } : o,
          ),
        );
      } catch {
        // ignore parse error
      }
    });
    es.addEventListener("done", () => es.close());
    return () => es.close();
  }, [activeSelectedId]);

  function selectOrder(order: OrderSummary) {
    if (order.order_id !== activeSelectedId) {
      setLiveStream(null);
      setCopiedReceipt(false);
      setReceiptNotice(null);
      setReorderConflictId(null);
    }
    setSelectedId(order.order_id);
  }

  async function cancel(orderId: string) {
    if (cancellingId) return;
    setCancellingId(orderId);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error?.message ?? "Could not cancel order.");
        return;
      }
      const result = await fetchOrders();
      applyOrdersResult(result);
    } catch {
      setError("Network error while cancelling order.");
    } finally {
      if (mountedRef.current) setCancellingId(null);
    }
  }

  async function advanceStage(orderId: string) {
    if (advancingId) return;
    setAdvancingId(orderId);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/advance`, {
        method: "POST",
      });
      const body = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if (!res.ok) {
        setError(body?.error?.message ?? "Could not advance demo order stage.");
        return;
      }
      const nextStatus = String(body.status ?? "");
      const nextTimeline = Array.isArray(body.timeline)
        ? (body.timeline as TimelineEvent[])
        : [];
      setOrders((prev) =>
        prev.map((o) =>
          o.order_id === orderId ? { ...o, status: nextStatus } : o,
        ),
      );
      setLiveStream({
        orderId,
        status: nextStatus,
        timeline: nextTimeline,
      });
      setDetailTimeline({
        orderId,
        timeline: nextTimeline,
      });
    } catch {
      if (mountedRef.current) {
        setError("Network error while advancing order stage.");
      }
    } finally {
      if (mountedRef.current) setAdvancingId(null);
    }
  }

  async function handleReorder(orderId: string, replaceCart = false) {
    if (reorderingId) return;
    setReorderingId(orderId);
    setError(null);
    setReorderConflictId(null);
    setReorderFeedback(null);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/reorder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(replaceCart ? { replace_cart: true } : {}),
      });
      const body = await res.json().catch(() => null);
      if (!mountedRef.current) return;

      if (!res.ok) {
        if (res.status === 409 || body?.error?.code === "DIFFERENT_RESTAURANT") {
          setReorderConflictId(orderId);
          return;
        }
        setError(body?.error?.message ?? "Could not reorder items.");
        return;
      }

      setReorderFeedback({
        order_id: body.order_id,
        restaurant_name: body.restaurant_name,
        added: body.added ?? [],
        skipped: body.skipped ?? [],
      });
    } catch {
      if (mountedRef.current) setError("Network error while reordering.");
    } finally {
      if (mountedRef.current) setReorderingId(null);
    }
  }

  async function fetchReceiptMarkdown(orderId: string): Promise<string | null> {
    const res = await fetch(
      `/api/orders/${encodeURIComponent(orderId)}/receipt?format=markdown`,
    );
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setReceiptNotice(body?.error?.message ?? "Could not export receipt.");
      return null;
    }
    return res.text();
  }

  async function copyReceiptMarkdown(orderId: string) {
    if (receiptActionBusy) return;
    setReceiptActionBusy("copy");
    setReceiptNotice(null);
    try {
      const markdown = await fetchReceiptMarkdown(orderId);
      if (!markdown || !mountedRef.current) return;
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        setReceiptNotice("Clipboard unavailable. Use Download .md instead.");
        return;
      }
      await navigator.clipboard.writeText(markdown);
      setCopiedReceipt(true);
      if (receiptCopyTimerRef.current) clearTimeout(receiptCopyTimerRef.current);
      receiptCopyTimerRef.current = setTimeout(() => setCopiedReceipt(false), 1800);
    } catch {
      if (mountedRef.current) {
        setReceiptNotice("Could not copy receipt. Use Download .md instead.");
      }
    } finally {
      if (mountedRef.current) setReceiptActionBusy(null);
    }
  }

  async function downloadReceiptMarkdown(orderId: string) {
    if (receiptActionBusy) return;
    setReceiptActionBusy("download");
    setReceiptNotice(null);
    try {
      const markdown = await fetchReceiptMarkdown(orderId);
      if (!markdown || !mountedRef.current) return;
      const safeId = orderId.replace(/[^a-zA-Z0-9_-]/g, "");
      const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `twiggy-receipt-${safeId}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      if (mountedRef.current) {
        setReceiptNotice("Could not download receipt.");
      }
    } finally {
      if (mountedRef.current) setReceiptActionBusy(null);
    }
  }

  async function downloadReceiptJson(orderId: string) {
    if (receiptActionBusy) return;
    setReceiptActionBusy("download-json");
    setReceiptNotice(null);
    try {
      const res = await fetch(
        `/api/orders/${encodeURIComponent(orderId)}/receipt`,
      );
      const body = await res.json().catch(() => null);
      if (!res.ok || !body) {
        if (mountedRef.current) {
          setReceiptNotice(body?.error?.message ?? "Could not export JSON receipt.");
        }
        return;
      }
      if (!mountedRef.current) return;
      const safeId = orderId.replace(/[^a-zA-Z0-9_-]/g, "");
      const blob = new Blob([JSON.stringify(body, null, 2)], {
        type: "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `twiggy-receipt-${safeId}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      if (mountedRef.current) {
        setReceiptNotice("Could not download JSON receipt.");
      }
    } finally {
      if (mountedRef.current) setReceiptActionBusy(null);
    }
  }

  async function copyOrderId(orderId: string) {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(orderId);
      setCopiedOrderId(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedOrderId(false), 1600);
    } catch {
      // Clipboard denied or unavailable; fail quietly.
    }
  }

  const activeTimeline = useMemo<TimelineEvent[]>(() => {
    if (!selected) return [];
    const streamEvents =
      liveStream?.orderId === selected.order_id ? liveStream.timeline : [];
    const receiptEvents =
      detailTimeline?.orderId === selected.order_id ? detailTimeline.timeline : [];
    if (streamEvents.length > receiptEvents.length) {
      return streamEvents;
    }
    return receiptEvents.length > 0 ? receiptEvents : streamEvents;
  }, [selected, liveStream, detailTimeline]);

  const budgetStats = useMemo(() => {
    if (!analytics) return null;
    const nonCancelled = Math.max(0, analytics.total_orders - analytics.cancelled_orders);
    if (nonCancelled === 0) {
      return { rateLabel: "—", detail: `Target ≤ ₹${analytics.default_budget}` };
    }
    const pct = Math.round((analytics.within_budget_count / nonCancelled) * 100);
    return {
      rateLabel: `${pct}%`,
      detail: `${analytics.within_budget_count} of ${nonCancelled} ≤ ₹${analytics.default_budget}`,
    };
  }, [analytics]);

  const topKitchen = analytics?.top_restaurants[0] ?? null;

  return (
    <div className="canvas-atmosphere relative min-h-screen text-fg">
      <div className="depth-grid pointer-events-none fixed inset-0 opacity-40" aria-hidden="true" />
      <AppHeader authed={authed} />

      <main id="main-content" className="relative mx-auto max-w-[1200px] space-y-8 px-4 py-10 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[clamp(2rem,4vw,3rem)] font-semibold leading-tight tracking-[-0.025em] text-fg">
              Orders
            </h1>
            <p className="mt-1.5 text-[16px] text-fg-secondary">
              Spend analytics, live SSE order timelines, 1-click guardrailed reorders, and receipts.
            </p>
          </div>
          {authed === true && (
            <button
              type="button"
              disabled={refreshing}
              onClick={handleRefresh}
              className="glass-card inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[13px] font-semibold text-fg transition-colors hover:border-border-strong disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
                strokeWidth={2}
              />
              {refreshing ? "Refreshing..." : "Refresh"}
            </button>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/35 bg-danger-soft px-4 py-3 text-[14px] text-danger backdrop-blur-md"
          >
            <span className="inline-flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
              <span>{error}</span>
            </span>
            <button
              type="button"
              onClick={handleRefresh}
              className="rounded-lg border border-danger/40 bg-bg/70 px-3 py-1 text-[12px] font-semibold text-fg hover:bg-surface-2"
            >
              Retry
            </button>
          </div>
        )}

        {reorderFeedback && (
          <div
            role="status"
            aria-live="polite"
            className="glass-panel space-y-3 rounded-2xl border border-ok/35 bg-ok-soft/40 p-4 text-[13px]"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-semibold text-fg">
                <Check className="h-4 w-4 text-ok" strokeWidth={2.2} />
                <span>
                  {reorderFeedback.added.length > 0
                    ? `Added ${reorderFeedback.added.length} ${
                        reorderFeedback.added.length === 1 ? "dish" : "dishes"
                      } from ${reorderFeedback.restaurant_name} to your cart`
                    : `No items from ${reorderFeedback.restaurant_name} could be reordered`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {reorderFeedback.added.length > 0 && (
                  <Link
                    href="/"
                    className="ember-btn inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12px] font-semibold text-white"
                  >
                    <span>Open Concierge</span>
                    <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => setReorderFeedback(null)}
                  aria-label="Dismiss reorder notice"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border text-fg-secondary hover:text-fg"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
              </div>
            </div>

            {reorderFeedback.added.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {reorderFeedback.added.map((item) => (
                  <span
                    key={item.dish_id}
                    className="rounded-lg border border-ok/30 bg-bg/60 px-2.5 py-1 font-mono text-[11px] text-fg"
                  >
                    {item.quantity}× {item.name} (₹{item.price})
                  </span>
                ))}
              </div>
            )}

            {reorderFeedback.skipped.length > 0 && (
              <div className="space-y-1 rounded-xl border border-warn/35 bg-warn-soft/50 p-3">
                <p className="font-mono text-[11px] font-semibold text-warn">
                  Skipped by safety guardrails ({reorderFeedback.skipped.length})
                </p>
                <ul className="space-y-1 text-[12px] text-fg-secondary">
                  {reorderFeedback.skipped.map((item) => (
                    <li key={item.dish_id} className="font-mono">
                      {item.name}: <span className="text-warn">{item.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {reorderConflictId && (
          <div
            role="alert"
            className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warn/45 bg-warn-soft/50 p-4 text-[13px]"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" strokeWidth={2} />
              <div>
                <p className="font-semibold text-fg">Cart holds dishes from another kitchen</p>
                <p className="mt-0.5 text-fg-secondary">
                  Replace your current cart with the safe items from this past order?
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={Boolean(reorderingId)}
                onClick={() => void handleReorder(reorderConflictId, true)}
                className="ember-btn h-9 rounded-lg px-3.5 text-[12px] font-semibold text-white disabled:opacity-50"
              >
                {reorderingId === reorderConflictId ? "Replacing..." : "Replace cart & reorder"}
              </button>
              <button
                type="button"
                onClick={() => setReorderConflictId(null)}
                className="glass-card h-9 rounded-lg px-3 text-[12px] font-medium text-fg-secondary hover:text-fg"
              >
                Keep current cart
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="space-y-6" aria-busy="true" aria-label="Loading orders">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {[0, 1, 2, 3, 4].map((n) => (
                <div key={n} className="glass-card h-20 rounded-2xl p-4" />
              ))}
            </div>
            <div className="grid gap-6 md:grid-cols-12">
              <div className="space-y-3 md:col-span-5">
                {[0, 1, 2].map((n) => (
                  <div key={n} className="glass-card space-y-2.5 rounded-2xl p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="h-4 w-36 rounded bg-surface-3/80" />
                      <div className="h-5 w-20 rounded-md bg-surface-2/80" />
                    </div>
                    <div className="h-3 w-48 rounded bg-surface-2/60" />
                  </div>
                ))}
              </div>
              <div className="space-y-4 md:col-span-7">
                <div className="glass-panel space-y-4 rounded-2xl p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-2">
                      <div className="h-3 w-28 rounded bg-surface-2/70" />
                      <div className="h-5 w-44 rounded bg-surface-3/80" />
                    </div>
                    <div className="h-6 w-20 rounded-md bg-surface-2/80" />
                  </div>
                  <div className="thinking-shimmer w-full" />
                </div>
                <div className="glass-card h-44 rounded-2xl p-6" />
              </div>
            </div>
          </div>
        ) : authed === false ? (
          <div className="glass-panel flex flex-col items-start justify-between gap-4 rounded-2xl p-7 sm:flex-row sm:items-center sm:p-8">
            <div className="space-y-1">
              <h2 className="text-[18px] font-semibold text-fg">Sign in to view your orders</h2>
              <p className="text-[14px] text-fg-secondary">
                Your live order timeline, analytics, and receipts are scoped to your authenticated account.
              </p>
            </div>
            <Link
              href="/login"
              className="ember-btn inline-flex h-11 shrink-0 items-center rounded-xl px-5 text-[14px] font-semibold text-white"
            >
              Sign in
            </Link>
          </div>
        ) : orders.length === 0 ? (
          <div className="glass-panel rounded-2xl p-10 text-center sm:p-12">
            <p className="text-[16px] font-semibold text-fg">No orders yet</p>
            <p className="mt-1.5 text-[14px] text-fg-secondary">
              Pick a safe meal with Genie and place your first order.
            </p>
            <Link
              href="/"
              className="ember-btn mt-5 inline-flex h-10 items-center rounded-xl px-5 text-[14px] font-semibold text-white"
            >
              Open Concierge
            </Link>
          </div>
        ) : (
          <div className="space-y-5">
            {analytics && (
              <section
                aria-label="Order analytics summary"
                className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
              >
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-[12px] font-medium text-fg-muted">Total orders</p>
                  <p className="mt-1.5 font-mono text-[22px] font-semibold text-fg tabular-nums">
                    {analytics.total_orders}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-fg-secondary tabular-nums">
                    {analytics.active_orders} active, {analytics.delivered_orders} delivered
                  </p>
                </div>

                <div className="glass-card rounded-2xl p-4">
                  <p className="text-[12px] font-medium text-fg-muted">Total spend</p>
                  <p className="mt-1.5 font-mono text-[22px] font-semibold text-saffron tabular-nums">
                    ₹{analytics.total_spend.toLocaleString("en-IN")}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-fg-secondary tabular-nums">
                    {analytics.cancelled_orders} cancelled excluded
                  </p>
                </div>

                <div className="glass-card rounded-2xl p-4">
                  <p className="text-[12px] font-medium text-fg-muted">Avg order value</p>
                  <p className="mt-1.5 font-mono text-[22px] font-semibold text-fg tabular-nums">
                    ₹{analytics.avg_order_value.toLocaleString("en-IN")}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-fg-secondary tabular-nums">
                    {analytics.avg_eta_minutes !== null
                      ? `${analytics.avg_eta_minutes}m avg ETA`
                      : "No completed ETA"}
                  </p>
                </div>

                <div className="glass-card rounded-2xl p-4">
                  <p className="text-[12px] font-medium text-fg-muted">Within-budget rate</p>
                  <p className="mt-1.5 font-mono text-[22px] font-semibold text-ok tabular-nums">
                    {budgetStats?.rateLabel ?? "—"}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-fg-secondary tabular-nums">
                    {budgetStats?.detail ?? "—"}
                  </p>
                </div>

                <div className="glass-card col-span-2 rounded-2xl p-4 sm:col-span-1">
                  <p className="text-[12px] font-medium text-fg-muted">Top kitchen</p>
                  <p className="mt-1.5 truncate text-[16px] font-semibold text-fg">
                    {topKitchen?.restaurant_name ?? "—"}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-fg-secondary tabular-nums">
                    {topKitchen
                      ? `${topKitchen.orders} ${topKitchen.orders === 1 ? "order" : "orders"}, ₹${topKitchen.spend.toLocaleString("en-IN")}`
                      : "No orders yet"}
                  </p>
                </div>
              </section>
            )}

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div
                className="flex flex-wrap items-center gap-2"
                role="group"
                aria-label="Filter orders by status"
              >
                {(
                  [
                    { id: "ALL", label: "All" },
                    { id: "ACTIVE", label: "Active" },
                    { id: "DELIVERED", label: "Delivered" },
                    { id: "CANCELLED", label: "Cancelled" },
                  ] as const
                ).map((item) => {
                  const pressed = filter === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={pressed}
                      onClick={() => setFilter(item.id)}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-[13px] font-semibold transition-colors ${
                        pressed
                          ? "border-saffron/60 bg-surface-2 text-fg"
                          : "border-border bg-surface/50 text-fg-secondary hover:border-border-strong hover:text-fg"
                      }`}
                    >
                      <span>{item.label}</span>
                      <span className="font-mono text-[11px] text-fg-muted tabular-nums">
                        {filterCounts[item.id]}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="recessed-well relative flex h-10 w-full items-center rounded-xl px-3 sm:max-w-[300px]">
                <Search className="mr-2 h-4 w-4 shrink-0 text-fg-muted" strokeWidth={1.8} />
                <input
                  type="search"
                  aria-label="Search orders by ID, kitchen, or dish"
                  placeholder="Search order ID, kitchen, dish..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-transparent text-[13px] text-fg placeholder:text-fg-muted focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery("")}
                    className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted hover:text-fg"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2} />
                  </button>
                )}
              </div>
            </div>

            {filteredOrders.length === 0 ? (
              <div className="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl p-6">
                <p className="text-[14px] text-fg-secondary">
                  No orders match your search or selected status filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setFilter("ALL");
                    setSearchQuery("");
                  }}
                  className="glass-card h-9 rounded-xl px-4 text-[13px] font-semibold text-saffron"
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <div className="grid gap-6 md:grid-cols-12">
                <div className="min-w-0 space-y-3 md:col-span-5">
                  {filteredOrders.map((o) => {
                    const isSelected = selected?.order_id === o.order_id;
                    const displayStatus =
                      isSelected && liveStream?.orderId === o.order_id
                        ? liveStream.status
                        : o.status;
                    return (
                      <button
                        key={o.order_id}
                        type="button"
                        aria-current={isSelected ? "true" : undefined}
                        onClick={() => selectOrder(o)}
                        className={`w-full rounded-2xl p-4 text-left transition-colors ${
                          isSelected
                            ? "glass-panel border-flame/60 bg-surface-2"
                            : "glass-card"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[15px] font-semibold text-fg">
                            {o.restaurant_name}
                          </span>
                          <StatusPill
                            label={displayStatus.replaceAll("_", " ")}
                            tone={
                              displayStatus === "CANCELLED"
                                ? "danger"
                                : displayStatus === "DELIVERED"
                                  ? "ok"
                                  : "flame"
                            }
                          />
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[12px] text-fg-muted tabular-nums">
                          <span>
                            ₹{o.total} for {o.items.length}{" "}
                            {o.items.length === 1 ? "item" : "items"}, {o.eta_minutes}m ETA
                          </span>
                          <span>{formatOrderDate(o.created_at)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {selected && (
                  <div className="min-w-0 space-y-4 md:col-span-7">
                    <RouteTracker
                      key={selected.order_id}
                      orderId={selected.order_id}
                      restaurantName={selected.restaurant_name}
                      status={
                        liveStream?.orderId === selected.order_id
                          ? liveStream.status
                          : selected.status
                      }
                      etaMinutes={selected.eta_minutes}
                      total={selected.total}
                      timeline={activeTimeline}
                      cancelling={cancellingId === selected.order_id}
                      onCancel={() => cancel(selected.order_id)}
                      advancing={advancingId === selected.order_id}
                      onAdvance={() => advanceStage(selected.order_id)}
                    />

                    <section className="glass-panel rounded-2xl p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold text-fg">
                          <Clock className="h-4 w-4 text-saffron" strokeWidth={1.8} />
                          Status timeline
                        </h2>
                        <button
                          type="button"
                          disabled={reorderingId === selected.order_id}
                          onClick={() => void handleReorder(selected.order_id, false)}
                          className="ember-btn inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[12px] font-semibold text-white disabled:opacity-50"
                        >
                          <RotateCcw
                            className={`h-3.5 w-3.5 ${
                              reorderingId === selected.order_id
                                ? "animate-spin motion-reduce:animate-none"
                                : ""
                            }`}
                            strokeWidth={2}
                          />
                          <span>
                            {reorderingId === selected.order_id
                              ? "Reordering..."
                              : "Reorder safe items"}
                          </span>
                        </button>
                      </div>

                      {loadingReceipt && activeTimeline.length === 0 ? (
                        <div className="mt-3 space-y-2" aria-busy="true">
                          <div className="h-4 w-48 rounded bg-surface-2/80" />
                          <div className="h-4 w-40 rounded bg-surface-2/60" />
                        </div>
                      ) : activeTimeline.length === 0 ? (
                        <p className="mt-3 text-[13px] text-fg-muted">
                          No timeline transitions recorded yet.
                        </p>
                      ) : (
                        <ol className="mt-4 space-y-2.5 border-l border-border-strong pl-4">
                          {activeTimeline.map((ev, idx) => (
                            <li
                              key={`${ev.to}-${ev.at}-${idx}`}
                              className="relative flex flex-wrap items-center justify-between gap-2 text-[13px]"
                            >
                              <span
                                className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border border-saffron bg-flame"
                                aria-hidden="true"
                              />
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-[12px] font-semibold text-fg">
                                  {ev.to.replaceAll("_", " ")}
                                </span>
                                {ev.from && (
                                  <span className="font-mono text-[11px] text-fg-muted">
                                    from {ev.from.replaceAll("_", " ")}
                                  </span>
                                )}
                                {ev.actor && (
                                  <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-fg-secondary">
                                    {ev.actor}
                                  </span>
                                )}
                              </div>
                              <span className="font-mono text-[11px] text-fg-muted tabular-nums">
                                {formatEventTime(ev.at)}
                              </span>
                            </li>
                          ))}
                        </ol>
                      )}
                    </section>

                    <section className="ticket-float receipt-edge rounded-t-2xl p-6 pb-8 text-[14px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-[16px] font-semibold text-[#1b1714]">Order summary</h2>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={Boolean(receiptActionBusy)}
                            onClick={() => void copyReceiptMarkdown(selected.order_id)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1a110d]/15 bg-white/70 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#4c3c31] transition-colors hover:bg-white disabled:opacity-50"
                          >
                            {copiedReceipt ? (
                              <>
                                <Check className="h-3 w-3 text-[#117c46]" strokeWidth={2.2} />
                                <span>Copied MD</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" strokeWidth={1.8} />
                                <span>Copy receipt</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(receiptActionBusy)}
                            onClick={() => void downloadReceiptMarkdown(selected.order_id)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1a110d]/15 bg-white/70 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#4c3c31] transition-colors hover:bg-white disabled:opacity-50"
                          >
                            <Download className="h-3 w-3" strokeWidth={1.8} />
                            <span>Download .md</span>
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(receiptActionBusy)}
                            onClick={() => void downloadReceiptJson(selected.order_id)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1a110d]/15 bg-white/70 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#4c3c31] transition-colors hover:bg-white disabled:opacity-50"
                          >
                            <Download className="h-3 w-3" strokeWidth={1.8} />
                            <span>Download .json</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void copyOrderId(selected.order_id)}
                            aria-label={`Copy order ID ${selected.order_id}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1a110d]/15 bg-white/60 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#4c3c31] transition-colors hover:bg-white"
                          >
                            {copiedOrderId ? (
                              <>
                                <Check className="h-3 w-3 text-[#117c46]" strokeWidth={2.2} />
                                <span>Copied ID</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" strokeWidth={1.8} />
                                <span className="max-w-[120px] truncate">{selected.order_id}</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                      {receiptNotice && (
                        <p className="mt-2 rounded-lg border border-[#b63412]/30 bg-[#b63412]/10 px-2.5 py-1.5 font-mono text-[11px] text-[#9e2d12]">
                          {receiptNotice}
                        </p>
                      )}
                      <p className="mt-1 font-mono text-[11px] text-[#6d594a]">
                        Placed {formatOrderDate(selected.created_at)}
                      </p>
                      <ul className="mt-4 space-y-2.5 border-t border-[#1a110d]/15 pt-4">
                        {selected.items.map((item) => (
                          <li key={item.dish_id} className="flex justify-between gap-4">
                            <span className="text-[#4c3c31]">
                              <span className="font-mono font-semibold text-[#1a110d] tabular-nums">
                                {item.quantity}×
                              </span>{" "}
                              {item.name}
                            </span>
                            <span className="font-mono font-semibold text-[#1a110d] tabular-nums">
                              ₹{item.price * item.quantity}
                            </span>
                          </li>
                        ))}
                        <li className="ticket-seam-dark flex justify-between pt-3 text-[16px] font-semibold text-[#1b1714]">
                          <span>Total</span>
                          <span className="font-mono tabular-nums">₹{selected.total}</span>
                        </li>
                      </ul>
                      <p className="mt-4 font-mono text-[12px] text-[#6d594a]">
                        Delivering to {selected.address}
                      </p>
                    </section>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
