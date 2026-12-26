"use client";

import { memo, useCallback, useEffect, useId, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  ShoppingBag,
  Sparkles,
  Star,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { VegMark } from "../MenuPrimitives";
import type { CartData, ComboResultData } from "./types";

interface MealComboModalProps {
  open: boolean;
  onClose: () => void;
  defaultBudget?: number;
  onComboApplied?: (cart: CartData) => void;
}

export const MealComboModal = memo(function MealComboModal({
  open,
  onClose,
  defaultBudget = 500,
  onComboApplied,
}: MealComboModalProps) {
  const titleId = useId();

  const [budget, setBudget] = useState(String(defaultBudget));
  const [servings, setServings] = useState(2);
  const [cuisine, setCuisine] = useState("");
  const [query, setQuery] = useState("");
  const [maxSpice, setMaxSpice] = useState("");
  const [maxEta, setMaxEta] = useState("");
  const [preferJain, setPreferJain] = useState(false);
  const [replaceCart, setReplaceCart] = useState(false);

  const [curating, setCurating] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState(false);
  const [combo, setCombo] = useState<ComboResultData | null>(null);
  const [appliedSuccess, setAppliedSuccess] = useState(false);

  useEffect(() => {
    setBudget(String(defaultBudget));
  }, [defaultBudget]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const buildCuratePayload = useCallback(() => {
    const parsedBudget = Number.parseFloat(budget);
    if (!Number.isFinite(parsedBudget) || parsedBudget <= 0) {
      throw new Error("Enter a positive budget in ₹.");
    }
    return {
      budget: Math.round(parsedBudget),
      servings,
      cuisine: cuisine.trim() || undefined,
      query: query.trim() || undefined,
      max_spice: maxSpice !== "" ? Number.parseInt(maxSpice, 10) : undefined,
      max_eta_minutes:
        maxEta !== "" ? Number.parseInt(maxEta, 10) || undefined : undefined,
      prefer_jain: preferJain || undefined,
    };
  }, [budget, servings, cuisine, query, maxSpice, maxEta, preferJain]);

  const handleCurate = useCallback(async () => {
    setError(null);
    setConflictNotice(false);
    setAppliedSuccess(false);
    let payload: ReturnType<typeof buildCuratePayload>;
    try {
      payload = buildCuratePayload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid inputs.");
      return;
    }

    setCurating(true);
    try {
      const res = await fetch("/api/discover/combo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error?.message ?? "Could not curate a meal combo.");
      }
      setCombo((await res.json()) as ComboResultData);
    } catch (err) {
      setCombo(null);
      setError(err instanceof Error ? err.message : "Failed to curate combo.");
    } finally {
      setCurating(false);
    }
  }, [buildCuratePayload]);

  const handleApplyCombo = useCallback(
    async (forceReplace = false) => {
      if (!combo || combo.items.length === 0) return;
      setError(null);
      setConflictNotice(false);
      setApplying(true);
      try {
        const res = await fetch("/api/cart/combo", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: combo.items.map((i) => ({
              dish_id: i.dish.id,
              quantity: i.quantity,
            })),
            replace_cart: forceReplace || replaceCart,
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => null);
          if (err?.error?.code === "DIFFERENT_RESTAURANT" && !forceReplace) {
            setConflictNotice(true);
            return;
          }
          throw new Error(err?.error?.message ?? "Could not add combo to cart.");
        }
        const raw = (await res.json()) as CartData | { cart?: CartData };
        const updatedCart =
          raw && typeof raw === "object" && "cart" in raw && raw.cart
            ? raw.cart
            : (raw as CartData);
        setAppliedSuccess(true);
        if (updatedCart && onComboApplied) {
          onComboApplied(updatedCart);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to add combo.");
      } finally {
        setApplying(false);
      }
    },
    [combo, replaceCart, onComboApplied],
  );

  if (!open) return null;

  const utilizationPct = combo
    ? Math.min(100, Math.round((combo.total / Math.max(combo.budget, 1)) * 100))
    : 0;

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
        className="glass-panel animate-rise flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h2
              id={titleId}
              className="inline-flex items-center gap-2 text-[17px] font-semibold text-fg"
            >
              <UtensilsCrossed className="h-4.5 w-4.5 text-flame" strokeWidth={1.8} />
              Smart meal combo builder
            </h2>
            <p className="mt-0.5 text-[12px] text-fg-muted">
              Curates balanced dishes from one open, safe kitchen within your budget.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close meal combo builder"
            className="recessed-well flex h-9 w-9 items-center justify-center rounded-xl text-fg-secondary hover:border-border-strong hover:text-fg"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleCurate();
            }}
            className="space-y-3"
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-[12px] text-fg-secondary">
                <span>Budget (₹)</span>
                <input
                  type="number"
                  min={50}
                  max={100000}
                  required
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  className="recessed-well h-10 w-full rounded-xl px-3 font-mono text-[14px] text-fg"
                />
              </label>

              <div className="space-y-1 text-[12px] text-fg-secondary">
                <span>Servings</span>
                <div className="recessed-well flex h-10 items-center rounded-xl p-1" role="group" aria-label="Servings count">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={servings === n}
                      onClick={() => setServings(n)}
                      className={`h-full flex-1 rounded-lg font-mono text-[13px] font-semibold transition-colors ${
                        servings === n
                          ? "border border-border-strong bg-surface-2 text-fg"
                          : "text-fg-muted hover:text-fg"
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <label className="space-y-1 text-[12px] text-fg-secondary">
                <span>Cuisine (optional)</span>
                <input
                  type="text"
                  value={cuisine}
                  onChange={(e) => setCuisine(e.target.value)}
                  placeholder="e.g. South Indian"
                  className="recessed-well h-10 w-full rounded-xl px-3 text-[13px] text-fg placeholder:text-fg-muted"
                />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-[12px] text-fg-secondary">
                <span>Craving / keyword</span>
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="e.g. biryani, dosa, thali"
                  className="recessed-well h-10 w-full rounded-xl px-3 text-[13px] text-fg placeholder:text-fg-muted"
                />
              </label>

              <label className="space-y-1 text-[12px] text-fg-secondary">
                <span>Max spice</span>
                <select
                  value={maxSpice}
                  onChange={(e) => setMaxSpice(e.target.value)}
                  className="recessed-well h-10 w-full rounded-xl px-3 font-mono text-[13px] text-fg"
                >
                  <option value="">Any spice</option>
                  <option value="1">Mild (≤1)</option>
                  <option value="2">Medium-mild (≤2)</option>
                  <option value="3">Medium (≤3)</option>
                  <option value="4">Hot (≤4)</option>
                </select>
              </label>

              <label className="space-y-1 text-[12px] text-fg-secondary">
                <span>Max ETA (min)</span>
                <input
                  type="number"
                  min={10}
                  max={180}
                  value={maxEta}
                  onChange={(e) => setMaxEta(e.target.value)}
                  placeholder="e.g. 35"
                  className="recessed-well h-10 w-full rounded-xl px-3 font-mono text-[13px] text-fg placeholder:text-fg-muted"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4 text-[12px] text-fg-secondary">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={preferJain}
                    onChange={(e) => setPreferJain(e.target.checked)}
                    className="h-4 w-4 rounded accent-[#cc3b16]"
                  />
                  Prefer Jain-friendly
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={replaceCart}
                    onChange={(e) => setReplaceCart(e.target.checked)}
                    className="h-4 w-4 rounded accent-[#cc3b16]"
                  />
                  Replace existing cart
                </label>
              </div>

              <button
                type="submit"
                disabled={curating || applying}
                className="ember-btn inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[13px] font-semibold text-white disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" strokeWidth={2} />
                {curating ? "Curating..." : "Curate combo"}
              </button>
            </div>
          </form>

          {error ? (
            <p className="rounded-xl border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-[13px] text-danger">
              {error}
            </p>
          ) : null}

          {conflictNotice ? (
            <div
              role="alert"
              className="rounded-xl border border-warn/40 bg-warn-soft p-3.5 text-[13px] text-fg"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
                <div className="space-y-2">
                  <p>
                    Your cart currently has items from another restaurant. Replace your
                    cart with this combo?
                  </p>
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => void handleApplyCombo(true)}
                    className="ember-btn h-8 rounded-lg px-3 text-[12px] font-semibold text-white"
                  >
                    Replace cart &amp; add combo
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {combo ? (
            <div className="space-y-4 rounded-2xl border border-border-strong bg-bg-deep/75 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
                <div>
                  <h3 className="text-[16px] font-semibold text-fg">
                    {combo.restaurant.name}
                  </h3>
                  <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[12px] text-fg-secondary">
                    <span>{combo.restaurant.cuisine}</span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Star className="h-3 w-3 fill-saffron text-saffron" />
                      {combo.restaurant.rating.toFixed(1)}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Clock className="h-3 w-3 text-fg-muted" />
                      {combo.eta_minutes}m ETA
                    </span>
                  </div>
                </div>

                <div className="text-right font-mono tabular-nums">
                  <p className="text-[20px] font-semibold text-saffron">
                    ₹{combo.total}
                  </p>
                  <p className="text-[11px] text-ok">
                    ₹{combo.budget_remaining} saved vs ₹{combo.budget} budget
                  </p>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between font-mono text-[11px] text-fg-muted tabular-nums">
                  <span>Budget utilization ({utilizationPct}%)</span>
                  <span>
                    {combo.servings} serving{combo.servings > 1 ? "s" : ""}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={utilizationPct}
                  aria-label="Combo budget utilization"
                  className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3"
                >
                  <div
                    className="h-full rounded-full bg-ok"
                    style={{ width: `${utilizationPct}%` }}
                  />
                </div>
              </div>

              <ul className="divide-y divide-border">
                {combo.items.map((item) => (
                  <li
                    key={item.dish.id}
                    className="flex items-center justify-between gap-3 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <VegMark type={item.dish.veg_type} jain={item.dish.jain_friendly} />
                      <div className="min-w-0">
                        <p className="truncate text-[14px] font-medium text-fg">
                          <span className="font-mono font-semibold text-saffron tabular-nums">
                            {item.quantity}×
                          </span>{" "}
                          {item.dish.name}
                        </p>
                        <p className="font-mono text-[11px] text-fg-muted tabular-nums">
                          ₹{item.dish.price} each · spice {item.dish.spice_level}/5
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[14px] font-semibold text-fg tabular-nums">
                      ₹{item.line_total}
                    </span>
                  </li>
                ))}
              </ul>

              {combo.warnings.length > 0 ? (
                <ul className="space-y-1 rounded-xl border border-warn/30 bg-warn-soft p-2.5 text-[12px] text-warn">
                  {combo.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {appliedSuccess ? (
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ok">
                    <Check className="h-4 w-4" strokeWidth={2.2} />
                    Combo added to cart
                  </span>
                ) : (
                  <span className="text-[12px] text-fg-muted">
                    Verified against diet, allergens &amp; open hours
                  </span>
                )}

                <button
                  type="button"
                  disabled={applying || curating}
                  onClick={() => void handleApplyCombo(false)}
                  className="ember-btn inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[13px] font-semibold text-white disabled:opacity-50"
                >
                  <ShoppingBag className="h-4 w-4" strokeWidth={2} />
                  {applying ? "Adding combo..." : "Add combo to cart"}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
});
