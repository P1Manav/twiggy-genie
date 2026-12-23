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
    <span className="inline-flex items-center gap-2.5 text-fg">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-flame text-white">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4.5 15.5C4.5 11.36 7.86 8 12 8s7.5 3.36 7.5 7.5"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <line
            x1="3"
            y1="15.5"
            x2="21"
            y2="15.5"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <circle cx="12" cy="5.5" r="1.5" fill="currentColor" />
        </svg>
      </span>
      <span className="text-[16px] font-bold tracking-[-0.02em]">
        Twiggy<span className="text-flame">.</span>
      </span>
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
    <header className="sticky top-0 z-30 h-16 border-b border-border bg-bg/85 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-[1520px] items-center justify-between gap-4 px-4 sm:px-6">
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
                  className={`flex h-9 items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium transition-colors ${
                    active
                      ? "bg-surface-2 text-fg"
                      : "text-fg-secondary hover:bg-surface hover:text-fg"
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

        <div className="flex items-center gap-3">
          {profileSummary ? (
            <div className="hidden items-center gap-2 rounded-lg border border-border bg-surface px-3 py-1.5 font-mono text-[12px] text-fg-secondary xl:flex">
              <ShieldCheck className="h-3.5 w-3.5 text-ok" strokeWidth={1.8} />
              <span>{profileSummary}</span>
            </div>
          ) : (
            <span className="hidden items-center gap-2 rounded-lg border border-border bg-surface px-3 py-1.5 font-mono text-[12px] text-fg-secondary md:inline-flex">
              <span className="h-2 w-2 rounded-full bg-ok" />
              /mcp online
            </span>
          )}

          {rightSlot}

          {authed === false && (
            <Link
              href="/login"
              className="flex h-9 items-center rounded-lg bg-flame px-4 text-[14px] font-semibold text-white transition-colors hover:bg-flame-hover"
            >
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
