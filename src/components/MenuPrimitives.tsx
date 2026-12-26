"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Clock, FastForward, MapPin, Plus, Star } from "lucide-react";

export interface DishCardData {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  cuisine: string;
  rating: number;
  eta_minutes?: number;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
}

export function StatusPill({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: "ok" | "danger" | "warn" | "flame" | "neutral";
}) {
  const styles: Record<typeof tone, string> = {
    ok: "bg-ok-soft text-ok border-ok/30",
    danger: "bg-danger-soft text-danger border-danger/30",
    warn: "bg-warn-soft text-warn border-warn/30",
    flame: "bg-flame-soft text-flame border-flame/35",
    neutral: "bg-surface-2/85 text-fg-secondary border-border",
  };
  return (
    <span
      className={`animate-stamp inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tracking-[0.03em] ${styles[tone]}`}
    >
      {label}
    </span>
  );
}

export function VegMark({
  type,
  jain,
}: {
  type: "veg" | "egg" | "nonveg";
  jain?: boolean;
}) {
  const color =
    type === "veg"
      ? "border-ok text-ok"
      : type === "egg"
        ? "border-warn text-warn"
        : "border-danger text-danger";
  const dot =
    type === "veg"
      ? "bg-ok"
      : type === "egg"
        ? "bg-warn"
        : "bg-danger";

  return (
    <span className="inline-flex items-center gap-1.5" title={jain ? "Jain friendly" : type}>
      <span
        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border bg-bg/60 ${color}`}
      >
        <span className={`h-2 w-2 rounded-full ${dot}`} />
      </span>
      {jain && (
        <span className="rounded bg-ok-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ok">
          Jain
        </span>
      )}
    </span>
  );
}

export function SpiceMeter({ level }: { level: number }) {
  const clamped = Math.max(0, Math.min(5, Math.round(level)));
  return (
    <span
      className="inline-flex items-center gap-1"
      title={`Spice level ${clamped} of 5`}
      aria-label={`Spice level ${clamped} of 5`}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <span
          key={n}
          className={`h-2 w-2 rounded-full ${
            n <= clamped ? "bg-flame" : "bg-surface-3"
          }`}
        />
      ))}
    </span>
  );
}

export function DishCard({
  dish,
  onAdd,
  busy,
  inCartQty,
}: {
  dish: DishCardData;
  onAdd?: (dish: DishCardData) => boolean | void | Promise<boolean | void>;
  busy?: boolean;
  inCartQty?: number;
}) {
  const [adding, setAdding] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const addTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (addTimerRef.current) clearTimeout(addTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  async function handleAdd() {
    if (!onAdd || adding || busy) return;
    setAdding(true);
    try {
      const result = await onAdd(dish);
      if (result !== false) {
        setJustAdded(true);
        if (addTimerRef.current) clearTimeout(addTimerRef.current);
        addTimerRef.current = setTimeout(() => setJustAdded(false), 1100);
      }
    } catch {
      // Caller surfaces the failure; keep button ready without flashing "Added".
    } finally {
      setAdding(false);
    }
  }

  async function handleCopyId() {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(dish.id);
      setCopiedId(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedId(false), 900);
    } catch {
      // Clipboard permission denied or unavailable; fail quietly.
    }
  }

  return (
    <article className="glass-card glass-card-lift flex flex-col justify-between rounded-2xl p-4">
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <VegMark type={dish.veg_type} jain={dish.jain_friendly} />
              <button
                type="button"
                onClick={() => void handleCopyId()}
                aria-label={`Copy dish ID ${dish.id}`}
                title="Copy dish ID"
                className="rounded px-1 font-mono text-[11px] text-fg-muted transition-colors hover:text-saffron"
              >
                {copiedId ? "Copied" : dish.id}
              </button>
              {inCartQty !== undefined && inCartQty > 0 && (
                <span className="rounded-md border border-saffron/35 bg-saffron-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-saffron tabular-nums">
                  {inCartQty} in cart
                </span>
              )}
            </div>
            <h3 className="truncate text-[15px] font-semibold leading-snug text-fg">
              {dish.name}
            </h3>
          </div>
          <span className="shrink-0 font-mono text-[17px] font-semibold text-saffron tabular-nums">
            ₹{dish.price}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-fg-secondary">
          <span className="truncate font-medium">{dish.restaurant_name}</span>
          <span className="text-fg-muted">{dish.cuisine}</span>
          <span className="inline-flex items-center gap-1 font-medium text-fg tabular-nums">
            <Star className="h-3.5 w-3.5 fill-saffron text-saffron" strokeWidth={1.2} />
            {dish.rating.toFixed(1)}
          </span>
        </div>
      </div>

      <div className="ticket-seam mt-4 flex items-center justify-between gap-2 pt-3">
        <div className="flex items-center gap-3.5 text-[12px] text-fg-muted">
          <SpiceMeter level={dish.spice_level} />
          {dish.eta_minutes !== undefined && (
            <span className="inline-flex items-center gap-1 font-mono tabular-nums text-fg-secondary">
              <Clock className="h-3.5 w-3.5 text-fg-muted" strokeWidth={1.7} />
              {dish.eta_minutes}m
            </span>
          )}
        </div>

        {onAdd && (
          <button
            type="button"
            disabled={busy || adding}
            onClick={() => void handleAdd()}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[13px] font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.98] disabled:opacity-50 ${
              justAdded
                ? "bg-ok text-white"
                : "ember-btn text-white"
            }`}
          >
            {justAdded ? (
              <>
                <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                <span>Added</span>
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
                <span>{adding ? "Adding..." : "Add"}</span>
              </>
            )}
          </button>
        )}
      </div>

      {dish.allergens.length > 0 && (
        <p className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-warn/30 bg-warn-soft/55 px-2.5 py-1 font-mono text-[11px] text-warn">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
          <span>Contains {dish.allergens.join(", ")}</span>
        </p>
      )}
    </article>
  );
}

