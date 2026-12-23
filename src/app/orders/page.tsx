"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { RouteTracker } from "@/components/MenuPrimitives";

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

export default function OrdersPage() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<Array<{ to: string; at: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function fetchOrders() {
    setError(null);
    const res = await fetch("/api/orders");
    if (res.status === 401) {
      setError("Sign in to view your orders.");
      setLoading(false);
      return;
    }
    if (!res.ok) {
      setError("Failed to fetch orders.");
      setLoading(false);
      return;
    }
    const body = await res.json();
    const list = (body.orders ?? []) as OrderSummary[];
    setOrders(list);
    setSelectedId((prev) => prev ?? list[0]?.order_id ?? null);
    setLoading(false);
  }

  useEffect(() => {
    let active = true;
    fetch("/api/orders")
      .then(async (res) => {
        if (!active) return;
        if (res.status === 401) {
          setError("Sign in to view your orders.");
          setLoading(false);
          return;
        }
        if (!res.ok) {
          setError("Failed to fetch orders.");
          setLoading(false);
          return;
        }
        const body = await res.json();
        const list = (body.orders ?? []) as OrderSummary[];
        setOrders(list);
        setSelectedId((prev) => prev ?? list[0]?.order_id ?? null);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError("Failed to fetch orders.");
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    const es = new EventSource(`/api/orders/${encodeURIComponent(selectedId)}/stream`);
    es.addEventListener("order", (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data);
        setLiveStatus(data.status);
        setTimeline(data.timeline ?? []);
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
  }, [selectedId]);

  async function cancel(orderId: string) {
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setError(body?.error?.message ?? "Could not cancel order.");
      return;
    }
    await fetchOrders();
  }

  const active = orders.find((o) => o.order_id === selectedId) ?? null;

  return (
    <div className="min-h-screen bg-paper text-ink">
      <AppHeader authed={error !== "Sign in to view your orders."} />

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
        <div>
          <h1 className="font-serif text-[36px] leading-tight tracking-[-0.02em] text-ink">
            Orders
          </h1>
          <p className="mt-1 text-[14px] text-ink-secondary">
            Live order updates stream automatically over SSE as each kitchen stage advances.
          </p>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-danger/20 bg-danger-soft px-4 py-3 text-[13px] text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.6} />
            <span>
              {error}{" "}
              <Link href="/login" className="font-medium underline">
                Sign in
              </Link>
            </span>
          </div>
        )}

        {loading ? (
          <p className="text-[14px] text-ink-muted">Loading orders</p>
        ) : orders.length === 0 ? (
          <div className="rounded-2xl border border-line bg-surface p-10 text-center text-[14px] text-ink-secondary">
            No orders yet. Start in{" "}
            <Link href="/" className="font-medium text-ink underline underline-offset-2">
              Concierge
            </Link>
            .
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-12">
            <div className="space-y-2 md:col-span-5">
              {orders.map((o) => {
                const selected = o.order_id === selectedId;
                const displayStatus = selected && liveStatus ? liveStatus : o.status;
                return (
                  <button
                    key={o.order_id}
                    type="button"
                    onClick={() => {
                      setSelectedId(o.order_id);
                      setLiveStatus(o.status);
                    }}
                    className={`w-full rounded-xl border p-4 text-left transition-colors ${
                      selected
                        ? "border-ink bg-surface"
                        : "border-line bg-surface/60 hover:border-line-strong hover:bg-surface"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[14px] font-medium text-ink">
                        {o.restaurant_name}
                      </span>
                      <span
                        className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[10px] font-medium ${
                          displayStatus === "CANCELLED"
                            ? "bg-danger-soft text-danger"
                            : displayStatus === "DELIVERED"
                              ? "bg-ok-soft text-ok"
                              : "bg-raised text-ink-secondary"
                        }`}
                      >
                        {displayStatus.replaceAll("_", " ")}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[12px] text-ink-muted tabular-nums">
                      ₹{o.total} · {o.items.length} item(s) · {o.eta_minutes}m
                    </p>
                  </button>
                );
              })}
            </div>

            {active && (
              <div className="space-y-4 md:col-span-7">
                <RouteTracker
                  orderId={active.order_id}
                  restaurantName={active.restaurant_name}
                  status={liveStatus ?? active.status}
                  etaMinutes={active.eta_minutes}
                  total={active.total}
                  timeline={timeline}
                  onCancel={() => void cancel(active.order_id)}
                />

                <section className="rounded-2xl border border-line bg-surface p-5 text-[13px]">
                  <h2 className="text-[14px] font-medium text-ink">Order summary</h2>
                  <ul className="mt-3 space-y-2 border-t border-line pt-3">
                    {active.items.map((item) => (
                      <li key={item.dish_id} className="flex justify-between gap-4">
                        <span className="text-ink-secondary">
                          <span className="font-mono text-ink tabular-nums">
                            {item.quantity}×
                          </span>{" "}
                          {item.name}
                        </span>
                        <span className="font-mono font-medium text-ink tabular-nums">
                          ₹{item.price * item.quantity}
                        </span>
                      </li>
                    ))}
                    <li className="flex justify-between border-t border-line pt-2.5 text-[14px] font-medium text-ink">
                      <span>Total</span>
                      <span className="font-mono tabular-nums">₹{active.total}</span>
                    </li>
                  </ul>
                  <p className="mt-3 text-[12px] text-ink-muted">
                    Delivering to {active.address}
                  </p>
                </section>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
