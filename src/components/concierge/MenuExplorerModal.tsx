"use client";

import { memo, useCallback, useEffect, useId, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRightLeft,
  Check,
  Clock,
  Compass,
  Filter,
  Scale,
  Search,
  ShieldAlert,
  Star,
  X,
} from "lucide-react";
import { DishCard, type DishCardData } from "../MenuPrimitives";
import type {
  AlternativesResultData,
  CityInsightsData,
  CompareResultData,
  MenuResponse,
  PublicDishSummary,
  PublicRestaurantSummary,
  SearchRestaurantItem,
  SearchRestaurantsResponse,
} from "./types";

interface MenuExplorerModalProps {
  open: boolean;
  onClose: () => void;
  onAddDish: (dish: DishCardData) => boolean | void | Promise<boolean | void>;
  cartQuantities?: Record<string, number>;
  busy?: boolean;
  defaultMaxPrice?: number;
}

function toDishCardData(
  dish: PublicDishSummary,
  restaurant: Pick<PublicRestaurantSummary, "id" | "name" | "cuisine" | "rating" | "eta_minutes">,
): DishCardData {
  return {
    id: dish.id,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    cuisine: restaurant.cuisine,
    rating: dish.rating ?? restaurant.rating,
    eta_minutes: restaurant.eta_minutes,
    name: dish.name,
    veg_type: dish.veg_type,
    jain_friendly: dish.jain_friendly,
    spice_level: dish.spice_level,
    allergens: dish.allergens,
    price: dish.price,
    prep_minutes: dish.prep_minutes,
  };
}

