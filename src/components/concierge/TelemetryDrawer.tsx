"use client";

import { memo, useCallback, useEffect, useId, useState } from "react";
import { Activity, Cpu, RefreshCw, Wrench, X } from "lucide-react";
import type { AgentTelemetryData } from "./types";

interface TelemetryDrawerProps {
  open: boolean;
  onClose: () => void;
}

export const TelemetryDrawer = memo(function TelemetryDrawer({
  open,
  onClose,
}: TelemetryDrawerProps) {
  const titleId = useId();
  const [data, setData] = useState<AgentTelemetryData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTelemetry = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/telemetry");
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error?.message ?? "Could not load telemetry.");
      }
      setData((await res.json()) as AgentTelemetryData);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadTelemetry();
  }, [open, loadTelemetry]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const fallbackRatePct =
    data && data.total_turns > 0
      ? Math.round((data.fallback_turns / data.total_turns) * 100)
      : 0;

  const totalTokens = data
    ? data.total_prompt_tokens + data.total_completion_tokens
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="glass-panel animate-rise flex h-full w-full max-w-md flex-col overflow-hidden rounded-none border-l border-border-strong sm:rounded-l-3xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h2
              id={titleId}
              className="inline-flex items-center gap-2 text-[16px] font-semibold text-fg"
            >
              <Activity className="h-4 w-4 text-ok" strokeWidth={1.9} />
              Agent telemetry
            </h2>
            <p className="mt-0.5 text-[12px] text-fg-muted">
              Live Groq turns, fallbacks, latency &amp; tool health
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadTelemetry()}
              aria-label="Refresh telemetry"
              className="recessed-well flex h-9 w-9 items-center justify-center rounded-xl text-fg-secondary hover:border-border-strong hover:text-fg disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? "motion-safe:animate-spin" : ""}`}
                strokeWidth={1.8}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close telemetry drawer"
              className="recessed-well flex h-9 w-9 items-center justify-center rounded-xl text-fg-secondary hover:border-border-strong hover:text-fg"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {error ? (
            <p className="rounded-xl border border-danger/35 bg-danger-soft p-3 text-[13px] text-danger">
              {error}
            </p>
          ) : null}

          {loading && !data ? (
            <p className="py-12 text-center text-[13px] text-fg-muted">
              Loading agent metrics...
            </p>
          ) : data ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="recessed-well rounded-2xl p-3.5">
                  <p className="text-[11px] text-fg-muted">Total turns</p>
                  <p className="mt-1 font-mono text-[22px] font-semibold text-fg tabular-nums">
                    {data.total_turns}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-fg-secondary tabular-nums">
                    {data.error_turns} error{data.error_turns === 1 ? "" : "s"}
                  </p>
                </div>

                <div className="recessed-well rounded-2xl p-3.5">
                  <p className="text-[11px] text-fg-muted">Fallback rate</p>
                  <p className="mt-1 font-mono text-[22px] font-semibold text-saffron tabular-nums">
                    {fallbackRatePct}%
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-fg-secondary tabular-nums">
                    {data.fallback_turns} fallback turn{data.fallback_turns === 1 ? "" : "s"}
                  </p>
                </div>

                <div className="recessed-well rounded-2xl p-3.5">
                  <p className="text-[11px] text-fg-muted">Avg latency</p>
                  <p className="mt-1 font-mono text-[22px] font-semibold text-fg tabular-nums">
                    {data.avg_latency_ms} ms
                  </p>
                </div>

                <div className="recessed-well rounded-2xl p-3.5">
                  <p className="text-[11px] text-fg-muted">Total tokens</p>
                  <p className="mt-1 font-mono text-[22px] font-semibold text-fg tabular-nums">
                    {totalTokens.toLocaleString()}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-fg-secondary tabular-nums">
                    {data.total_prompt_tokens.toLocaleString()} in ·{" "}
                    {data.total_completion_tokens.toLocaleString()} out
                  </p>
                </div>
              </div>

              <section className="space-y-2.5">
                <h3 className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-fg">
                  <Cpu className="h-3.5 w-3.5 text-saffron" strokeWidth={1.8} />
                  Model distribution
                </h3>
                {data.models.length === 0 ? (
                  <p className="recessed-well rounded-xl p-3 text-[12px] text-fg-muted">
                    No turns recorded yet.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {data.models.map((m) => {
                      const pct =
                        data.total_turns > 0
                          ? Math.round((m.count / data.total_turns) * 100)
                          : 0;
                      return (
                        <li
                          key={m.model}
                          className="recessed-well space-y-1.5 rounded-xl p-3"
                        >
                          <div className="flex items-center justify-between gap-2 font-mono text-[12px]">
                            <span className="truncate text-fg">{m.model}</span>
                            <span className="shrink-0 text-fg-secondary tabular-nums">
                              {m.count} ({pct}%)
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
                            <div
                              className="h-full rounded-full bg-saffron"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="space-y-2.5">
                <h3 className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-fg">
                  <Wrench className="h-3.5 w-3.5 text-ok" strokeWidth={1.8} />
                  Tool call breakdown
                </h3>
                {data.tools.length === 0 ? (
                  <p className="recessed-well rounded-xl p-3 text-[12px] text-fg-muted">
                    No tool invocations logged yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-border rounded-xl border border-border bg-bg-deep/70">
                    {data.tools.map((t) => {
                      const okRate =
                        t.calls > 0 ? Math.round((t.ok_count / t.calls) * 100) : 0;
                      return (
                        <li
                          key={t.name}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-mono text-[12px] font-semibold text-fg">
                              {t.name}
                            </p>
                            <p className="font-mono text-[11px] text-fg-muted tabular-nums">
                              {t.ok_count} ok · {t.err_count} blocked/err
                            </p>
                          </div>
                          <div className="shrink-0 text-right font-mono tabular-nums">
                            <p className="text-[12px] font-semibold text-fg">
                              {t.calls} call{t.calls === 1 ? "" : "s"}
                            </p>
                            <p
                              className={`text-[11px] ${
                                okRate >= 80
                                  ? "text-ok"
                                  : okRate >= 50
                                    ? "text-warn"
                                    : "text-danger"
                              }`}
                            >
                              {okRate}% ok
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
});
