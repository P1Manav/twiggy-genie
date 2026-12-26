"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Command,
  Compass,
  MessageSquare,
  Receipt,
  Settings,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";

interface AppHeaderProps {
  profileSummary?: string;
  authed?: boolean | null;
  rightSlot?: React.ReactNode;
  onOpenCommandPalette?: () => void;
  onOpenExplorer?: () => void;
  onOpenCombo?: () => void;
  onOpenTelemetry?: () => void;
}

export function BrandMark() {
  return (
    <span className="inline-flex items-center gap-2.5 text-fg">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-flame text-white">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4.5 15.5C4.5 11.36 7.86 8 12 8s7.5 3.36 7.5 7.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <line
            x1="3"
            y1="15.5"
            x2="21"
            y2="15.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="12" cy="5.5" r="1.5" fill="currentColor" />
        </svg>
      </span>
      <span className="text-[17px] font-semibold tracking-[-0.02em]">
        Twiggy<span className="text-saffron">.</span>
      </span>
    </span>
  );
}

const NAV_ITEMS = [
  { href: "/", label: "Concierge", icon: MessageSquare },
  { href: "/orders", label: "Orders", icon: Receipt },
  { href: "/mcp-playground", label: "MCP Lab", icon: Terminal },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppHeader({
  profileSummary,
  authed,
  rightSlot,
  onOpenCommandPalette,
  onOpenExplorer,
  onOpenCombo,
  onOpenTelemetry,
}: AppHeaderProps) {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-40 min-h-16 border-b border-border bg-[#120c0a]/72 shadow-[0_8px_32px_-12px_rgba(0,0,0,0.75)] backdrop-blur-xl sm:h-16">
      <div className="mx-auto max-w-[1520px] px-4 sm:h-full sm:px-6">
        <div className="flex min-h-16 items-center justify-between gap-3 sm:h-full">
          <div className="flex items-center gap-6">
            <Link href="/" className="shrink-0 rounded-lg">
              <BrandMark />
            </Link>

            <nav className="hidden items-center gap-1 sm:flex" aria-label="Primary">
              {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
                const active = pathname === href;
                return (
                  <Link
                    key={href}
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={`flex h-9 items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium transition-colors ${
                      active
                        ? "border border-border-strong bg-surface-2 text-fg"
                        : "text-fg-secondary hover:bg-surface/65 hover:text-fg"
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 ${active ? "text-flame" : "text-fg-muted"}`}
                      strokeWidth={1.7}
                    />
                    <span>{label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5">
            {onOpenExplorer && (
              <button
                type="button"
                onClick={onOpenExplorer}
                aria-label="Explore kitchens and menus"
                className="glass-card inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-fg-secondary transition-colors hover:text-fg sm:px-3"
              >
                <Compass className="h-3.5 w-3.5 text-saffron" strokeWidth={1.8} />
                <span className="hidden sm:inline">Explore</span>
              </button>
            )}

            {onOpenCombo && (
              <button
                type="button"
                onClick={onOpenCombo}
                aria-label="Curate meal combo"
                className="glass-card inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-fg-secondary transition-colors hover:text-fg sm:px-3"
              >
                <Sparkles className="h-3.5 w-3.5 text-flame" strokeWidth={1.8} />
                <span className="hidden md:inline">Combo</span>
              </button>
            )}

            {onOpenTelemetry && (
              <button
                type="button"
                onClick={onOpenTelemetry}
                aria-label="Open agent telemetry"
                className="glass-card hidden h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-fg-secondary transition-colors hover:text-fg sm:inline-flex"
              >
                <Activity className="h-3.5 w-3.5 text-ok" strokeWidth={1.8} />
                <span className="hidden xl:inline">Telemetry</span>
              </button>
            )}

            {onOpenCommandPalette && (
              <button
                type="button"
                onClick={onOpenCommandPalette}
                aria-label="Open command palette"
                title="Command palette (Ctrl/Cmd+K)"
                className="recessed-well inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
              >
                <Command className="h-3.5 w-3.5 text-fg-muted" strokeWidth={1.8} />
                <span className="hidden sm:inline">Search</span>
                <kbd className="hidden rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-fg-muted lg:inline-block">
                  ⌘K
                </kbd>
              </button>
            )}

            {profileSummary ? (
              <div
                title={profileSummary}
                className="recessed-well hidden max-w-[240px] items-center gap-2 rounded-lg px-3 py-1.5 font-mono text-[12px] text-fg-secondary md:flex lg:max-w-[320px]"
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-ok" strokeWidth={1.9} />
                <span className="truncate">{profileSummary}</span>
              </div>
            ) : (
              <span className="recessed-well hidden items-center gap-2 rounded-lg px-3 py-1.5 font-mono text-[12px] text-fg-secondary md:inline-flex">
                <span className="h-2 w-2 rounded-full bg-ok" />
                /mcp live
              </span>
            )}

            {rightSlot}

            {authed === false && (
              <Link
                href="/login"
                className="ember-btn flex h-9 items-center rounded-lg px-4 text-[14px] font-semibold text-white"
              >
                Sign in
              </Link>
            )}
          </div>
        </div>

        {authed === true ? (
          <nav
            className="flex items-center gap-1.5 border-t border-border/70 py-2 sm:hidden"
            aria-label="Mobile primary"
          >
            {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
              const active = pathname === href;
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors ${
                    active
                      ? "border border-border-strong bg-surface-2 text-fg"
                      : "text-fg-secondary hover:bg-surface/65 hover:text-fg"
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${active ? "text-flame" : "text-fg-muted"}`}
                    strokeWidth={1.7}
                  />
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>
        ) : authed === null ? (
          <div
            className="flex items-center gap-1.5 border-t border-border/40 py-2 sm:hidden"
            aria-hidden="true"
          >
            <div className="h-[38px] flex-1 rounded-lg bg-surface/40" />
            <div className="h-[38px] flex-1 rounded-lg bg-surface/40" />
            <div className="h-[38px] flex-1 rounded-lg bg-surface/40" />
            <div className="h-[38px] flex-1 rounded-lg bg-surface/40" />
          </div>
        ) : null}
      </div>
    </header>
  );
}
