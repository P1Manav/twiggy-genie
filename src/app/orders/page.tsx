"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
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
    <div className="canvas-atmosphere relative min-h-screen text-fg">
      <div className="depth-grid pointer-events-none fixed inset-0 opacity-40" aria-hidden="true" />
      <AppHeader authed={error !== "Sign in to view your orders."} />

      <main id="main-content" className="relative mx-auto max-w-[1200px] space-y-8 px-4 py-10 sm:px-6">
        <div>
          <h1 className="text-[clamp(2rem,4vw,3rem)] font-bold leading-tight tracking-[-0.03em] text-fg">
            Orders
          </h1>
          <p className="mt-1.5 text-[16px] text-fg-secondary">
            Live kitchen status updates stream automatically over SSE.
          </p>
        </div>

        {error && (
          <div className="flex items-start gap-2.5 rounded-xl border border-danger/35 bg-danger-soft px-4 py-3 text-[14px] text-danger backdrop-blur-md">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
            <span>
              {error}{" "}
              <Link href="/login" className="font-semibold underline">
                Sign in
              </Link>
            </span>
          </div>
        )}

        {loading ? (
          <p className="text-[15px] text-fg-muted">Loading orders...</p>
        ) : orders.length === 0 ? (
          <div className="glass-panel rounded-2xl p-12 text-center text-[15px] text-fg-secondary">
            No orders yet. Start in{" "}
            <Link href="/" className="font-semibold text-saffron hover:underline">
              Concierge
            </Link>
            .
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-12">
            <div className="space-y-3 md:col-span-5">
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
                    className={`w-full rounded-2xl p-4 text-left transition-all ${
                      selected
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
                    <p className="mt-1.5 font-mono text-[12px] text-fg-muted tabular-nums">
                      ₹{o.total} for {o.items.length} item(s), {o.eta_minutes}m ETA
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

                <section className="ticket-float receipt-edge rounded-t-2xl p-6 pb-8 text-[14px]">
                  <h2 className="text-[16px] font-bold text-[#1a110d]">Order summary</h2>
                  <ul className="mt-4 space-y-2.5 border-t border-[#1a110d]/15 pt-4">
                    {active.items.map((item) => (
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
                      <span className="font-mono tabular-nums">₹{active.total}</span>
                    </li>
                  </ul>
                  <p className="mt-4 font-mono text-[12px] text-[#6d594a]">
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
