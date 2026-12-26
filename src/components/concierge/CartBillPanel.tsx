"use client";

import { memo, useState } from "react";
import Link from "next/link";
import {
  ArrowRightLeft,
  Check,
  Copy,
  Minus,
  Plus,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Terminal,
  Trash2,
} from "lucide-react";
import { RouteTracker } from "../MenuPrimitives";
import type { ActiveOrder, BudgetOptimizationData, CartData } from "./types";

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
  onAdvanceOrder?: (orderId: string) => Promise<void> | void;
  advancingOrder?: boolean;
  onCopyMcpUrl: () => void;
  mobilePreviewSlot?: React.ReactNode;
  conflictSlot?: React.ReactNode;
  className?: string;
  defaultBudget?: number;
  maxTotal?: number;
  onClearCart?: () => void;
  clearingCart?: boolean;
  pendingItemId?: string | null;
  budgetOptimization?: BudgetOptimizationData | null;
  onOptimizeBudget?: () => void;
  optimizingBudget?: boolean;
  onApplySwap?: (replaceDishId: string, withDishId: string) => void;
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
  onAdvanceOrder,
  advancingOrder = false,
  onCopyMcpUrl,
  mobilePreviewSlot,
  conflictSlot,
  className = "",
  defaultBudget,
  maxTotal,
  onClearCart,
  clearingCart = false,
  pendingItemId = null,
  budgetOptimization = null,
  onOptimizeBudget,
  optimizingBudget = false,
  onApplySwap,
}: CartBillPanelProps) {
  const [diners, setDiners] = useState(1);

  const effectiveBudget =
    maxTotal !== undefined && maxTotal > 0
      ? maxTotal
      : defaultBudget !== undefined && defaultBudget > 0
        ? defaultBudget
        : null;

  const cartTotal = cart?.total ?? 0;
  const rawBudgetPct =
    effectiveBudget !== null ? Math.round((cartTotal / effectiveBudget) * 100) : 0;
  const clampedBudgetPct = Math.min(100, Math.max(0, rawBudgetPct));
  const overBudget = effectiveBudget !== null && cartTotal > effectiveBudget;

  return (
    <aside className={`glass-panel min-h-0 min-w-0 flex-col overflow-y-auto rounded-2xl p-4 ${className}`}>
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
                ? "border border-border-strong bg-surface-2 text-fg"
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
          <div className="flex-1 rounded-2xl border border-border bg-bg-deep/60 p-4">
            <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
              <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold text-fg">
                <ShoppingBag className="h-4 w-4 text-fg-secondary" strokeWidth={1.6} />
                Your bill
              </h2>
              <div className="flex items-center gap-2.5">
                {cart && cart.items.length > 0 && onClearCart ? (
                  <button
                    type="button"
                    disabled={busy || clearingCart}
                    onClick={onClearCart}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-fg-muted transition-colors hover:text-danger disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                    {clearingCart ? "Clearing..." : "Clear cart"}
                  </button>
                ) : null}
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
                  {cart.items.map((item) => {
                    const isItemPending = pendingItemId === item.dish_id;
                    return (
                      <li
                        key={item.dish_id}
                        className={`flex items-center justify-between gap-2 py-3 transition-opacity ${
                          isItemPending ? "opacity-65" : ""
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[14px] font-medium text-fg">
                            {item.name}
                          </p>
                          <p className="font-mono text-[12px] text-fg-muted tabular-nums">
                            ₹{item.price}, {item.dish_id}
                            {isItemPending ? " · updating" : ""}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy || isItemPending || clearingCart}
                            onClick={() => onUpdateItem(item.dish_id, item.quantity - 1)}
                            aria-label={`Decrease quantity of ${item.name}`}
                            className="recessed-well flex h-9 w-9 items-center justify-center rounded-lg text-fg hover:border-border-strong disabled:opacity-50"
                          >
                            <Minus className="h-3.5 w-3.5" strokeWidth={2} />
                          </button>
                          <span className="w-6 text-center font-mono text-[14px] font-semibold tabular-nums">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            disabled={busy || isItemPending || clearingCart}
                            onClick={() => onUpdateItem(item.dish_id, item.quantity + 1)}
                            aria-label={`Increase quantity of ${item.name}`}
                            className="recessed-well flex h-9 w-9 items-center justify-center rounded-lg text-fg hover:border-border-strong disabled:opacity-50"
                          >
                            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                <div className="ticket-seam space-y-2.5 pt-4">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[14px] text-fg-secondary">Total</span>
                    <span className="font-mono text-[24px] font-semibold text-fg tabular-nums">
                      ₹{cart.total}
                    </span>
                  </div>

                  {effectiveBudget !== null ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                        <span className="text-fg-muted">
                          Budget ₹{effectiveBudget}
                        </span>
                        <span className={overBudget ? "font-semibold text-warn" : "text-fg-secondary"}>
                          {overBudget
                            ? `+₹${cartTotal - effectiveBudget} over`
                            : `₹${effectiveBudget - cartTotal} left (${rawBudgetPct}%)`}
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label="Budget utilization"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={clampedBudgetPct}
                        className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3"
                      >
                        <div
                          className={`h-full rounded-full transition-all duration-200 ${
                            overBudget
                              ? "bg-danger"
                              : rawBudgetPct >= 85
                                ? "bg-warn"
                                : "bg-ok"
                          }`}
                          style={{ width: `${clampedBudgetPct}%` }}
                        />
                      </div>
                    </div>
                  ) : null}

                  {cart.eta_minutes !== null ? (
                    <p className="font-mono text-[12px] text-fg-muted tabular-nums">
                      ETA {cart.eta_minutes} min, no tax or fee
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] text-fg-secondary">Split bill</span>
                      <div
                        role="group"
                        aria-label="Split bill among diners"
                        className="recessed-well inline-flex items-center rounded-lg p-0.5"
                      >
                        {[1, 2, 3, 4, 5, 6].map((n) => (
                          <button
                            key={n}
                            type="button"
                            aria-pressed={diners === n}
                            onClick={() => setDiners(n)}
                            className={`h-6 min-w-[24px] rounded-md px-1.5 font-mono text-[11px] font-semibold tabular-nums transition-colors ${
                              diners === n
                                ? "border border-border-strong bg-surface-2 text-fg"
                                : "text-fg-muted hover:text-fg"
                            }`}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                    </div>
                    <span className="font-mono text-[12px] font-semibold text-saffron tabular-nums">
                      ₹{Math.ceil(cart.total / diners)} / person
                    </span>
                  </div>
                </div>

                {cart.warnings.length > 0 ? (
                  <ul className="space-y-1 rounded-xl border border-warn/30 bg-warn-soft p-3 text-[12px] text-warn">
                    {cart.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                ) : null}

                {onOptimizeBudget ? (
                  <button
                    type="button"
                    disabled={busy || optimizingBudget || clearingCart}
                    onClick={onOptimizeBudget}
                    className="recessed-well flex h-9 w-full items-center justify-center gap-1.5 rounded-xl px-3 text-[12px] font-semibold text-saffron transition-colors hover:border-saffron/45 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" strokeWidth={1.9} />
                    {optimizingBudget ? "Checking safe swaps..." : "Optimize budget"}
                  </button>
                ) : null}

                {budgetOptimization ? (
                  <div className="space-y-2.5 rounded-xl border border-border-strong bg-surface/80 p-3 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-fg">
                        {budgetOptimization.within_budget
                          ? `Within ₹${budgetOptimization.target_budget} target`
                          : `Save toward ₹${budgetOptimization.target_budget}`}
                      </span>
                      <span className="font-mono text-[11px] text-fg-muted tabular-nums">
                        Now ₹{budgetOptimization.current_total}
                      </span>
                    </div>

                    {budgetOptimization.same_restaurant_swaps.length > 0 ? (
                      <ul className="space-y-2">
                        {budgetOptimization.same_restaurant_swaps.slice(0, 3).map((swap) => (
                          <li
                            key={`${swap.replace_dish_id}-${swap.with_dish.id}`}
                            className="flex items-center justify-between gap-2 rounded-lg border border-border bg-bg-deep/75 p-2"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-fg-secondary">
                                {swap.replace_dish_name} →{" "}
                                <span className="font-semibold text-fg">
                                  {swap.with_dish.name}
                                </span>
                              </p>
                              <p className="font-mono text-[11px] text-ok tabular-nums">
                                Save ₹{swap.savings_per_unit}/unit (₹{swap.with_dish.price})
                              </p>
                            </div>
                            {onApplySwap ? (
                              <button
                                type="button"
                                disabled={busy || pendingItemId !== null}
                                onClick={() =>
                                  onApplySwap(swap.replace_dish_id, swap.with_dish.id)
                                }
                                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-ok/35 bg-ok-soft px-2.5 text-[11px] font-semibold text-ok hover:bg-ok hover:text-white disabled:opacity-50"
                              >
                                <ArrowRightLeft className="h-3 w-3" strokeWidth={2} />
                                Swap
                              </button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[11px] text-fg-muted">
                        No cheaper safe dish swaps at this kitchen.
                      </p>
                    )}

                    {budgetOptimization.same_restaurant_swaps.length === 0 &&
                    budgetOptimization.cheaper_city_picks.length > 0 ? (
                      <div className="space-y-1 border-t border-border pt-2">
                        <p className="text-[11px] font-semibold text-fg-secondary">
                          Cheaper city picks
                        </p>
                        {budgetOptimization.cheaper_city_picks.slice(0, 2).map((pick) => (
                          <p
                            key={pick.id}
                            className="flex items-center justify-between gap-2 text-[11px] text-fg-muted"
                          >
                            <span className="truncate">
                              {pick.name} ({pick.restaurant_name})
                            </span>
                            <span className="shrink-0 font-mono text-saffron tabular-nums">
                              ₹{pick.price}
                            </span>
                          </p>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <button
                  type="button"
                  disabled={busy || clearingCart}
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
              advancing={advancingOrder}
              onAdvance={
                onAdvanceOrder
                  ? () => onAdvanceOrder(activeOrder.order_id)
                  : undefined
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
        <div className="space-y-4 rounded-2xl border border-border bg-bg-deep/60 p-5 lg:mt-4">
          <div className="flex items-center justify-between">
            <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold text-fg">
              <Terminal className="h-4 w-4 text-fg-secondary" strokeWidth={1.6} />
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
