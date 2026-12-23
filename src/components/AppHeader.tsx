"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessageSquare, Receipt, Settings, ShieldCheck } from "lucide-react";

interface AppHeaderProps {
  profileSummary?: string;
  authed?: boolean | null;
  rightSlot?: React.ReactNode;
}

export function BrandMark() {
  return (
    <span className="flex items-center gap-2.5 text-ink">
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect x="2" y="2" width="20" height="20" rx="6" fill="#1f1b16" />
        <path
          d="M7 14.5C7 11.46 9.24 9 12 9s5 2.46 5 5.5"
          stroke="#f7f4ee"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <line
          x1="6"
          y1="14.5"
          x2="18"
          y2="14.5"
          stroke="#f7f4ee"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle cx="12" cy="7.2" r="1.3" fill="#b8401e" />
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
    <header className="sticky top-0 z-20 h-14 border-b border-line bg-paper/95 backdrop-blur-xs">
      <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="shrink-0">
            <BrandMark />
          </Link>

          <nav className="hidden items-center gap-1 sm:flex" aria-label="Primary">
            {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
              const active = pathname === href;
              return (
                <Link
                  key={href}
                  href={href}
                  className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors ${
                    active
                      ? "bg-raised text-ink"
                      : "text-ink-secondary hover:bg-raised/60 hover:text-ink"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.6} />
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {profileSummary && (
            <div className="hidden items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 font-mono text-[11px] text-ink-secondary lg:flex">
              <ShieldCheck className="h-3.5 w-3.5 text-ok" strokeWidth={1.7} />
              <span>{profileSummary}</span>
            </div>
          )}

          {rightSlot}

          {authed === false && (
            <Link
              href="/login"
              className="flex h-8 items-center rounded-lg bg-ink px-3.5 text-[13px] font-medium text-paper transition-colors hover:bg-ink/90"
            >
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
