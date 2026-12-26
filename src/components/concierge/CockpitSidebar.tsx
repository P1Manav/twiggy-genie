"use client";

import { memo } from "react";
import { Activity, ArrowUp, Command, Compass, Lock, UtensilsCrossed } from "lucide-react";
import { SAFETY_TRAP_DEMOS, type CityInsightsData, type QuickPromptItem, type SessionState } from "./types";

interface CockpitSidebarProps {
  quickPrompts: QuickPromptItem[];
  busy: boolean;
  onSendPrompt: (prompt: string) => void;
  profileSummary: string;
  agentState: SessionState;
  cityInsights?: CityInsightsData | null;
  mobileMcpSlot?: React.ReactNode;
  className?: string;
  onOpenExplorer?: () => void;
  onOpenComboBuilder?: () => void;
  onOpenTelemetry?: () => void;
  onOpenCommandPalette?: () => void;
}

export const CockpitSidebar = memo(function CockpitSidebar({
  quickPrompts,
  busy,
  onSendPrompt,
  profileSummary,
  agentState,
  cityInsights = null,
  mobileMcpSlot,
  className = "hidden lg:flex",
  onOpenExplorer,
  onOpenComboBuilder,
  onOpenTelemetry,
  onOpenCommandPalette,
}: CockpitSidebarProps) {
  const hasTools = Boolean(
    onOpenExplorer || onOpenComboBuilder || onOpenTelemetry || onOpenCommandPalette,
  );

  const activeConstraintPills: string[] = [];
  if (agentState.min_spice !== undefined) {
    activeConstraintPills.push(`Spice ≥${agentState.min_spice}`);
  }
  if (agentState.max_spice !== undefined) {
    activeConstraintPills.push(`Spice ≤${agentState.max_spice}`);
  }
  if (agentState.max_eta_minutes !== undefined) {
    activeConstraintPills.push(`ETA ≤${agentState.max_eta_minutes}m`);
  }

  return (
    <aside className={`glass-panel min-h-0 flex-col gap-5 overflow-y-auto rounded-2xl p-4 ${className}`}>
      {cityInsights ? (
        onOpenExplorer ? (
          <button
            type="button"
            onClick={onOpenExplorer}
            className="recessed-well flex w-full flex-col gap-1 rounded-xl px-3 py-2.5 text-left transition-colors hover:border-border-strong"
          >
            <span className="text-[11px] font-semibold text-saffron">
              City pulse · {cityInsights.city}
            </span>
            <span className="font-mono text-[11px] leading-snug text-fg-secondary tabular-nums">
              {cityInsights.open_restaurants} open kitchens · {cityInsights.safe_dishes} safe dishes
              {cityInsights.fastest_eta_minutes !== null
                ? ` · ${cityInsights.fastest_eta_minutes}m fastest`
                : ""}
            </span>
          </button>
        ) : (
          <div className="recessed-well flex flex-col gap-1 rounded-xl px-3 py-2.5">
            <span className="text-[11px] font-semibold text-saffron">
              City pulse · {cityInsights.city}
            </span>
            <span className="font-mono text-[11px] leading-snug text-fg-secondary tabular-nums">
              {cityInsights.open_restaurants} open kitchens · {cityInsights.safe_dishes} safe dishes
              {cityInsights.fastest_eta_minutes !== null
                ? ` · ${cityInsights.fastest_eta_minutes}m fastest`
                : ""}
            </span>
          </div>
        )
      ) : null}

      {hasTools ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <p className="text-[12px] font-semibold text-fg-secondary">
              Workspace tools
            </p>
            {onOpenCommandPalette ? (
              <button
                type="button"
                onClick={onOpenCommandPalette}
                className="recessed-well inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] text-fg-muted transition-colors hover:border-border-strong hover:text-fg"
                aria-label="Open command palette"
              >
                <Command className="h-3 w-3" strokeWidth={1.8} />
                K
              </button>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {onOpenExplorer ? (
              <button
                type="button"
                onClick={onOpenExplorer}
                className="glass-card glass-card-lift flex items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[12px] font-semibold text-fg"
              >
                <Compass className="h-3.5 w-3.5 shrink-0 text-saffron" strokeWidth={1.8} />
                <span className="truncate">Explore</span>
              </button>
            ) : null}
            {onOpenComboBuilder ? (
              <button
                type="button"
                onClick={onOpenComboBuilder}
                className="glass-card glass-card-lift flex items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[12px] font-semibold text-fg"
              >
                <UtensilsCrossed className="h-3.5 w-3.5 shrink-0 text-flame" strokeWidth={1.8} />
                <span className="truncate">Combo</span>
              </button>
            ) : null}
            {onOpenTelemetry ? (
              <button
                type="button"
                onClick={onOpenTelemetry}
                className="glass-card glass-card-lift col-span-2 flex items-center justify-between rounded-xl px-2.5 py-2 text-left text-[12px] font-medium text-fg-secondary hover:text-fg"
              >
                <span className="inline-flex items-center gap-2">
                  <Activity className="h-3.5 w-3.5 shrink-0 text-ok" strokeWidth={1.8} />
                  Agent telemetry
                </span>
                <ArrowUp className="h-3 w-3 shrink-0 rotate-45 text-fg-muted" strokeWidth={1.8} />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="space-y-2.5">
        <p className="px-1 text-[12px] font-semibold text-fg-secondary">
          Quick orders
        </p>
        <div className="space-y-2">
          {quickPrompts.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={busy}
              onClick={() => onSendPrompt(item.prompt)}
              className="glass-card glass-card-lift flex w-full flex-col items-start rounded-xl p-3 text-left disabled:opacity-50"
            >
              <span className="text-[13px] font-semibold text-fg">
                {item.label}
              </span>
              <span className="mt-0.5 line-clamp-1 text-[11px] text-fg-muted">
                {item.prompt}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2 border-t border-border pt-4">
        <p className="px-1 text-[12px] font-semibold text-fg-secondary">
          Safety trap demos
        </p>
        <div className="space-y-1">
          {SAFETY_TRAP_DEMOS.map((t) => (
            <button
              key={t.label}
              type="button"
              disabled={busy}
              onClick={() => onSendPrompt(t.prompt)}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[12px] text-fg-secondary transition-colors hover:bg-surface-2/80 hover:text-fg disabled:opacity-50"
            >
              <span className="truncate">{t.label}</span>
              <ArrowUp className="h-3 w-3 shrink-0 rotate-45 text-fg-muted" strokeWidth={1.8} />
            </button>
          ))}
        </div>
      </div>

      <div className="mt-auto rounded-xl border border-ok/25 bg-ok-soft p-3.5 text-[12px]">
        <div className="flex items-center gap-2 font-semibold text-ok">
          <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
          Rules locked in code
        </div>
        <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-fg-secondary">
          {profileSummary || "Loading profile"}
          {agentState.stricter_diet ? `, +${agentState.stricter_diet}` : ""}
          {agentState.extra_allergens.length
            ? `, +no ${agentState.extra_allergens.join(",")}`
            : ""}
          {agentState.max_total ? `, ≤₹${agentState.max_total}` : ""}
        </p>
        {activeConstraintPills.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {activeConstraintPills.map((pill) => (
              <span
                key={pill}
                className="rounded-md border border-ok/30 bg-bg-deep/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-fg tabular-nums"
              >
                {pill}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {mobileMcpSlot ? (
        <div className="lg:hidden">{mobileMcpSlot}</div>
      ) : null}
    </aside>
  );
});
