"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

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

const STAGES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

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
      setError("Please log in to view your orders.");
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
          setError("Please log in to view your orders.");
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
  const activeStageIndex = active
    ? STAGES.indexOf((liveStatus ?? active.status) as (typeof STAGES)[number])
    : -1;

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-5 py-8">
      <header className="flex items-center gap-4 border-b border-stone-200 pb-4">
        <Link href="/" className="text-lg font-semibold text-stone-900">
          Twiggy Genie
        </Link>
        <nav className="flex gap-3 text-sm text-stone-600">
          <Link href="/" className="hover:text-stone-900">
            Chat
          </Link>
          <Link href="/orders" className="font-medium text-stone-900">
            Orders
          </Link>
          <Link href="/settings" className="hover:text-stone-900">
            Settings
          </Link>
        </nav>
      </header>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}{" "}
          <Link href="/login" className="underline">
            Log in
          </Link>
        </div>
      )}

      {loading ? (
        <p className="text-sm text-stone-500">Loading orders...</p>
      ) : orders.length === 0 ? (
        <div className="rounded-xl border border-stone-200 bg-white p-8 text-center text-sm text-stone-600">
          No orders yet. Start in{" "}
          <Link href="/" className="font-medium text-stone-900 underline">
            Genie chat
          </Link>
          .
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-5">
          <div className="space-y-2 md:col-span-2">
            {orders.map((o) => (
              <button
                key={o.order_id}
                type="button"
                onClick={() => {
                  setSelectedId(o.order_id);
                  setLiveStatus(o.status);
                }}
                className={`w-full rounded-xl border p-3.5 text-left transition ${
                  o.order_id === selectedId
                    ? "border-stone-900 bg-white shadow-xs"
                    : "border-stone-200 bg-white/70 hover:border-stone-400"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-stone-900">
                    {o.restaurant_name}
                  </span>
                  <span className="rounded bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-700">
                    {o.order_id === selectedId && liveStatus ? liveStatus : o.status}
                  </span>
                </div>
                <p className="mt-1 text-xs text-stone-500">
                  ₹{o.total} · {o.items.length} item(s) · ETA {o.eta_minutes}m
                </p>
              </button>
            ))}
          </div>

          {active && (
            <section className="space-y-4 rounded-xl border border-stone-200 bg-white p-5 md:col-span-3">
              <div className="flex items-start justify-between">
                <div>
                  <h1 className="text-lg font-semibold text-stone-900">
                    {active.restaurant_name}
                  </h1>
                  <p className="font-mono text-xs text-stone-500">{active.order_id}</p>
                </div>
                {(liveStatus ?? active.status) === "PLACED" ||
                (liveStatus ?? active.status) === "ACCEPTED" ? (
                  <button
                    type="button"
                    onClick={() => cancel(active.order_id)}
                    className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    Cancel order
                  </button>
                ) : null}
              </div>

              {(liveStatus ?? active.status) === "CANCELLED" ? (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                  Order cancelled.
                </p>
              ) : (
                <ol className="flex flex-wrap gap-2">
                  {STAGES.map((stage, idx) => (
                    <li
                      key={stage}
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        idx <= activeStageIndex
                          ? "bg-emerald-700 text-white"
                          : "bg-stone-100 text-stone-500"
                      }`}
                    >
                      {stage.replaceAll("_", " ")}
                    </li>
                  ))}
                </ol>
              )}

              <div className="space-y-1 border-t border-stone-100 pt-3 text-sm">
                {active.items.map((item) => (
                  <div key={item.dish_id} className="flex justify-between">
                    <span className="text-stone-700">
                      {item.quantity} × {item.name}
                    </span>
                    <span className="font-medium text-stone-900">
                      ₹{item.price * item.quantity}
                    </span>
                  </div>
                ))}
                <div className="flex justify-between border-t border-stone-100 pt-2 font-semibold">
                  <span>Total</span>
                  <span>₹{active.total}</span>
                </div>
                <p className="pt-1 text-xs text-stone-500">
                  Delivering to: {active.address}
                </p>
              </div>

              {timeline.length > 0 && (
                <div className="border-t border-stone-100 pt-3">
                  <p className="mb-1.5 text-xs font-medium text-stone-500">
                    Live timeline
                  </p>
                  <ul className="space-y-1 text-xs text-stone-600">
                    {timeline.map((ev, idx) => (
                      <li key={idx} className="flex justify-between">
                        <span>{ev.to}</span>
                        <span>{new Date(ev.at).toLocaleTimeString()}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </main>
  );
}
