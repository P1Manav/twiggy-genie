"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check, Copy, RefreshCw } from "lucide-react";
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

export default function OrdersPage() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [liveStream, setLiveStream] = useState<{
    orderId: string;
    status: string;
    timeline: Array<{ to: string; at: string }>;
  } | null>(null);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>("ALL");
  const [copiedOrderId, setCopiedOrderId] = useState(false);

  const mountedRef = useRef(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const applyOrdersResult = useCallback(
    (result: {
      authed: boolean;
      orders?: OrderSummary[];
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
      setLoading(false);
      setRefreshing(false);
    },
    [],
  );

  const fetchOrders = useCallback(async () => {
    try {
      const res = await fetch("/api/orders");
      if (res.status === 401) {
        return { authed: false, error: null };
      }
      if (!res.ok) {
        return { authed: true, error: "Failed to fetch orders." };
      }
      const body = await res.json();
      return {
        authed: true,
        orders: (body.orders ?? []) as OrderSummary[],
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
    if (filter === "ALL") return orders;
    if (filter === "ACTIVE") {
      return orders.filter((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED");
    }
    return orders.filter((o) => o.status === filter);
  }, [orders, filter]);

  const selected = useMemo(() => {
    if (filteredOrders.length === 0) return null;
    return filteredOrders.find((o) => o.order_id === selectedId) ?? filteredOrders[0] ?? null;
  }, [filteredOrders, selectedId]);

  const activeSelectedId = selected?.order_id ?? null;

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

  return (
    <div className="canvas-atmosphere relative min-h-screen text-fg">
      <div className="depth-grid pointer-events-none fixed inset-0 opacity-40" aria-hidden="true" />
      <AppHeader authed={authed} />

      <main id="main-content" className="relative mx-auto max-w-[1200px] space-y-8 px-4 py-10 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[clamp(2rem,4vw,3rem)] font-bold leading-tight tracking-[-0.03em] text-fg">
              Orders
            </h1>
            <p className="mt-1.5 text-[16px] text-fg-secondary">
              Live kitchen status updates stream automatically over SSE.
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

        {loading ? (
          <div className="grid gap-6 md:grid-cols-12" aria-busy="true" aria-label="Loading orders">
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
        ) : authed === false ? (
          <div className="glass-panel flex flex-col items-start justify-between gap-4 rounded-2xl p-7 sm:flex-row sm:items-center sm:p-8">
            <div className="space-y-1">
              <h2 className="text-[18px] font-bold text-fg">Sign in to view your orders</h2>
              <p className="text-[14px] text-fg-secondary">
                Your live order timeline and receipts are scoped to your authenticated account.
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
                        ? "border-saffron/60 bg-surface-2 text-fg shadow-[inset_0_1px_0_rgba(255,232,204,0.14)]"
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

            {filteredOrders.length === 0 ? (
              <div className="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl p-6">
                <p className="text-[14px] text-fg-secondary">
                  No orders match the selected filter.
                </p>
                <button
                  type="button"
                  onClick={() => setFilter("ALL")}
                  className="glass-card h-9 rounded-xl px-4 text-[13px] font-semibold text-saffron"
                >
                  Show all orders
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
                            ? "glass-panel border-flame/55 shadow-[0_18px_38px_-14px_rgba(255,81,38,0.36)]"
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
                      timeline={
                        liveStream?.orderId === selected.order_id
                          ? liveStream.timeline
                          : []
                      }
                      cancelling={cancellingId === selected.order_id}
                      onCancel={() => cancel(selected.order_id)}
                    />

                    <section className="ticket-float receipt-edge rounded-t-2xl p-6 pb-8 text-[14px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-[16px] font-bold text-[#1a110d]">Order summary</h2>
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
                              <span className="max-w-[140px] truncate">{selected.order_id}</span>
                            </>
                          )}
                        </button>
                      </div>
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
                        <li className="ticket-seam-dark flex justify-between pt-3 text-[16px] font-bold text-[#1a110d]">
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
