"use client";

import { memo, useEffect, useState } from "react";
import { Clock, RefreshCw } from "lucide-react";
import type { PreviewData } from "./types";

interface ConfirmationTicketProps {
  preview: PreviewData;
  busy: boolean;
  onAcknowledgeHighValue: () => void;
  onConfirmOrder: (confirmationId: string) => void;
  onEditCart: () => void;
  onRefreshPreview?: () => void;
}

function formatCountdown(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export const ConfirmationTicket = memo(function ConfirmationTicket({
  preview,
  busy,
  onAcknowledgeHighValue,
  onConfirmOrder,
  onEditCart,
  onRefreshPreview,
}: ConfirmationTicketProps) {
  // Initialize as null so SSR & initial hydration render identically without Date.now().
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  useEffect(() => {
    if (!preview.expires_at) {
      setRemainingSeconds(null);
      return;
    }

    const expiryMs = Date.parse(preview.expires_at);
    if (!Number.isFinite(expiryMs)) {
      setRemainingSeconds(null);
      return;
    }

    const computeRemaining = () =>
      Math.max(0, Math.floor((expiryMs - Date.now()) / 1000));

    setRemainingSeconds(computeRemaining());

    const timer = setInterval(() => {
      const next = computeRemaining();
      setRemainingSeconds(next);
      if (next <= 0) {
        clearInterval(timer);
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [preview.expires_at]);

  const isExpired = remainingSeconds === 0;
  const isExpiringSoon =
    remainingSeconds !== null && remainingSeconds > 0 && remainingSeconds <= 60;

  return (
    <div className="ticket-float receipt-edge animate-rise rounded-t-2xl p-5 pb-7 sm:p-6 sm:pb-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[17px] font-semibold text-[#1b1714]">
            {preview.status === "needs_high_value_confirmation"
              ? `High-value check above ₹${preview.threshold ?? 2000}`
              : "Confirm your order"}
          </h3>
          <p className="mt-0.5 text-[13px] text-[#5d4c41]">
            {preview.restaurant_name}, {preview.eta_minutes}m ETA to{" "}
            {preview.address}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {remainingSeconds !== null ? (
            isExpired ? (
              <span
                role="status"
                className="inline-flex items-center gap-1 rounded-md border border-[#b91c1c]/35 bg-[#fee2e2] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#991b1b]"
              >
                Expired — refresh preview
              </span>
            ) : (
              <span
                aria-label={`Confirmation expires in ${formatCountdown(remainingSeconds)}`}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                  isExpiringSoon
                    ? "border-[#b45309]/40 bg-[#fef3c7] text-[#92400e]"
                    : "border-[#1b1714]/15 bg-[#1b1714]/5 text-[#3e2f25]"
                }`}
              >
                <Clock className="h-3 w-3" strokeWidth={2} />
                {formatCountdown(remainingSeconds)}
              </span>
            )
          ) : null}

          <span className="shrink-0 rounded-md border border-[#b45309]/35 bg-[#f59e0b]/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#92400e]">
            {preview.status === "needs_high_value_confirmation"
              ? "High value"
              : "Awaiting yes"}
          </span>
        </div>
      </div>

      <ul className="ticket-seam-dark mt-4 space-y-2 pt-4 text-[14px]">
        {preview.items.map((item) => (
          <li key={item.dish_id} className="flex justify-between gap-4">
            <span className="text-[#3e2f25]">
              <span className="font-mono font-semibold text-[#1a110d] tabular-nums">
                {item.quantity}×
              </span>{" "}
              {item.name}
            </span>
            <span className="font-mono font-semibold text-[#1a110d] tabular-nums">
              ₹{item.line_total}
            </span>
          </li>
        ))}
        <li className="flex justify-between border-t border-[#1b1714]/15 pt-2.5 text-[16px] font-semibold text-[#1b1714]">
          <span>Total</span>
          <span className="font-mono tabular-nums">₹{preview.total}</span>
        </li>
      </ul>

      {preview.warnings.length > 0 ? (
        <ul className="mt-3 space-y-1 text-[12px] font-medium text-[#9a3412]">
          {preview.warnings.map((w, idx) => (
            <li key={idx}>{w}</li>
          ))}
        </ul>
      ) : null}

      <div className="mt-5 flex flex-wrap gap-2.5">
        {preview.status === "needs_high_value_confirmation" ? (
          <button
            type="button"
            disabled={busy || isExpired}
            onClick={onAcknowledgeHighValue}
            className="h-10 rounded-xl bg-[#1a110d] px-5 text-[14px] font-semibold text-[#fbf5ec] transition-colors hover:bg-[#2b1d17] disabled:opacity-50"
          >
            Acknowledge ₹{preview.total}
          </button>
        ) : (
          <button
            type="button"
            disabled={busy || !preview.confirmation_id || isExpired}
            onClick={() => {
              if (preview.confirmation_id && !isExpired) {
                onConfirmOrder(preview.confirmation_id);
              }
            }}
            className="ember-btn h-10 rounded-xl px-5 text-[14px] font-semibold text-white disabled:opacity-50"
          >
            Place order (₹{preview.total})
          </button>
        )}

        {isExpired && onRefreshPreview ? (
          <button
            type="button"
            disabled={busy}
            onClick={onRefreshPreview}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#1a110d]/25 bg-[#1a110d] px-4 text-[14px] font-semibold text-[#fbf5ec] hover:bg-[#2b1d17] disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
            Refresh preview
          </button>
        ) : null}

        <button
          type="button"
          onClick={onEditCart}
          className="h-10 rounded-xl border border-[#1a110d]/20 bg-white/60 px-4 text-[14px] font-medium text-[#1a110d] hover:bg-white"
        >
          Edit cart
        </button>
      </div>
    </div>
  );
});
