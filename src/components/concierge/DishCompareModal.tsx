"use client";

import { memo, useCallback, useEffect, useId, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Clock,
  Columns3,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Star,
  X,
} from "lucide-react";
import {
  SpiceMeter,
  StatusPill,
  VegMark,
  type DishCardData,
} from "../MenuPrimitives";
import type { CompareResultData } from "./types";

interface DishCompareModalProps {
  open: boolean;
  dishIds: string[];
  onClose: () => void;
  onAddDish?: (dish: DishCardData) => boolean | void | Promise<boolean | void>;
  cartQuantities?: Record<string, number>;
  busy?: boolean;
}

export const DishCompareModal = memo(function DishCompareModal({
  open,
  dishIds,
  onClose,
  onAddDish,
  cartQuantities,
  busy = false,
}: DishCompareModalProps) {
  const titleId = useId();
  const [data, setData] = useState<CompareResultData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [justAddedId, setJustAddedId] = useState<string | null>(null);

  const dishKey = dishIds.join(",");

  const loadComparison = useCallback(async (ids: string[], signal?: AbortSignal) => {
    if (ids.length < 2) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/discover/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({ dish_ids: ids.slice(0, 4) }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message ?? "Could not compare selected dishes.");
      }
      const parsed = (await res.json()) as CompareResultData;
      if (!signal?.aborted) {
        setData(parsed);
      }
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      if (!signal?.aborted) {
        setData(null);
        setError(err instanceof Error ? err.message : "Failed to compare dishes.");
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open || dishIds.length < 2) return;
    const controller = new AbortController();
    void loadComparison(dishIds, controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dishKey, loadComparison]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  async function handleAdd(item: CompareResultData["dishes"][number]) {
    if (!onAddDish || !item.safe || busy || addingId) return;
    setAddingId(item.id);
    try {
      const cardDish: DishCardData = {
        id: item.id,
        restaurant_id: item.restaurant_id,
        restaurant_name: item.restaurant_name,
        cuisine: item.cuisine,
        rating: item.rating,
        eta_minutes: item.eta_minutes,
        name: item.name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        spice_level: item.spice_level,
        allergens: item.allergens,
        price: item.price,
        prep_minutes: item.prep_minutes,
      };
      const result = await onAddDish(cardDish);
      if (result !== false) {
        setJustAddedId(item.id);
        setTimeout(() => {
          setJustAddedId((prev) => (prev === item.id ? null : prev));
        }, 1200);
      }
    } finally {
      setAddingId(null);
    }
  }

  if (!open) return null;

  const comparedDishes = data?.dishes ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="glass-panel animate-rise flex max-h-[90dvh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h2
              id={titleId}
              className="inline-flex items-center gap-2 text-[17px] font-semibold text-fg"
            >
              <Columns3 className="h-4.5 w-4.5 text-saffron" strokeWidth={1.8} />
              Side-by-side dish comparison
            </h2>
            <p className="mt-0.5 text-[12px] text-fg-muted">
              Live guardrail verification, spice, ETA, allergens, and pricing for{" "}
              {dishIds.length} selected dishes.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dish comparison"
            className="recessed-well flex h-9 w-9 items-center justify-center rounded-xl text-fg-secondary hover:border-border-strong hover:text-fg"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/35 bg-danger-soft px-4 py-3 text-[13px] text-danger"
            >
              <span className="inline-flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
                <span>{error}</span>
              </span>
              <button
                type="button"
                onClick={() => void loadComparison(dishIds)}
                className="rounded-lg border border-danger/40 bg-bg/80 px-3 py-1 text-[12px] font-semibold text-fg hover:bg-surface-2"
              >
                Retry
              </button>
            </div>
          ) : null}

          {loading || (!data && !error && dishIds.length >= 2) ? (
            <div
              className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
              aria-busy="true"
              aria-label="Comparing selected dishes"
            >
              {dishIds.map((id) => (
                <div
                  key={id}
                  className="glass-card space-y-3 rounded-2xl p-4"
                >
                  <div className="h-5 w-20 rounded bg-surface-3/80" />
                  <div className="h-5 w-40 rounded bg-surface-3/80" />
                  <div className="thinking-shimmer w-full" />
                  <div className="h-20 rounded-xl bg-surface-2/60" />
                </div>
              ))}
            </div>
          ) : comparedDishes.length > 0 ? (
            <>
              {data?.warnings && data.warnings.length > 0 ? (
                <ul className="space-y-1 rounded-xl border border-warn/30 bg-warn-soft p-3 text-[12px] text-warn">
                  {data.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              ) : null}

              <div
                className={`grid gap-4 ${
                  comparedDishes.length === 2
                    ? "sm:grid-cols-2"
                    : comparedDishes.length === 3
                      ? "sm:grid-cols-3"
                      : "sm:grid-cols-2 lg:grid-cols-4"
                }`}
              >
                {comparedDishes.map((dish) => {
                  const qty = cartQuantities?.[dish.id];
                  const isAdding = addingId === dish.id;
                  const isJustAdded = justAddedId === dish.id;
                  return (
                    <article
                      key={dish.id}
                      className={`flex flex-col justify-between rounded-2xl border p-4 ${
                        dish.safe
                          ? "glass-card border-border-strong"
                          : "border-danger/35 bg-danger-soft/20"
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <VegMark type={dish.veg_type} jain={dish.jain_friendly} />
                            <span className="font-mono text-[11px] text-fg-muted">
                              {dish.id}
                            </span>
                          </div>
                          <StatusPill
                            label={dish.safe ? "Safe" : "Blocked"}
                            tone={dish.safe ? "ok" : "danger"}
                          />
                        </div>

                        <div>
                          <h3 className="text-[15px] font-semibold leading-snug text-fg">
                            {dish.name}
                          </h3>
                          <p className="mt-0.5 truncate text-[13px] text-fg-secondary">
                            {dish.restaurant_name} · {dish.cuisine}
                          </p>
                        </div>

                        <div className="flex items-baseline justify-between border-y border-border py-2.5">
                          <span className="font-mono text-[20px] font-semibold text-saffron tabular-nums">
                            ₹{dish.price}
                          </span>
                          {qty !== undefined && qty > 0 ? (
                            <span className="rounded-md border border-saffron/35 bg-saffron-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-saffron tabular-nums">
                              {qty} in cart
                            </span>
                          ) : null}
                        </div>

                        <dl className="space-y-2 text-[12px]">
                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-fg-muted">Safety</dt>
                            <dd className="inline-flex items-center gap-1 font-medium">
                              {dish.safe ? (
                                <span className="inline-flex items-center gap-1 text-ok">
                                  <ShieldCheck className="h-3.5 w-3.5" strokeWidth={2} />
                                  Passes guardrails
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-danger">
                                  <ShieldAlert className="h-3.5 w-3.5" strokeWidth={2} />
                                  Blocked
                                </span>
                              )}
                            </dd>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-fg-muted">Spice</dt>
                            <dd>
                              <SpiceMeter level={dish.spice_level} />
                            </dd>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-fg-muted">Rating</dt>
                            <dd className="inline-flex items-center gap-1 font-mono font-semibold text-fg tabular-nums">
                              <Star className="h-3.5 w-3.5 fill-saffron text-saffron" strokeWidth={1.2} />
                              {dish.rating.toFixed(1)}
                            </dd>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-fg-muted">ETA / Prep</dt>
                            <dd className="inline-flex items-center gap-1 font-mono text-fg-secondary tabular-nums">
                              <Clock className="h-3.5 w-3.5 text-fg-muted" strokeWidth={1.7} />
                              {dish.eta_minutes}m ({dish.prep_minutes}m prep)
                            </dd>
                          </div>

                          <div className="space-y-1">
                            <dt className="text-fg-muted">Allergens</dt>
                            <dd>
                              {dish.allergens.length > 0 ? (
                                <span className="inline-flex items-center gap-1.5 rounded-lg border border-warn/30 bg-warn-soft/55 px-2 py-0.5 font-mono text-[11px] text-warn">
                                  <AlertCircle className="h-3 w-3 shrink-0" strokeWidth={2} />
                                  <span>{dish.allergens.join(", ")}</span>
                                </span>
                              ) : (
                                <span className="font-mono text-[11px] text-fg-secondary">
                                  None tagged
                                </span>
                              )}
                            </dd>
                          </div>
                        </dl>

                        {!dish.safe && dish.block_reason ? (
                          <p className="rounded-xl border border-danger/35 bg-danger-soft px-3 py-2 text-[12px] text-danger">
                            {dish.block_reason}
                          </p>
                        ) : null}
                      </div>

                      <div className="ticket-seam mt-4 pt-3">
                        {dish.safe && onAddDish ? (
                          <button
                            type="button"
                            disabled={busy || isAdding}
                            onClick={() => void handleAdd(dish)}
                            className={`inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold text-white transition-colors disabled:opacity-50 ${
                              isJustAdded ? "bg-ok" : "ember-btn"
                            }`}
                          >
                            {isJustAdded ? (
                              <>
                                <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                                <span>Added</span>
                              </>
                            ) : (
                              <>
                                <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
                                <span>{isAdding ? "Adding..." : "Add"}</span>
                              </>
                            )}
                          </button>
                        ) : (
                          <span className="block text-center font-mono text-[11px] text-danger">
                            Blocked by active guardrails
                          </span>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="py-10 text-center text-[14px] text-fg-muted">
              Select 2 to 4 dishes to compare side by side.
            </p>
          )}
        </div>
      </div>
    </div>
  );
});
