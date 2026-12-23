"use client";

import { memo } from "react";
import Link from "next/link";
import { Check, Copy, Minus, Plus, RefreshCw, ShoppingBag, Terminal } from "lucide-react";
import { RouteTracker } from "../MenuPrimitives";
import type { ActiveOrder, CartData } from "./types";

interface CartBillPanelProps {
  rightTab: "bill" | "track" | "mcp";
  onTabChange: (tab: "bill" | "track" | "mcp") => void;
  itemCount: number;
  authed: boolean | null;
  cart: CartData | null;
  cartError: string | null;
  busy: boolean;
  activeOrder: ActiveOrder | null;
  copiedMcp: boolean;
  mcpUrl: string;
  onRefreshCart: () => void;
  onUpdateItem: (dishId: string, quantity: number) => void;
  onManualPreview: () => void;
  onCancelOrder: (orderId: string) => Promise<void> | void;
  onCopyMcpUrl: () => void;
  mobilePreviewSlot?: React.ReactNode;
  conflictSlot?: React.ReactNode;
  className?: string;
}

export const CartBillPanel = memo(function CartBillPanel({
  rightTab,
  onTabChange,
  itemCount,
  authed,
  cart,
  cartError,
  busy,
  activeOrder,
  copiedMcp,
  mcpUrl,
  onRefreshCart,
  onUpdateItem,
  onManualPreview,
  onCancelOrder,
  onCopyMcpUrl,
  mobilePreviewSlot,
  conflictSlot,
  className = "",
}: CartBillPanelProps) {
  return (
    <aside className={`glass-panel min-h-0 min-w-0 flex-col overflow-y-auto rounded-3xl p-4 ${className}`}>
      <div className="recessed-well hidden rounded-xl p-1 text-[13px] lg:flex" role="tablist" aria-label="Order and MCP panel">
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
            role="tab"
            aria-selected={rightTab === tab.id}
            onClick={() => onTabChange(tab.id)}
            className={`flex-1 rounded-lg py-1.5 font-semibold transition-colors ${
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
        <div className="flex flex-1 flex-col gap-4 lg:mt-4">
          {conflictSlot}
          {mobilePreviewSlot ? (
            <div className="lg:hidden">{mobilePreviewSlot}</div>
          ) : null}
          <div className="flex-1 rounded-2xl border border-border bg-[#150e0b]/60 p-4">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold text-fg">
              <ShoppingBag className="h-4 w-4 text-saffron" strokeWidth={1.9} />
              Your bill
            </h2>
            {authed && (
              <button
                type="button"
                onClick={onRefreshCart}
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
                        onClick={() => onUpdateItem(item.dish_id, item.quantity - 1)}
                        aria-label={`Decrease quantity of ${item.name}`}
                        className="recessed-well flex h-9 w-9 items-center justify-center rounded-lg text-fg hover:border-border-strong"
                      >
                        <Minus className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                      <span className="w-6 text-center font-mono text-[14px] font-semibold tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateItem(item.dish_id, item.quantity + 1)}
                        aria-label={`Increase quantity of ${item.name}`}
                        className="recessed-well flex h-9 w-9 items-center justify-center rounded-lg text-fg hover:border-border-strong"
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
                {cart.eta_minutes !== null ? (
                  <p className="font-mono text-[12px] text-fg-muted tabular-nums">
                    ETA {cart.eta_minutes} min, no tax or fee
                  </p>
                ) : null}
              </div>

              {cart.warnings.length > 0 ? (
                <ul className="space-y-1 rounded-xl border border-warn/30 bg-warn-soft p-3 text-[12px] text-warn">
                  {cart.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              ) : null}

              <button
                type="button"
                disabled={busy}
                onClick={onManualPreview}
                className="ember-btn h-11 w-full rounded-xl px-4 text-[14px] font-semibold text-white disabled:opacity-50"
              >
                Review & checkout
              </button>
            </div>
          )}
          </div>
        </div>
      )}

      {rightTab === "track" && (
        <div className="space-y-3 lg:mt-4">
          {activeOrder ? (
            <RouteTracker
              key={activeOrder.order_id}
              orderId={activeOrder.order_id}
              restaurantName={activeOrder.restaurant_name}
              status={activeOrder.status}
              total={activeOrder.total}
              etaMinutes={activeOrder.eta_minutes}
              timeline={activeOrder.timeline}
              cancelling={busy}
              onCancel={() => onCancelOrder(activeOrder.order_id)}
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
        <div className="space-y-4 rounded-2xl border border-border bg-[#150e0b]/60 p-5 lg:mt-4">
          <div className="flex items-center justify-between">
            <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold text-fg">
              <Terminal className="h-4 w-4 text-saffron" strokeWidth={1.9} />
              Remote MCP
            </h2>
            <button
              type="button"
              onClick={onCopyMcpUrl}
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
  );
});
