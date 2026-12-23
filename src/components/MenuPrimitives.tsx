"use client";

import { useState } from "react";
import { Check, Clock, MapPin, Plus, Star } from "lucide-react";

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

/**
 * Tactile rubber-stamp status badge (designspells-inspired kitchen ticket detail).
 */
export function StampBadge({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: "ok" | "danger" | "warn" | "accent" | "neutral";
}) {
  const styles: Record<typeof tone, string> = {
    ok: "border-ok/60 text-ok bg-ok-soft/60",
    danger: "border-danger/60 text-danger bg-danger-soft/60",
    warn: "border-warn/60 text-warn bg-warn-soft/60",
    accent: "border-accent/60 text-accent bg-accent-soft/60",
    neutral: "border-line-strong text-ink-secondary bg-paper",
  };
  return (
    <span
      className={`animate-stamp inline-flex items-center rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-[0.06em] uppercase ${styles[tone]}`}
    >
      {label}
    </span>
  );
}

/**
 * Authentic Indian FSSAI-style dietary classification mark.
 */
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
        className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border ${color}`}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      </span>
      {jain && (
        <span className="font-mono text-[10px] font-medium text-ok">Jain</span>
      )}
    </span>
  );
}

/**
 * Restrained 5-step spice meter (replaces noisy flame emojis).
 */
export function SpiceMeter({ level }: { level: number }) {
  const clamped = Math.max(0, Math.min(5, Math.round(level)));
  return (
    <span
      className="inline-flex items-center gap-0.5"
      title={`Spice level ${clamped} of 5`}
      aria-label={`Spice level ${clamped} of 5`}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <span
          key={n}
          className={`h-1.5 w-1.5 rounded-full ${
            n <= clamped ? "bg-accent" : "bg-line-strong"
          }`}
        />
      ))}
    </span>
  );
}

/**
 * Printed-menu dish card with click-to-copy ID and tactile Added check feedback.
 */
export function DishCard({
  dish,
  onAdd,
  busy,
}: {
  dish: DishCardData;
  onAdd?: (dish: DishCardData) => void;
  busy?: boolean;
}) {
  const [justAdded, setJustAdded] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  function handleAdd() {
    if (!onAdd) return;
    onAdd(dish);
    setJustAdded(true);
    setTimeout(() => setJustAdded(false), 1100);
  }

  function handleCopyId() {
    void navigator.clipboard.writeText(dish.id).then(() => {
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 900);
    });
  }

  return (
    <article className="group flex flex-col justify-between rounded-xl border border-line bg-surface p-3.5 transition-[border-color,transform] duration-150 hover:border-line-strong">
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <VegMark type={dish.veg_type} jain={dish.jain_friendly} />
              <button
                type="button"
                onClick={handleCopyId}
                title="Copy dish ID"
                className="font-mono text-[10px] text-ink-muted transition-colors hover:text-ink"
              >
                {copiedId ? "copied" : dish.id}
              </button>
            </div>
            <h3 className="truncate text-[14px] font-medium leading-snug text-ink">
              {dish.name}
            </h3>
          </div>
          <span className="shrink-0 font-mono text-[15px] font-medium text-ink tabular-nums">
            ₹{dish.price}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-ink-secondary">
          <span className="truncate font-medium">{dish.restaurant_name}</span>
          <span className="text-ink-muted">{dish.cuisine}</span>
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Star className="h-3 w-3 fill-ink-secondary text-ink-secondary" strokeWidth={1.2} />
            {dish.rating.toFixed(1)}
          </span>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2.5">
        <div className="flex items-center gap-3 text-[11px] text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <span>Heat</span>
            <SpiceMeter level={dish.spice_level} />
          </span>
          {dish.eta_minutes !== undefined && (
            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
              <Clock className="h-3 w-3" strokeWidth={1.6} />
              {dish.eta_minutes}m
            </span>
          )}
        </div>

        {onAdd && (
          <button
            type="button"
            disabled={busy}
            onClick={handleAdd}
            className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[12px] font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.96] disabled:opacity-50 ${
              justAdded
                ? "border-ok bg-ok text-paper"
                : "border-line-strong bg-paper text-ink hover:border-accent hover:bg-accent hover:text-paper"
            }`}
          >
            {justAdded ? (
              <>
                <Check className="h-3.5 w-3.5" strokeWidth={2} />
                <span>Added</span>
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />
                <span>Add</span>
              </>
            )}
          </button>
        )}
      </div>

      {dish.allergens.length > 0 && (
        <p className="mt-2 font-mono text-[10px] text-ink-muted">
          Contains: {dish.allergens.join(", ")}
        </p>
      )}
    </article>
  );
}

