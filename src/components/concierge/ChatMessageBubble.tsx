"use client";

import { memo, useState } from "react";
import { AlertTriangle, Check, ChevronDown, Clock, Columns3, RotateCcw, ShoppingBag, Users, Wrench } from "lucide-react";
import { DishCard, StatusPill, VegMark, type DishCardData } from "../MenuPrimitives";
import { FormattedText } from "./FormattedText";
import type { ChatMessage, ComboResultData } from "./types";

interface ChatMessageBubbleProps {
  message: ChatMessage;
  isStreaming: boolean;
  statusLine: string | null;
  busy: boolean;
  cartQuantities?: Record<string, number>;
  onRetry: (prompt: string) => void;
  onAddDish: (dish: DishCardData) => boolean | void | Promise<boolean | void>;
  onAddCombo?: (combo: ComboResultData, replaceCart?: boolean) => void | Promise<void>;
  onCompareDishes?: (dishIds: string[]) => void;
}

export const ChatMessageBubble = memo(function ChatMessageBubble({
  message,
  isStreaming,
  statusLine,
  busy,
  cartQuantities,
  onRetry,
  onAddDish,
  onAddCombo,
  onCompareDishes,
}: ChatMessageBubbleProps) {
  const [addingCombo, setAddingCombo] = useState(false);
  const [selectedDishIds, setSelectedDishIds] = useState<string[]>([]);

  function toggleCompareDish(dishId: string) {
    setSelectedDishIds((prev) => {
      if (prev.includes(dishId)) {
        return prev.filter((id) => id !== dishId);
      }
      if (prev.length >= 4) return prev;
      return [...prev, dishId];
    });
  }

  async function handleComboClick(combo: ComboResultData) {
    if (!onAddCombo || busy || addingCombo) return;
    setAddingCombo(true);
    try {
      await onAddCombo(combo);
    } finally {
      setAddingCombo(false);
    }
  }

  return (
    <div
      className={`animate-rise flex flex-col ${
        message.role === "user" ? "items-end" : "items-start"
      }`}
    >
      {message.role === "user" ? (
        <div className="ember-btn max-w-[80%] rounded-2xl rounded-br-sm px-4 py-3 text-[15px] font-medium leading-relaxed text-white">
          {message.content}
        </div>
      ) : (
        <div className="w-full max-w-[94%] min-w-0 space-y-3.5">
          {(message.content || isStreaming) && (
            <div className="glass-card rounded-2xl rounded-bl-sm px-4 py-3.5 text-[15px] text-fg">
              {message.content ? (
                <FormattedText text={message.content} />
              ) : (
                <div className="min-w-[180px] space-y-2 py-0.5" role="status" aria-live="polite">
                  <span className="font-mono text-[12px] text-fg-muted">
                    {statusLine ?? "Thinking"}
                  </span>
                  <div className="thinking-shimmer w-48" />
                </div>
              )}
              {isStreaming && <span className="stream-caret" />}
            </div>
          )}

          {message.error && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/40 bg-danger-soft px-4 py-3 text-[14px] text-danger">
              <span className="inline-flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
                <span>{message.error}</span>
              </span>
              {message.retryPrompt ? (
                <button
                  type="button"
                  onClick={() => onRetry(message.retryPrompt!)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-danger/35 bg-bg px-3 text-[12px] font-semibold text-fg hover:bg-surface-2"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.8} />
                  Retry
                </button>
              ) : null}
            </div>
          )}

          {message.combo && message.combo.items.length > 0 ? (
            <div className="rounded-2xl border border-border-strong bg-bg-deep/85 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
                <div className="min-w-0 space-y-1">
                  <p className="text-[12px] font-semibold text-saffron">
                    Curated meal combo
                  </p>
                  <h3 className="truncate text-[16px] font-semibold text-fg">
                    {message.combo.restaurant.name}
                  </h3>
                  <div className="flex flex-wrap items-center gap-3 text-[12px] text-fg-secondary">
                    <span>{message.combo.restaurant.cuisine}</span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Clock className="h-3.5 w-3.5 text-fg-muted" strokeWidth={1.7} />
                      {message.combo.eta_minutes}m ETA
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Users className="h-3.5 w-3.5 text-fg-muted" strokeWidth={1.7} />
                      {message.combo.servings} serving{message.combo.servings > 1 ? "s" : ""}
                    </span>
                  </div>
                </div>

                <div className="text-right font-mono tabular-nums">
                  <p className="text-[20px] font-semibold text-saffron">
                    ₹{message.combo.total}
                  </p>
                  <p
                    className={`text-[11px] ${
                      message.combo.budget_remaining >= 0 ? "text-ok" : "text-warn"
                    }`}
                  >
                    {message.combo.budget_remaining >= 0
                      ? `₹${message.combo.budget_remaining} remaining of ₹${message.combo.budget}`
                      : `₹${Math.abs(message.combo.budget_remaining)} over ₹${message.combo.budget}`}
                  </p>
                </div>
              </div>

              <ul className="divide-y divide-border py-1">
                {message.combo.items.map((item) => (
                  <li
                    key={item.dish.id}
                    className="flex items-center justify-between gap-3 py-2 text-[13px]"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <VegMark type={item.dish.veg_type} jain={item.dish.jain_friendly} />
                      <span className="truncate text-fg">
                        <span className="font-mono font-semibold text-saffron tabular-nums">
                          {item.quantity} ×
                        </span>{" "}
                        {item.dish.name}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono font-semibold text-fg tabular-nums">
                      ₹{item.line_total}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="ticket-seam mt-2 flex flex-wrap items-center justify-between gap-2 pt-3">
                <span className="font-mono text-[11px] text-fg-muted tabular-nums">
                  Budget ₹{message.combo.budget} · {message.combo.items.length} dish
                  {message.combo.items.length > 1 ? "es" : ""}
                </span>
                <button
                  type="button"
                  disabled={busy || addingCombo || !onAddCombo}
                  onClick={() => void handleComboClick(message.combo!)}
                  className="ember-btn inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-semibold text-white disabled:opacity-50"
                >
                  <ShoppingBag className="h-3.5 w-3.5" strokeWidth={2} />
                  {addingCombo
                    ? "Adding combo..."
                    : `Add whole combo (₹${message.combo.total})`}
                </button>
              </div>
            </div>
          ) : null}

          {message.dishes && message.dishes.length > 0 ? (
            <div className="space-y-3">
              {message.dishes.length >= 2 && onCompareDishes ? (
                <div className="recessed-well flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-[12px]">
                  <span className="font-mono text-fg-secondary tabular-nums">
                    {selectedDishIds.length === 0
                      ? "Select 2–4 dishes to compare"
                      : `${selectedDishIds.length} of 4 selected`}
                  </span>
                  <div className="flex items-center gap-2">
                    {selectedDishIds.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setSelectedDishIds([])}
                        className="rounded-lg px-2 py-1 text-[11px] font-medium text-fg-muted hover:text-fg"
                      >
                        Clear
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={selectedDishIds.length < 2}
                      onClick={() => onCompareDishes(selectedDishIds)}
                      className="glass-card inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12px] font-semibold text-saffron transition-colors hover:border-saffron/45 disabled:opacity-45"
                    >
                      <Columns3 className="h-3.5 w-3.5" strokeWidth={1.9} />
                      <span>Compare selected ({selectedDishIds.length})</span>
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="grid gap-3.5 sm:grid-cols-2">
                {message.dishes.map((d) => {
                  const isSelected = selectedDishIds.includes(d.id);
                  const maxReached = selectedDishIds.length >= 4 && !isSelected;
                  return (
                    <div key={d.id} className="space-y-1.5">
                      {message.dishes!.length >= 2 && onCompareDishes ? (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={isSelected}
                            disabled={maxReached}
                            onClick={() => toggleCompareDish(d.id)}
                            className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 font-mono text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                              isSelected
                                ? "border-saffron/60 bg-saffron-soft text-saffron"
                                : "border-border bg-bg-deep/70 text-fg-muted hover:border-border-strong hover:text-fg"
                            }`}
                          >
                            <span
                              className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded border ${
                                isSelected
                                  ? "border-saffron bg-saffron text-chalk-ink"
                                  : "border-border-strong"
                              }`}
                            >
                              {isSelected ? <Check className="h-2.5 w-2.5" strokeWidth={2.5} /> : null}
                            </span>
                            <span>{isSelected ? "Selected" : "Compare"}</span>
                          </button>
                        </div>
                      ) : null}
                      <DishCard
                        dish={d}
                        busy={busy}
                        inCartQty={cartQuantities?.[d.id]}
                        onAdd={onAddDish}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {message.tools && message.tools.length > 0 ? (
            <details className="recessed-well group min-w-0 rounded-2xl px-3.5 py-2.5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 select-none">
                <span className="inline-flex items-center gap-2 font-mono text-[12px] text-fg-secondary">
                  <Wrench className="h-3.5 w-3.5 shrink-0 text-saffron" strokeWidth={1.8} />
                  <span>
                    {message.tools.length} tool {message.tools.length === 1 ? "call" : "calls"}
                    {message.meta?.model ? ` on ${message.meta.model}` : ""}
                    {message.meta?.latency_ms ? ` (${message.meta.latency_ms}ms)` : ""}
                  </span>
                </span>
                <ChevronDown
                  className="h-4 w-4 shrink-0 text-fg-muted transition-transform group-open:rotate-180"
                  strokeWidth={1.8}
                />
              </summary>
              <ul className="mt-3 min-w-0 space-y-2 border-t border-border pt-3">
                {message.tools.map((t, i) => (
                  <li
                    key={i}
                    className="min-w-0 overflow-hidden rounded-xl border border-border bg-[#120c0a]/80 p-2.5 font-mono text-[11px]"
                  >
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <span className="truncate font-semibold text-fg">
                        {t.name}
                      </span>
                      <div className="flex shrink-0 items-center gap-2">
                        {t.duration_ms !== undefined && (
                          <span className="text-fg-muted tabular-nums">
                            {t.duration_ms}ms
                          </span>
                        )}
                        <StatusPill
                          label={t.ok ? "OK" : t.error_code ?? "Err"}
                          tone={t.ok ? "ok" : "danger"}
                        />
                      </div>
                    </div>
                    {t.args && Object.keys(t.args).length > 0 ? (
                      <pre className="mt-1.5 min-w-0 max-w-full overflow-x-auto text-fg-muted">
                        {JSON.stringify(t.args)}
                      </pre>
                    ) : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      )}
    </div>
  );
});
