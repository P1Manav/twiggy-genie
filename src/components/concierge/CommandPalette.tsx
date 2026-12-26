"use client";

import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  Compass,
  RefreshCw,
  Search,
  Settings,
  ShoppingBag,
  Sparkles,
  Trash2,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { getTimePrompts, SAFETY_TRAP_DEMOS } from "./types";

interface PaletteItem {
  id: string;
  group: "Workspace" | "Cart & order" | "Quick prompts";
  label: string;
  detail: string;
  icon: React.ReactNode;
  disabled?: boolean;
  onSelect: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onOpenExplorer?: () => void;
  onOpenComboBuilder?: () => void;
  onOpenTelemetry?: () => void;
  onClearCart?: () => void;
  onRefreshPreview?: () => void;
  onSendPrompt?: (prompt: string) => void;
  onNavigate?: (href: string) => void;
  hasCartItems?: boolean;
}

export const CommandPalette = memo(function CommandPalette({
  open,
  onClose,
  onOpenExplorer,
  onOpenComboBuilder,
  onOpenTelemetry,
  onClearCart,
  onRefreshPreview,
  onSendPrompt,
  onNavigate,
  hasCartItems = false,
}: CommandPaletteProps) {
  const titleId = useId();
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const [search, setSearch] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    setSearch("");
    setActiveIndex(0);
    const id = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const navigateTo = (href: string) => {
      if (onNavigate) {
        onNavigate(href);
      } else if (typeof window !== "undefined") {
        window.location.assign(href);
      }
      onClose();
    };

    const list: PaletteItem[] = [];

    if (onOpenExplorer) {
      list.push({
        id: "explore-kitchens",
        group: "Workspace",
        label: "Explore kitchens & menus",
        detail: "Filter safe dishes, inspect blocked items, compare kitchens",
        icon: <Compass className="h-4 w-4 text-saffron" strokeWidth={1.8} />,
        onSelect: () => {
          onClose();
          onOpenExplorer();
        },
      });
    }

    if (onOpenComboBuilder) {
      list.push({
        id: "build-combo",
        group: "Workspace",
        label: "Build meal combo",
        detail: "Curate multi-dish safe meal within budget & servings",
        icon: <UtensilsCrossed className="h-4 w-4 text-flame" strokeWidth={1.8} />,
        onSelect: () => {
          onClose();
          onOpenComboBuilder();
        },
      });
    }

    if (onOpenTelemetry) {
      list.push({
        id: "agent-telemetry",
        group: "Workspace",
        label: "Agent telemetry",
        detail: "View turn latency, fallback rate, tokens & tool health",
        icon: <Activity className="h-4 w-4 text-ok" strokeWidth={1.8} />,
        onSelect: () => {
          onClose();
          onOpenTelemetry();
        },
      });
    }

    list.push({
      id: "nav-orders",
      group: "Workspace",
      label: "Orders & receipts",
      detail: "Track orders, inspect spend analytics, reorder, export receipt",
      icon: <ShoppingBag className="h-4 w-4 text-fg-secondary" strokeWidth={1.8} />,
      onSelect: () => navigateTo("/orders"),
    });

    list.push({
      id: "nav-settings",
      group: "Workspace",
      label: "Settings & MCP tokens",
      detail: "Edit diet, allergens, city, budget & bearer tokens",
      icon: <Settings className="h-4 w-4 text-fg-secondary" strokeWidth={1.8} />,
      onSelect: () => navigateTo("/settings"),
    });

    if (onRefreshPreview) {
      list.push({
        id: "refresh-preview",
        group: "Cart & order",
        label: "Refresh order preview",
        detail: hasCartItems
          ? "Recompute confirmation ticket & 10m TTL"
          : "Add an item to your cart first",
        icon: <RefreshCw className="h-4 w-4 text-saffron" strokeWidth={1.8} />,
        disabled: !hasCartItems,
        onSelect: () => {
          onClose();
          onRefreshPreview();
        },
      });
    }

    if (onClearCart) {
      list.push({
        id: "clear-cart",
        group: "Cart & order",
        label: "Clear cart",
        detail: hasCartItems
          ? "Remove all items and reset pending confirmation"
          : "Cart is already empty",
        icon: <Trash2 className="h-4 w-4 text-danger" strokeWidth={1.8} />,
        disabled: !hasCartItems,
        onSelect: () => {
          onClose();
          onClearCart();
        },
      });
    }

    if (onSendPrompt) {
      const promptItems = [...getTimePrompts(), ...SAFETY_TRAP_DEMOS];
      for (const p of promptItems) {
        list.push({
          id: `prompt-${p.label}`,
          group: "Quick prompts",
          label: p.label,
          detail: p.prompt,
          icon: <Sparkles className="h-4 w-4 text-saffron" strokeWidth={1.8} />,
          onSelect: () => {
            onClose();
            onSendPrompt(p.prompt);
          },
        });
      }
    }

    return list;
  }, [
    onOpenExplorer,
    onOpenComboBuilder,
    onOpenTelemetry,
    onClearCart,
    onRefreshPreview,
    onSendPrompt,
    onNavigate,
    onClose,
    hasCartItems,
  ]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.detail.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q),
    );
  }, [items, search]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(0);
    }
  }, [filtered.length, activeIndex]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (filtered.length > 0) {
          setActiveIndex((prev) => (prev + 1) % filtered.length);
        }
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (filtered.length > 0) {
          setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
        }
        return;
      }
      if (e.key === "Enter") {
        const chosen = filtered[activeIndex];
        if (chosen && !chosen.disabled) {
          e.preventDefault();
          chosen.onSelect();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose, filtered, activeIndex]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 p-4 pt-[10vh] backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="glass-panel animate-rise w-full max-w-xl overflow-hidden rounded-2xl"
      >
        <h2 id={titleId} className="sr-only">
          Command palette
        </h2>

        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-fg-muted" strokeWidth={1.8} />
          <input
            ref={inputRef}
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setActiveIndex(0);
            }}
            aria-label="Search commands and prompts"
            aria-controls={listboxId}
            aria-activedescendant={
              filtered[activeIndex] ? `cmd-${filtered[activeIndex]!.id}` : undefined
            }
            placeholder="Jump to kitchens, combos, orders, or send a prompt..."
            className="flex-1 bg-transparent text-[14px] text-fg placeholder:text-fg-muted focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="recessed-well flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted hover:text-fg"
          >
            <X className="h-3.5 w-3.5" strokeWidth={2} />
          </button>
        </div>

        <div
          id={listboxId}
          role="listbox"
          aria-label="Available commands"
          className="max-h-[60dvh] overflow-y-auto p-2"
        >
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-fg-muted">
              No matching commands.
            </p>
          ) : (
            filtered.map((item, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  id={`cmd-${item.id}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={item.disabled}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    if (!item.disabled) item.onSelect();
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors disabled:opacity-45 ${
                    isSelected
                      ? "border border-border-strong bg-surface-2 text-fg"
                      : "border border-transparent text-fg-secondary hover:bg-surface/80"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-bg-deep/80">
                      {item.icon}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-fg">
                        {item.label}
                      </p>
                      <p className="truncate text-[11px] text-fg-muted">
                        {item.detail}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="hidden rounded bg-bg-deep/70 px-1.5 py-0.5 font-mono text-[10px] text-fg-muted sm:inline">
                      {item.group}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-fg-muted" strokeWidth={1.8} />
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border bg-bg-deep/60 px-4 py-2 font-mono text-[11px] text-fg-muted">
          <span>↑↓ navigate · Enter run</span>
          <span>Esc close</span>
        </div>
      </div>
    </div>
  );
});