export const ROUTE_STAGES = [
  { key: "PLACED", label: "Placed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "PREPARING", label: "Preparing" },
  { key: "OUT_FOR_DELIVERY", label: "En route" },
  { key: "DELIVERED", label: "Delivered" },
] as const;

export type RouteStageKey = (typeof ROUTE_STAGES)[number]["key"];

export function RouteTracker({
  status,
  etaMinutes,
  restaurantName,
  orderId,
  total,
  timeline,
  onCancel,
  cancelling = false,
  onAdvance,
  advancing = false,
}: {
  status: string;
  etaMinutes: number;
  restaurantName: string;
  orderId: string;
  total: number;
  timeline?: Array<{ to: string; at: string }>;
  onCancel?: () => void | Promise<void>;
  cancelling?: boolean;
  onAdvance?: () => void | Promise<void>;
  advancing?: boolean;
}) {
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [prevOrderId, setPrevOrderId] = useState(orderId);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const idx = ROUTE_STAGES.findIndex((s) => s.key === status);
  const progressPct = idx < 0 ? 0 : Math.round((idx / (ROUTE_STAGES.length - 1)) * 100);
  const cancelled = status === "CANCELLED";
  const canCancel = Boolean(onCancel) && (status === "PLACED" || status === "ACCEPTED");
  const canAdvance =
    Boolean(onAdvance) && status !== "DELIVERED" && status !== "CANCELLED";
  const statusLabel = status.replaceAll("_", " ");

  if (orderId !== prevOrderId) {
    setPrevOrderId(orderId);
    if (confirmingCancel) setConfirmingCancel(false);
  } else if (!canCancel && confirmingCancel) {
    setConfirmingCancel(false);
  }

  async function handleConfirmCancel() {
    if (!onCancel || cancelling) return;
    try {
      await onCancel();
    } finally {
      if (mountedRef.current) setConfirmingCancel(false);
    }
  }

  return (
    <div className="glass-panel animate-rise rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[11px] text-fg-muted">{orderId}</p>
          <h3 className="mt-0.5 truncate text-[17px] font-semibold text-fg">
            {restaurantName}
          </h3>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <StatusPill
            label={statusLabel}
            tone={
              cancelled
                ? "danger"
                : status === "DELIVERED"
                  ? "ok"
                  : "flame"
            }
          />
          <div className="flex items-center gap-3 font-mono text-[13px] font-medium text-fg-secondary tabular-nums">
            <span>₹{total}</span>
            <span className="text-fg-muted">{etaMinutes} min ETA</span>
          </div>
        </div>
      </div>

      {cancelled ? (
        <p className="mt-4 rounded-xl border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger">
          Order cancelled. No further updates will arrive.
        </p>
      ) : (
        <div
          className="mt-6"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progressPct}
          aria-label={`Order progress: ${statusLabel}`}
        >
          <div className="relative flex items-center justify-between">
            <div className="absolute right-2 left-2 top-1/2 h-[4px] -translate-y-1/2 rounded-full bg-bg-deep shadow-[inset_0_1px_2px_rgba(0,0,0,0.8)]" />
            <div
              className="absolute left-2 top-1/2 h-[4px] -translate-y-1/2 rounded-full bg-flame transition-transform duration-300"
              style={{
                width: "calc(100% - 16px)",
                transformOrigin: "left center",
                transform: `scaleX(${progressPct / 100})`,
              }}
            />
            {ROUTE_STAGES.map((stage, i) => {
              const reached = i <= idx;
              const isLast = i === ROUTE_STAGES.length - 1;
              return (
                <div
                  key={stage.key}
                  className="relative z-10 flex h-6 w-6 items-center justify-center rounded-full bg-[#1a110d]"
                >
                  {isLast ? (
                    <MapPin
                      className={`h-4 w-4 ${reached ? "text-saffron" : "text-fg-muted"}`}
                      strokeWidth={1.75}
                    />
                  ) : (
                    <span
                      className={`h-3 w-3 rounded-full border-2 transition-colors ${
                        reached
                          ? "border-saffron bg-flame"
                          : "border-border-strong bg-surface-2"
                      }`}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <div className="mt-2.5 grid grid-cols-5 gap-1 text-[10px] leading-tight sm:text-[11px]">
            {ROUTE_STAGES.map((stage, i) => (
              <span
                key={stage.key}
                className={`${
                  i === 0
                    ? "text-left"
                    : i === ROUTE_STAGES.length - 1
                      ? "text-right"
                      : "text-center"
                } ${i <= idx ? "font-semibold text-fg" : "text-fg-muted"}`}
              >
                {stage.label}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="ticket-seam mt-5 flex flex-wrap items-center justify-between gap-2 pt-3 text-[12px] text-fg-muted">
        <span className="font-mono">
          {timeline && timeline.length > 0
            ? `Updated ${new Date(timeline[timeline.length - 1]!.at).toLocaleTimeString()}`
            : "Live tracking connected"}
        </span>
        {(canAdvance || canCancel) && (
          <div className="flex flex-wrap items-center gap-2">
            {canAdvance && (
              <button
                type="button"
                disabled={advancing || cancelling}
                onClick={() => void onAdvance?.()}
                className="glass-card inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[12px] font-semibold text-saffron transition-colors hover:border-saffron/45 disabled:opacity-50"
              >
                <FastForward className="h-3.5 w-3.5" strokeWidth={2} />
                <span>{advancing ? "Advancing..." : "Advance demo stage"}</span>
              </button>
            )}
            {canCancel && (
              confirmingCancel ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={() => void handleConfirmCancel()}
                    className="h-9 rounded-lg border border-danger/50 bg-danger px-3 text-[12px] font-semibold text-white transition-colors hover:bg-danger/90 disabled:opacity-60"
                  >
                    {cancelling ? "Cancelling..." : "Confirm cancel"}
                  </button>
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={() => setConfirmingCancel(false)}
                    className="h-9 rounded-lg border border-border px-3 text-[12px] font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg disabled:opacity-50"
                  >
                    Keep
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => setConfirmingCancel(true)}
                  className="min-h-9 rounded-md px-2 py-1 font-semibold text-danger transition-colors hover:underline disabled:opacity-50"
                >
                  Cancel order
                </button>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}
