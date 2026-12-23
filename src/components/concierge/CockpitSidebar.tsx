"use client";

import { memo } from "react";
import { ArrowUp, Lock } from "lucide-react";
import { SAFETY_TRAP_DEMOS, type QuickPromptItem, type SessionState } from "./types";

interface CockpitSidebarProps {
  quickPrompts: QuickPromptItem[];
  busy: boolean;
  onSendPrompt: (prompt: string) => void;
  profileSummary: string;
  agentState: SessionState;
  mobileMcpSlot?: React.ReactNode;
  className?: string;
}

export const CockpitSidebar = memo(function CockpitSidebar({
  quickPrompts,
  busy,
  onSendPrompt,
  profileSummary,
  agentState,
  mobileMcpSlot,
  className = "hidden lg:flex",
}: CockpitSidebarProps) {
  return (
    <aside className={`glass-panel min-h-0 flex-col gap-5 overflow-y-auto rounded-3xl p-4 ${className}`}>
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

      <div className="mt-auto rounded-2xl border border-ok/30 bg-ok-soft p-3.5 text-[12px] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
        <div className="flex items-center gap-2 font-semibold text-ok">
          <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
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
      </div>

      {mobileMcpSlot ? (
        <div className="lg:hidden">{mobileMcpSlot}</div>
      ) : null}
    </aside>
  );
});