export const MenuExplorerModal = memo(function MenuExplorerModal({
  open,
  onClose,
  onAddDish,
  cartQuantities = {},
  busy = false,
  defaultMaxPrice,
}: MenuExplorerModalProps) {
  const titleId = useId();

  const [query, setQuery] = useState("");
  const [cuisine, setCuisine] = useState("");
  const [vegOnly, setVegOnly] = useState(false);
  const [minSpice, setMinSpice] = useState("");
  const [maxSpice, setMaxSpice] = useState("");
  const [maxPrice, setMaxPrice] = useState(
    defaultMaxPrice ? String(defaultMaxPrice) : "",
  );
  const [maxEta, setMaxEta] = useState("");

  const [insights, setInsights] = useState<CityInsightsData | null>(null);
  const [restaurants, setRestaurants] = useState<SearchRestaurantItem[]>([]);
  const [searchWarnings, setSearchWarnings] = useState<string[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedRestId, setSelectedRestId] = useState<string | null>(null);
  const selectedRestIdRef = useRef<string | null>(selectedRestId);
  selectedRestIdRef.current = selectedRestId;
  const [menuData, setMenuData] = useState<MenuResponse | null>(null);
  const [menuTab, setMenuTab] = useState<"safe" | "blocked">("safe");
  const [loadingMenu, setLoadingMenu] = useState(false);
  const [menuError, setMenuError] = useState<string | null>(null);

  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareResult, setCompareResult] = useState<CompareResultData | null>(null);
  const [loadingCompare, setLoadingCompare] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [showCompareView, setShowCompareView] = useState(false);

  const [altResult, setAltResult] = useState<AlternativesResultData | null>(null);
  const [loadingAlt, setLoadingAlt] = useState(false);
  const [altError, setAltError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const loadMenu = useCallback(async (restaurantId: string, cursor?: string) => {
    setLoadingMenu(true);
    setMenuError(null);
    setShowCompareView(false);
    setAltResult(null);
    setAltError(null);
    try {
      const sp = new URLSearchParams({ include_blocked: "true" });
      if (cursor) sp.set("cursor", cursor);
      const res = await fetch(
        `/api/restaurants/${encodeURIComponent(restaurantId)}/menu?${sp.toString()}`,
      );
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error?.message ?? "Could not load menu.");
      }
      const data = (await res.json()) as MenuResponse;
      setMenuData((prev) =>
        cursor && prev && prev.restaurant.id === data.restaurant.id
          ? {
              ...data,
              dishes: [...prev.dishes, ...data.dishes],
              blocked: prev.blocked ?? data.blocked,
            }
          : data,
      );
    } catch (err) {
      setMenuError(err instanceof Error ? err.message : "Failed to load menu.");
    } finally {
      setLoadingMenu(false);
    }
  }, []);

  const fetchKitchens = useCallback(async () => {
    setLoadingList(true);
    setListError(null);
    try {
      const sp = new URLSearchParams({ limit: "5" });
      if (query.trim()) sp.set("query", query.trim());
      if (cuisine.trim()) sp.set("cuisine", cuisine.trim());
      if (vegOnly) sp.set("veg_only", "true");
      if (minSpice !== "") sp.set("min_spice", minSpice);
      if (maxSpice !== "") sp.set("max_spice", maxSpice);
      if (maxPrice !== "") sp.set("max_price", maxPrice);
      if (maxEta !== "") sp.set("max_eta_minutes", maxEta);

      const res = await fetch(`/api/restaurants?${sp.toString()}`);
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error?.message ?? "Could not search kitchens.");
      }
      const data = (await res.json()) as SearchRestaurantsResponse;
      setRestaurants(data.restaurants);
      setSearchWarnings(data.warnings ?? []);

      if (data.restaurants.length > 0) {
        const currentSelected = selectedRestIdRef.current;
        const stillVisible =
          currentSelected !== null &&
          data.restaurants.some((r) => r.id === currentSelected);
        if (!stillVisible) {
          const firstId = data.restaurants[0]!.id;
          selectedRestIdRef.current = firstId;
          setSelectedRestId(firstId);
          void loadMenu(firstId);
        }
      } else {
        selectedRestIdRef.current = null;
        setSelectedRestId(null);
        setMenuData(null);
        setMenuError(null);
        setAltResult(null);
        setAltError(null);
      }
    } catch (err) {
      setListError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setLoadingList(false);
    }
  }, [query, cuisine, vegOnly, minSpice, maxSpice, maxPrice, maxEta, loadMenu]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch("/api/discover/insights")
      .then(async (res) => {
        if (!res.ok || !active) return;
        const data = (await res.json()) as CityInsightsData;
        if (active) setInsights(data);
      })
      .catch(() => {
        // Non-blocking insights bar
      });
    void fetchKitchens();
    return () => {
      active = false;
    };
    // Only trigger initial load when opened; subsequent searches use the filter form
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const toggleCompareId = useCallback((id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= 4) return prev;
      return [...prev, id];
    });
  }, []);

  const runCompare = useCallback(async () => {
    if (compareIds.length < 2) return;
    setLoadingCompare(true);
    setCompareError(null);
    setShowCompareView(true);
    try {
      const res = await fetch("/api/discover/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurant_ids: compareIds }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error?.message ?? "Comparison failed.");
      }
      setCompareResult((await res.json()) as CompareResultData);
    } catch (err) {
      setCompareError(err instanceof Error ? err.message : "Could not compare kitchens.");
    } finally {
      setLoadingCompare(false);
    }
  }, [compareIds]);

  const findSubstitutes = useCallback(
    async (dishId: string) => {
      setLoadingAlt(true);
      setAltError(null);
      try {
        const res = await fetch("/api/discover/alternatives", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            dish_id: dishId,
            max_price: maxPrice ? Number.parseInt(maxPrice, 10) || undefined : undefined,
            max_spice: maxSpice !== "" ? Number.parseInt(maxSpice, 10) : undefined,
            max_eta_minutes: maxEta ? Number.parseInt(maxEta, 10) || undefined : undefined,
            limit: 6,
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => null);
          throw new Error(err?.error?.message ?? "Could not find alternatives.");
        }
        setAltResult((await res.json()) as AlternativesResultData);
      } catch (err) {
        setAltError(err instanceof Error ? err.message : "Could not load alternatives.");
      } finally {
        setLoadingAlt(false);
      }
    },
    [maxPrice, maxSpice, maxEta],
  );

  const resetFilters = useCallback(() => {
    setQuery("");
    setCuisine("");
    setVegOnly(false);
    setMinSpice("");
    setMaxSpice("");
    setMaxPrice("");
    setMaxEta("");
  }, []);

  if (!open) return null;

  const cuisineOptions =
    insights?.cuisines.map((c) => c.cuisine) ??
    [...new Set(restaurants.map((r) => r.cuisine))];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="glass-panel animate-rise flex max-h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="inline-flex items-center gap-2 text-[17px] font-semibold text-fg"
            >
              <Compass className="h-4.5 w-4.5 text-saffron" strokeWidth={1.8} />
              Kitchen &amp; menu explorer
            </h2>
            {insights ? (
              <p className="mt-0.5 font-mono text-[11px] text-fg-muted tabular-nums">
                {insights.city}: {insights.open_restaurants} open kitchens,{" "}
                {insights.safe_dishes}/{insights.total_dishes} safe dishes
                {insights.fastest_eta_minutes !== null
                  ? `, fastest ${insights.fastest_eta_minutes}m`
                  : ""}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close kitchen explorer"
            className="recessed-well flex h-9 w-9 items-center justify-center rounded-xl text-fg-secondary hover:border-border-strong hover:text-fg"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        {/* Filter bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void fetchKitchens();
          }}
          className="border-b border-border bg-bg-deep/55 px-5 py-3"
        >
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-7">
            <div className="recessed-well flex items-center gap-2 rounded-xl px-3 py-1.5 lg:col-span-2">
              <Search className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.8} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Dish or kitchen name"
                aria-label="Search dishes or kitchens"
                className="w-full bg-transparent text-[13px] text-fg placeholder:text-fg-muted focus:outline-none"
              />
            </div>

            <select
              value={cuisine}
              onChange={(e) => setCuisine(e.target.value)}
              aria-label="Filter by cuisine"
              className="recessed-well h-9 rounded-xl px-2.5 text-[13px] text-fg"
            >
              <option value="">All cuisines</option>
              {cuisineOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <input
              type="number"
              min={1}
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
              placeholder="Max ₹"
              aria-label="Maximum dish price in rupees"
              className="recessed-well h-9 rounded-xl px-3 font-mono text-[13px] text-fg placeholder:text-fg-muted"
            />

            <input
              type="number"
              min={1}
              max={180}
              value={maxEta}
              onChange={(e) => setMaxEta(e.target.value)}
              placeholder="Max ETA (m)"
              aria-label="Maximum delivery ETA in minutes"
              className="recessed-well h-9 rounded-xl px-3 font-mono text-[13px] text-fg placeholder:text-fg-muted"
            />

            <div className="flex items-center gap-1.5">
              <select
                value={minSpice}
                onChange={(e) => setMinSpice(e.target.value)}
                aria-label="Minimum spice level"
                className="recessed-well h-9 flex-1 rounded-xl px-2 font-mono text-[12px] text-fg"
              >
                <option value="">Min spice</option>
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={String(n)}>
                    {n}+
                  </option>
                ))}
              </select>
              <select
                value={maxSpice}
                onChange={(e) => setMaxSpice(e.target.value)}
                aria-label="Maximum spice level"
                className="recessed-well h-9 flex-1 rounded-xl px-2 font-mono text-[12px] text-fg"
              >
                <option value="">Max spice</option>
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={String(n)}>
                    ≤{n}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-pressed={vegOnly}
                onClick={() => setVegOnly((v) => !v)}
                className={`h-9 rounded-xl border px-2.5 text-[12px] font-semibold transition-colors ${
                  vegOnly
                    ? "border-ok/40 bg-ok-soft text-ok"
                    : "border-border bg-bg-deep text-fg-secondary hover:text-fg"
                }`}
              >
                Veg
              </button>
              <button
                type="submit"
                disabled={loadingList}
                className="ember-btn inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-[12px] font-semibold text-white disabled:opacity-50"
              >
                <Filter className="h-3.5 w-3.5" strokeWidth={2} />
                {loadingList ? "..." : "Filter"}
              </button>
            </div>
          </div>
        </form>

        {/* Body */}
        <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[300px_minmax(0,1fr)] lg:overflow-hidden">
          {/* Kitchen list */}
          <div className="flex flex-col border-b border-border bg-bg-deep/35 p-4 lg:min-h-0 lg:overflow-y-auto lg:border-r lg:border-b-0">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-fg-secondary">
                Safe kitchens ({restaurants.length})
              </span>
              {compareIds.length >= 2 ? (
                <button
                  type="button"
                  disabled={loadingCompare}
                  onClick={() => void runCompare()}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-saffron/40 bg-saffron-soft px-2.5 text-[11px] font-semibold text-saffron hover:bg-saffron hover:text-bg"
                >
                  <Scale className="h-3 w-3" strokeWidth={2} />
                  Compare ({compareIds.length})
                </button>
              ) : (
                <span className="font-mono text-[10px] text-fg-muted">
                  Pin 2–4 to compare
                </span>
              )}
            </div>

            {listError ? (
              <p className="rounded-xl border border-danger/35 bg-danger-soft p-3 text-[12px] text-danger">
                {listError}
              </p>
            ) : null}

            {searchWarnings.length > 0 ? (
              <p className="mb-2 rounded-lg border border-warn/30 bg-warn-soft/70 px-2.5 py-1.5 text-[11px] text-warn">
                {searchWarnings[0]}
              </p>
            ) : null}

            {restaurants.length === 0 && !loadingList ? (
              <div className="recessed-well rounded-2xl p-4 text-center text-[13px] text-fg-muted">
                No safe kitchens match those filters.
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-2 block w-full font-semibold text-saffron hover:underline"
                >
                  Reset filters
                </button>
              </div>
            ) : (
              <ul className="space-y-2">
                {restaurants.map((r) => {
                  const selected = selectedRestId === r.id && !showCompareView;
                  const pinned = compareIds.includes(r.id);
                  return (
                    <li
                      key={r.id}
                      className={`rounded-2xl border p-3 transition-colors ${
                        selected
                          ? "border-saffron/50 bg-surface-2"
                          : "border-border bg-surface/65 hover:border-border-strong"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRestId(r.id);
                            void loadMenu(r.id);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate text-[14px] font-semibold text-fg">
                            {r.name}
                          </p>
                          <p className="mt-0.5 text-[12px] text-fg-muted">
                            {r.cuisine}
                          </p>
                          <div className="mt-2 flex items-center gap-3 font-mono text-[11px] text-fg-secondary tabular-nums">
                            <span className="inline-flex items-center gap-1">
                              <Star className="h-3 w-3 fill-saffron text-saffron" />
                              {r.rating.toFixed(1)}
                            </span>
                            {r.eta_minutes !== undefined ? (
                              <span className="inline-flex items-center gap-1">
                                <Clock className="h-3 w-3 text-fg-muted" />
                                {r.eta_minutes}m
                              </span>
                            ) : null}
                            <span>{r.dishes.length} safe</span>
                          </div>
                        </button>

                        <button
                          type="button"
                          aria-pressed={pinned}
                          aria-label={`Pin ${r.name} for comparison`}
                          onClick={() => toggleCompareId(r.id)}
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-[11px] transition-colors ${
                            pinned
                              ? "border-saffron bg-saffron text-bg"
                              : "border-border bg-bg-deep text-fg-muted hover:text-fg"
                          }`}
                        >
                          {pinned ? <Check className="h-3.5 w-3.5" strokeWidth={2.3} /> : "+"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Menu / Compare detail pane */}
          <div className="flex flex-col p-4 sm:p-5 lg:min-h-0 lg:overflow-y-auto">
            {showCompareView ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
                  <div>
                    <h3 className="text-[15px] font-semibold text-fg">
                      Side-by-side kitchen comparison
                    </h3>
                    <p className="text-[12px] text-fg-muted">
                      Evaluated against your profile diet, allergens, city, and open hours.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCompareView(false)}
                    className="recessed-well rounded-lg px-3 py-1.5 text-[12px] font-medium text-fg-secondary hover:text-fg"
                  >
                    Back to menu
                  </button>
                </div>

                {loadingCompare ? (
                  <p className="py-10 text-center text-[13px] text-fg-muted">
                    Comparing kitchens...
                  </p>
                ) : compareError ? (
                  <p className="rounded-xl border border-danger/35 bg-danger-soft p-3 text-[13px] text-danger">
                    {compareError}
                  </p>
                ) : compareResult ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {compareResult.restaurants.map((rest) => (
                      <div
                        key={rest.id}
                        className="glass-card rounded-2xl p-4 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h4 className="text-[15px] font-semibold text-fg">
                              {rest.name}
                            </h4>
                            <p className="text-[12px] text-fg-muted">
                              {rest.cuisine} · {rest.city}
                            </p>
                          </div>
                          <span
                            className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                              rest.is_open
                                ? "border-ok/30 bg-ok-soft text-ok"
                                : "border-danger/30 bg-danger-soft text-danger"
                            }`}
                          >
                            {rest.is_open ? "Open" : "Closed"}
                          </span>
                        </div>

                        <dl className="grid grid-cols-2 gap-2 border-t border-border pt-2.5 font-mono text-[12px] tabular-nums">
                          <div>
                            <dt className="text-[10px] text-fg-muted">Rating / ETA</dt>
                            <dd className="text-fg">
                              {rest.rating.toFixed(1)}★ · {rest.eta_minutes ?? "—"}m
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[10px] text-fg-muted">Safe / Blocked</dt>
                            <dd className="text-fg">
                              <span className="text-ok">{rest.safe_dish_count}</span> /{" "}
                              <span className="text-warn">{rest.blocked_dish_count}</span>
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[10px] text-fg-muted">Min / Avg ₹</dt>
                            <dd className="text-saffron">
                              {rest.min_safe_price !== null
                                ? `₹${rest.min_safe_price} / ₹${rest.avg_safe_price ?? rest.min_safe_price}`
                                : "None"}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[10px] text-fg-muted">Spice range</dt>
                            <dd className="text-fg">
                              {rest.spice_range
                                ? `${rest.spice_range[0]}–${rest.spice_range[1]} / 5`
                                : "—"}
                            </dd>
                          </div>
                        </dl>

                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRestId(rest.id);
                            void loadMenu(rest.id);
                          }}
                          className="recessed-well w-full rounded-xl py-2 text-[12px] font-semibold text-fg hover:border-border-strong"
                        >
                          Inspect menu
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : loadingMenu && !menuData ? (
              <p className="py-12 text-center text-[13px] text-fg-muted">
                Loading menu...
              </p>
            ) : menuError ? (
              <p className="rounded-xl border border-danger/35 bg-danger-soft p-3 text-[13px] text-danger">
                {menuError}
              </p>
            ) : menuData ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                  <div>
                    <h3 className="text-[16px] font-semibold text-fg">
                      {menuData.restaurant.name}
                    </h3>
                    <p className="text-[12px] text-fg-muted">
                      {menuData.restaurant.cuisine} · {menuData.restaurant.open_hours}
                      {menuData.restaurant.eta_minutes !== undefined
                        ? ` · ${menuData.restaurant.eta_minutes}m ETA`
                        : ""}
                    </p>
                  </div>

                  <div className="recessed-well flex rounded-xl p-1 text-[12px]" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={menuTab === "safe"}
                      onClick={() => setMenuTab("safe")}
                      className={`rounded-lg px-3 py-1 font-semibold transition-colors ${
                        menuTab === "safe"
                          ? "border border-border-strong bg-surface-2 text-fg"
                          : "text-fg-muted hover:text-fg"
                      }`}
                    >
                      Safe ({menuData.total_safe_count})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={menuTab === "blocked"}
                      onClick={() => setMenuTab("blocked")}
                      className={`rounded-lg px-3 py-1 font-semibold transition-colors ${
                        menuTab === "blocked"
                          ? "border border-border-strong bg-surface-2 text-fg"
                          : "text-fg-muted hover:text-fg"
                      }`}
                    >
                      Blocked ({menuData.hidden_count})
                    </button>
                  </div>
                </div>

                {menuData.warnings.length > 0 ? (
                  <ul className="space-y-1 rounded-xl border border-warn/30 bg-warn-soft p-3 text-[12px] text-warn">
                    {menuData.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                ) : null}

                {menuTab === "safe" ? (
                  <>
                    {menuData.dishes.length === 0 ? (
                      <p className="py-10 text-center text-[13px] text-fg-muted">
                        No safe dishes available at this kitchen under your current profile.
                      </p>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {menuData.dishes.map((dish) => (
                          <DishCard
                            key={dish.id}
                            dish={toDishCardData(dish, menuData.restaurant)}
                            inCartQty={cartQuantities[dish.id]}
                            busy={busy}
                            onAdd={onAddDish}
                          />
                        ))}
                      </div>
                    )}
                    {menuData.next_cursor ? (
                      <button
                        type="button"
                        disabled={loadingMenu}
                        onClick={() =>
                          void loadMenu(menuData.restaurant.id, menuData.next_cursor!)
                        }
                        className="recessed-well w-full rounded-xl py-2.5 text-[12px] font-semibold text-fg-secondary hover:border-border-strong hover:text-fg disabled:opacity-50"
                      >
                        {loadingMenu ? "Loading more..." : "Load more safe dishes"}
                      </button>
                    ) : null}
                  </>
                ) : (
                  <div className="space-y-3">
                    {!menuData.blocked || menuData.blocked.length === 0 ? (
                      <p className="py-10 text-center text-[13px] text-fg-muted">
                        All dishes on this menu pass your dietary and allergen rules.
                      </p>
                    ) : (
                      <ul className="space-y-2">
                        {menuData.blocked.map((b) => (
                          <li
                            key={b.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/25 bg-danger-soft/45 p-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-danger" />
                                <span className="truncate text-[13px] font-semibold text-fg">
                                  {b.name}
                                </span>
                                <span className="rounded border border-danger/35 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-danger">
                                  {b.code}
                                </span>
                              </div>
                              <p className="mt-1 text-[12px] text-fg-secondary">
                                {b.reason}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={loadingAlt}
                              onClick={() => void findSubstitutes(b.id)}
                              className="recessed-well inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold text-saffron hover:border-saffron/50"
                            >
                              <ArrowRightLeft className="h-3 w-3" />
                              Find safe substitute
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}

                    {altError ? (
                      <p className="rounded-xl border border-danger/35 bg-danger-soft p-3 text-[12px] text-danger">
                        {altError}
                      </p>
                    ) : null}

                    {loadingAlt ? (
                      <p className="text-[12px] text-fg-muted">
                        Searching safe substitutes...
                      </p>
                    ) : altResult ? (
                      <div className="space-y-3 rounded-2xl border border-border-strong bg-surface/80 p-4">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-fg">
                            <AlertCircle className="h-3.5 w-3.5 text-saffron" />
                            Safe substitutes for {altResult.source_dish?.name ?? "dish"}
                          </h4>
                          <button
                            type="button"
                            onClick={() => setAltResult(null)}
                            className="text-[11px] text-fg-muted hover:text-fg"
                          >
                            Dismiss
                          </button>
                        </div>

                        {altResult.same_restaurant.length > 0 ? (
                          <div className="space-y-2">
                            <p className="text-[11px] font-semibold text-fg-secondary">
                              Same kitchen
                            </p>
                            <div className="grid gap-2.5 sm:grid-cols-2">
                              {altResult.same_restaurant.slice(0, 4).map((d) => (
                                <DishCard
                                  key={d.id}
                                  dish={toDishCardData(d, {
                                    id: d.restaurant_id,
                                    name: d.restaurant_name,
                                    cuisine: menuData.restaurant.cuisine,
                                    rating: d.rating,
                                    eta_minutes: d.eta_minutes,
                                  })}
                                  inCartQty={cartQuantities[d.id]}
                                  busy={busy}
                                  onAdd={onAddDish}
                                />
                              ))}
                            </div>
                          </div>
                        ) : null}

                        {altResult.city_wide.length > 0 ? (
                          <div className="space-y-2">
                            <p className="text-[11px] font-semibold text-fg-secondary">
                              Across {insights?.city ?? "your city"}
                            </p>
                            <div className="grid gap-2.5 sm:grid-cols-2">
                              {altResult.city_wide.slice(0, 4).map((d) => (
                                <DishCard
                                  key={d.id}
                                  dish={toDishCardData(d, {
                                    id: d.restaurant_id,
                                    name: d.restaurant_name,
                                    cuisine: d.cuisine,
                                    rating: d.rating,
                                    eta_minutes: d.eta_minutes,
                                  })}
                                  inCartQty={cartQuantities[d.id]}
                                  busy={busy}
                                  onAdd={onAddDish}
                                />
                              ))}
                            </div>
                          </div>
                        ) : null}

                        {altResult.same_restaurant.length === 0 &&
                        altResult.city_wide.length === 0 ? (
                          <p className="text-[12px] text-fg-muted">
                            No safe substitutes found matching your filters.
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            ) : (
              <p className="py-12 text-center text-[13px] text-fg-muted">
                Select a kitchen on the left to inspect safe and blocked dishes.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});