const ROUTE_STAGES = [
  { key: "PLACED", label: "Placed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "PREPARING", label: "Preparing" },
  { key: "OUT_FOR_DELIVERY", label: "En route" },
  { key: "DELIVERED", label: "Delivered" },
] as const;

/**
 * Signature detail: perforated kitchen order ticket with connected delivery route line.
 */
export function RouteTracker({
  status,
  etaMinutes,
  restaurantName,
  orderId,
  total,
  timeline,
  onCancel,
}: {
  status: string;
  etaMinutes: number;
  restaurantName: string;
  orderId: string;
  total: number;
  timeline?: Array<{ to: string; at: string }>;
  onCancel?: () => void;
}) {
  const idx = ROUTE_STAGES.findIndex((s) => s.key === status);
  const progressPct = idx < 0 ? 0 : (idx / (ROUTE_STAGES.length - 1)) * 100;
  const cancelled = status === "CANCELLED";

  return (
    <div
      className="animate-rise overflow-hidden rounded-2xl border border-line bg-surface p-5 shadow-[0_2px_10px_rgba(31,27,22,0.03)]"
      style={{ ["--notch-bg" as string]: "#f7f4ee" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] text-ink-muted">{orderId}</p>
          <h3 className="mt-0.5 text-[16px] font-medium text-ink">
            {restaurantName}
          </h3>
        </div>
        <div className="flex flex-col items-end gap-1">
          <StampBadge
            label={status.replaceAll("_", " ")}
            tone={
              cancelled
                ? "danger"
                : status === "DELIVERED"
                  ? "ok"
                  : "accent"
            }
          />
          <p className="font-mono text-[12px] text-ink-secondary tabular-nums">
            ₹{total} · {etaMinutes} min ETA
          </p>
        </div>
      </div>

      {cancelled ? (
        <p className="mt-4 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-[13px] text-danger">
          This order was cancelled. No further updates will arrive.
        </p>
      ) : (
        <div className="mt-6">
          <div className="relative flex items-center justify-between">
            <div className="absolute right-2 left-2 top-1/2 h-[2px] -translate-y-1/2 bg-line" />
            <div
              className="absolute left-2 top-1/2 h-[2px] -translate-y-1/2 bg-accent transition-[transform] duration-500"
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
                  className="relative z-10 flex h-5 w-5 items-center justify-center rounded-full bg-surface"
                >
                  {isLast ? (
                    <MapPin
                      className={`h-4 w-4 ${reached ? "text-accent" : "text-ink-muted"}`}
                      strokeWidth={1.8}
                    />
                  ) : (
                    <span
                      className={`h-2.5 w-2.5 rounded-full border-2 transition-colors ${
                        reached
                          ? "border-accent bg-accent"
                          : "border-line-strong bg-surface"
                      }`}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <div className="mt-2 grid grid-cols-5 gap-1 text-[11px]">
            {ROUTE_STAGES.map((stage, i) => (
              <span
                key={stage.key}
                className={`${
                  i === 0
                    ? "text-left"
                    : i === ROUTE_STAGES.length - 1
                      ? "text-right"
                      : "text-center"
                } ${i <= idx ? "font-medium text-ink" : "text-ink-muted"}`}
              >
                {stage.label}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="kot-tear mt-5 flex flex-wrap items-center justify-between gap-2 pt-3 text-[12px] text-ink-muted">
        <span className="font-mono text-[11px]">
          {timeline && timeline.length > 0
            ? `Updated ${new Date(timeline[timeline.length - 1]!.at).toLocaleTimeString()}`
            : "SSE live stream active"}
        </span>
        {onCancel && (status === "PLACED" || status === "ACCEPTED") && (
          <button
            type="button"
            onClick={onCancel}
            className="font-medium text-danger transition-colors hover:underline"
          >
            Cancel order
          </button>
        )}
      </div>
    </div>
  );
}
