"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessageSquare, Receipt, Settings, ShieldCheck } from "lucide-react";

interface AppHeaderProps {
  profileSummary?: string;
  authed?: boolean | null;
  rightSlot?: React.ReactNode;
}

export function BrandMark({ inverse = false }: { inverse?: boolean }) {
  return (
    <span className={`flex items-center gap-2.5 ${inverse ? "text-paper" : "text-ink"}`}>
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="2"
          y="2"
          width="20"
          height="20"
          rx="6"
          fill={inverse ? "#fdfbf7" : "#1f1b16"}
        />
        <path
          d="M7 14.5C7 11.46 9.24 9 12 9s5 2.46 5 5.5"
          stroke={inverse ? "#1f1b16" : "#f7f4ee"}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <line
          x1="6"
          y1="14.5"
          x2="18"
          y2="14.5"
          stroke={inverse ? "#1f1b16" : "#f7f4ee"}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle cx="12" cy="7.2" r="1.35" fill="#b8401e" />
      </svg>
      <span className="text-[15px] font-semibold tracking-tight">Twiggy Genie</span>
    </span>
  );
}

const NAV_ITEMS = [
  { href: "/", label: "Concierge", icon: MessageSquare },
  { href: "/orders", label: "Orders", icon: Receipt },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppHeader({ profileSummary, authed, rightSlot }: AppHeaderProps) {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-30 pt-3 pb-2 px-3 sm:px-6">
      <div className="mx-auto flex h-12 max-w-[1440px] items-center justify-between gap-4 rounded-2xl border border-line bg-surface/88 px-3.5 shadow-[0_2px_12px_rgba(31,27,22,0.04)] backdrop-blur-md">
        <div className="flex items-center gap-4">
          <Link href="/" className="shrink-0 pl-1">
            <BrandMark />
          </Link>
        </div>

        {/* Centered precision segmented nav (navbar.gallery pattern) */}
        <nav
          className="hidden items-center gap-0.5 rounded-xl border border-line bg-paper p-0.5 sm:flex"
          aria-label="Primary"
        >
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                className={`flex h-7 items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-medium transition-colors ${
                  active
                    ? "bg-surface text-ink shadow-[0_1px_2px_rgba(31,27,22,0.08)]"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${active ? "text-accent" : "text-ink-muted"}`}
                  strokeWidth={1.6}
                />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2.5">
          {profileSummary ? (
            <div className="hidden items-center gap-1.5 rounded-lg border border-line bg-paper px-2.5 py-1 font-mono text-[11px] text-ink-secondary xl:flex">
              <ShieldCheck className="h-3.5 w-3.5 text-ok" strokeWidth={1.7} />
              <span>{profileSummary}</span>
            </div>
          ) : (
            <span className="hidden items-center gap-1.5 rounded-lg border border-line bg-paper px-2.5 py-1 font-mono text-[11px] text-ink-secondary md:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-ok" />
              /mcp online
            </span>
          )}

          {rightSlot}

          {authed === false && (
            <Link
              href="/login"
              className="flex h-8 items-center rounded-[10px] bg-ink px-3.5 text-[12px] font-medium text-paper transition-colors hover:bg-accent"
            >
              Sign in
            </Link>
          )}
        </div>
      </div>

      {/* Compact mobile nav strip */}
      <nav
        className="mx-auto mt-2 flex max-w-[1440px] items-center justify-center gap-1 rounded-xl border border-line bg-surface/90 p-1 backdrop-blur-md sm:hidden"
        aria-label="Mobile navigation"
      >
        {NAV_ITEMS.map(({ href, label }) => {
          const active = pathname === href;
          return (
            <Link
              key={href}
              href={href}
              className={`flex-1 rounded-lg py-1.5 text-center text-[12px] font-medium transition-colors ${
                active ? "bg-ink text-paper" : "text-ink-secondary"
              }`}
            >
              {label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
