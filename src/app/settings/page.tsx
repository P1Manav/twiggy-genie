"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, Check, Copy, KeyRound, LogOut, ShieldCheck, Terminal, Trash2, X } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { StatusPill } from "@/components/MenuPrimitives";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
const DIET_LABELS: Record<(typeof DIETS)[number], string> = {
  veg: "Vegetarian",
  jain: "Jain (no root veg, onion, or garlic)",
  eggetarian: "Eggetarian",
  nonveg: "Non-vegetarian",
};
const ALLERGENS = [
  "peanut",
  "tree_nut",
  "gluten",
  "dairy",
  "soy",
  "egg",
  "shellfish",
  "fish",
] as const;

const DEFAULT_MCP_ORIGIN = "https://twiggy-genie-psi-gray.vercel.app";

const emptySubscribe = () => () => {};

type McpClientTab = "claude" | "cursor" | "inspector";

function buildMcpClientConfig(tab: McpClientTab, endpoint: string, token: string): string {
  if (tab === "claude") {
    return JSON.stringify(
      {
        mcpServers: {
          "twiggy-genie": {
            command: "npx",
            args: [
              "-y",
              "mcp-remote",
              endpoint,
              "--header",
              `Authorization: Bearer ${token}`,
            ],
          },
        },
      },
      null,
      2,
    );
  }
  if (tab === "cursor") {
    return JSON.stringify(
      {
        mcpServers: {
          "twiggy-genie": {
            url: endpoint,
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        },
      },
      null,
      2,
    );
  }
  return `npx @modelcontextprotocol/inspector --transport http --server-url ${endpoint} --header "Authorization: Bearer ${token}"`;
}

interface ProfileData {
  email: string;
  city: string;
  address: string;
  diet: string;
  allergens: string[];
  default_budget: number;
}

interface TokenRow {
  id: string;
  label: string;
  token_prefix: string;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

interface DietaryImpactSnapshot {
  city: string;
  diet: string;
  allergens: string[];
  open_restaurants: number;
  closed_restaurants: number;
  total_dishes: number;
  safe_dishes: number;
  blocked_by_diet: number;
  blocked_by_allergen: number;
  cuisines: number;
}

interface DietaryImpactPreview {
  current: DietaryImpactSnapshot;
  projected: DietaryImpactSnapshot;
  delta: {
    open_restaurants: number;
    safe_dishes: number;
    blocked_by_diet: number;
    blocked_by_allergen: number;
    cuisines: number;
  };
  cart_conflicts: Array<{
    dish_id: string;
    dish_name: string;
    restaurant_name: string;
    reason: string;
  }>;
  warnings: string[];
}

function formatDelta(n: number): string {
  if (n > 0) return `+${n}`;
  return String(n);
}

function formatShortDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function SettingsPage() {
  const router = useRouter();
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<ProfileData | null>(null);
  const [budgetInput, setBudgetInput] = useState("500");
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [newLabel, setNewLabel] = useState("Claude Desktop");
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedConfig, setCopiedConfig] = useState(false);
  const [mcpTab, setMcpTab] = useState<McpClientTab>("claude");
  const mcpOrigin = useSyncExternalStore(
    emptySubscribe,
    () => (typeof window !== "undefined" && window.location?.origin ? window.location.origin : DEFAULT_MCP_ORIGIN),
    () => DEFAULT_MCP_ORIGIN,
  );
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [creatingToken, setCreatingToken] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [customAllergen, setCustomAllergen] = useState("");
  const [safetyPreview, setSafetyPreview] = useState<DietaryImpactPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const configCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (configCopyTimerRef.current) clearTimeout(configCopyTimerRef.current);
    };
  }, []);

  const fetchSettingsData = useCallback(async () => {
    try {
      const [pRes, tRes] = await Promise.all([
        fetch("/api/profile"),
        fetch("/api/tokens"),
      ]);
      if (pRes.status === 401) {
        return { authed: false as const, error: null };
      }
      if (!pRes.ok) {
        return { authed: true as const, error: "Failed to load profile." };
      }
      const pJson = await pRes.json();
      const loadedTokens = tRes.ok ? ((await tRes.json()).tokens ?? []) : [];
      return {
        authed: true as const,
        profile: pJson.profile as ProfileData,
        tokens: loadedTokens as TokenRow[],
        error: null,
      };
    } catch {
      return { authed: true as const, error: "Failed to load settings." };
    }
  }, []);

  const applySettingsData = useCallback(
    (result: Awaited<ReturnType<typeof fetchSettingsData>>) => {
      if (!mountedRef.current) return;
      setAuthed(result.authed);
      setError(result.error);
      if ("profile" in result && result.profile) {
        setProfile(result.profile);
        setSavedSnapshot(result.profile);
        setBudgetInput(String(result.profile.default_budget));
        setTokens(result.tokens);
      } else if (!result.authed) {
        setProfile(null);
        setSavedSnapshot(null);
        setTokens([]);
      }
      setLoading(false);
    },
    [],
  );

  useEffect(() => {
    let active = true;
    void fetchSettingsData().then((result) => {
      if (active) applySettingsData(result);
    });
    return () => {
      active = false;
    };
  }, [fetchSettingsData, applySettingsData]);

  const candidateCity = profile?.city ?? null;
  const candidateDiet = profile?.diet ?? null;
  const candidateAllergensKey = useMemo(
    () => (profile ? profile.allergens.join("\u0000") : ""),
    [profile],
  );
  const savedSnapshotKey = savedSnapshot
    ? `${savedSnapshot.city}|${savedSnapshot.diet}|${savedSnapshot.allergens.join(",")}`
    : "";

  useEffect(() => {
    if (authed !== true || !candidateCity || !candidateDiet) return;
    const candidateAllergens = candidateAllergensKey
      ? candidateAllergensKey.split("\u0000")
      : [];
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        setPreviewLoading(true);
        setPreviewError(null);
        try {
          const res = await fetch("/api/discover/safety-preview", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              city: candidateCity,
              diet: candidateDiet,
              allergens: candidateAllergens,
            }),
          });
          if (!res.ok) {
            const err = await res.json().catch(() => null);
            throw new Error(
              err?.error?.message ?? "Could not calculate dietary impact.",
            );
          }
          const data = (await res.json()) as DietaryImpactPreview;
          if (!controller.signal.aborted && mountedRef.current) {
            setSafetyPreview(data);
          }
        } catch (err) {
          if ((err as Error)?.name === "AbortError") return;
          if (!controller.signal.aborted && mountedRef.current) {
            setPreviewError(
              err instanceof Error
                ? err.message
                : "Could not calculate dietary impact.",
            );
          }
        } finally {
          if (!controller.signal.aborted && mountedRef.current) {
            setPreviewLoading(false);
          }
        }
      })();
    }, 220);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [authed, candidateCity, candidateDiet, candidateAllergensKey, savedSnapshotKey]);

  const dirty = useMemo(() => {
    if (!profile || !savedSnapshot) return false;
    const parsedBudget = Number(budgetInput);
    const sameBudget =
      Number.isFinite(parsedBudget) &&
      Math.round(parsedBudget) === savedSnapshot.default_budget;
    const sameAllergens =
      profile.allergens.length === savedSnapshot.allergens.length &&
      profile.allergens.every((a, idx) => a === savedSnapshot.allergens[idx]);
    return (
      profile.city !== savedSnapshot.city ||
      profile.diet !== savedSnapshot.diet ||
      profile.address !== savedSnapshot.address ||
      !sameBudget ||
      !sameAllergens
    );
  }, [profile, savedSnapshot, budgetInput]);

  function addCustomAllergen() {
    if (!profile) return;
    const clean = customAllergen.trim().toLowerCase();
    if (clean && !profile.allergens.includes(clean)) {
      setProfile({
        ...profile,
        allergens: [...profile.allergens, clean],
      });
    }
    setCustomAllergen("");
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!profile || savingProfile) return;
    setStatusMsg(null);
    setError(null);

    const parsedBudget = Number(budgetInput);
    if (!Number.isFinite(parsedBudget) || parsedBudget < 50 || parsedBudget > 100000) {
      setError("Soft budget must be between ₹50 and ₹1,00,000.");
      return;
    }

    const roundedBudget = Math.round(parsedBudget);
    setSavingProfile(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          city: profile.city,
          address: profile.address,
          diet: profile.diet,
          allergens: profile.allergens,
          default_budget: roundedBudget,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error?.message ?? "Could not save profile.");
        return;
      }
      const body = await res.json();
      if (!mountedRef.current) return;
      const updated = body.profile as ProfileData;
      setProfile(updated);
      setSavedSnapshot(updated);
      setBudgetInput(String(updated.default_budget));
      setStatusMsg("Profile saved. Pending order confirmations were invalidated.");
    } catch {
      if (mountedRef.current) setError("Network error while saving profile.");
    } finally {
      if (mountedRef.current) setSavingProfile(false);
    }
  }

  async function createToken() {
    if (creatingToken) return;
    setError(null);
    setFreshToken(null);
    setCopiedKey(false);
    setClipboardNotice(null);
    setCreatingToken(true);
    try {
      const res = await fetch("/api/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: newLabel.trim() || "MCP Token" }),
      });
      if (!res.ok) {
        setError("Failed to create token.");
        return;
      }
      const body = await res.json();
      if (!mountedRef.current) return;
      setFreshToken(body.token.token);
      const refreshed = await fetchSettingsData();
      if (mountedRef.current && "tokens" in refreshed && refreshed.tokens) {
        setTokens(refreshed.tokens);
      }
    } catch {
      if (mountedRef.current) setError("Network error while creating token.");
    } finally {
      if (mountedRef.current) setCreatingToken(false);
    }
  }

  async function revokeToken(id: string) {
    if (revokingId) return;
    setRevokingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/tokens?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setError("Failed to revoke token.");
        return;
      }
      const refreshed = await fetchSettingsData();
      if (mountedRef.current && "tokens" in refreshed && refreshed.tokens) {
        setTokens(refreshed.tokens);
      }
    } catch {
      if (mountedRef.current) setError("Network error while revoking token.");
    } finally {
      if (mountedRef.current) setRevokingId(null);
    }
  }

  async function copyFreshToken(token: string) {
    setClipboardNotice(null);
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      setClipboardNotice("Clipboard access unavailable. Select and copy the token manually.");
      return;
    }
    try {
      await navigator.clipboard.writeText(token);
      setCopiedKey(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedKey(false), 1800);
    } catch {
      setClipboardNotice("Could not access clipboard. Select and copy the token manually.");
    }
  }

  async function copyClientConfig(configText: string) {
    setClipboardNotice(null);
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      setClipboardNotice("Clipboard access unavailable. Select and copy the config manually.");
      return;
    }
    try {
      await navigator.clipboard.writeText(configText);
      setCopiedConfig(true);
      if (configCopyTimerRef.current) clearTimeout(configCopyTimerRef.current);
      configCopyTimerRef.current = setTimeout(() => setCopiedConfig(false), 1800);
    } catch {
      setClipboardNotice("Could not access clipboard. Select and copy the config manually.");
    }
  }

  async function signOut() {
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const profileSummary = profile
    ? `${profile.city}, ${profile.diet}${
        profile.allergens.length ? `, no ${profile.allergens.join(", ")}` : ""
      }`
    : undefined;

  const builtInSet = useMemo(() => new Set<string>(ALLERGENS), []);
  const customAllergens = useMemo(
    () => (profile?.allergens ?? []).filter((a) => !builtInSet.has(a)),
    [profile?.allergens, builtInSet],
  );
  const cityChanged = Boolean(profile && savedSnapshot && profile.city !== savedSnapshot.city);
  const mcpEndpoint = `${mcpOrigin}/mcp`;
  const activeConfigText = useMemo(
    () => buildMcpClientConfig(mcpTab, mcpEndpoint, freshToken ?? "<YOUR_BEARER_TOKEN>"),
    [mcpTab, mcpEndpoint, freshToken],
  );

  return (
    <div className="canvas-atmosphere relative min-h-screen text-fg">
      <div className="depth-grid pointer-events-none fixed inset-0 opacity-40" aria-hidden="true" />
      <AppHeader
        authed={authed}
        profileSummary={profileSummary}
        rightSlot={
          profile ? (
            <button
              type="button"
              onClick={signOut}
              className="glass-card inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[13px] font-medium text-fg-secondary hover:text-fg"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.8} />
              Sign out
            </button>
          ) : undefined
        }
      />

      <main id="main-content" className="relative mx-auto max-w-[1200px] space-y-8 px-4 py-10 sm:px-6">
        <div>
          <h1 className="text-[clamp(2rem,4vw,3rem)] font-semibold leading-tight tracking-[-0.025em] text-fg">
            Settings
          </h1>
          <p className="mt-1.5 text-[16px] text-fg-secondary">
            Manage dietary safety rules and bearer tokens for external MCP clients.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-danger/35 bg-danger-soft px-4 py-3 text-[14px] text-danger backdrop-blur-md"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
            <span>{error}</span>
          </div>
        )}

        {statusMsg && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2.5 rounded-xl border border-ok/35 bg-ok-soft px-4 py-3 text-[14px] text-ok backdrop-blur-md"
          >
            <Check className="h-4 w-4 shrink-0" strokeWidth={2.2} />
            <span>{statusMsg}</span>
          </div>
        )}

        {loading ? (
          <div className="grid gap-6 lg:grid-cols-12" aria-busy="true" aria-label="Loading settings">
            <div className="glass-panel space-y-5 rounded-3xl p-6 sm:p-7 lg:col-span-7">
              <div className="h-6 w-56 rounded bg-surface-3/80" />
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="h-11 rounded-xl bg-surface-2/70" />
                <div className="h-11 rounded-xl bg-surface-2/70" />
              </div>
              <div className="h-11 rounded-xl bg-surface-2/70" />
              <div className="thinking-shimmer w-full" />
            </div>
            <div className="glass-panel space-y-4 rounded-3xl p-6 sm:p-7 lg:col-span-5">
              <div className="h-6 w-40 rounded bg-surface-3/80" />
              <div className="h-10 rounded-xl bg-surface-2/70" />
              <div className="h-28 rounded-xl bg-surface-2/50" />
            </div>
          </div>
        ) : authed === false ? (
          <div className="glass-panel flex flex-col items-start justify-between gap-4 rounded-2xl p-7 sm:flex-row sm:items-center sm:p-8">
            <div className="space-y-1">
              <h2 className="text-[18px] font-semibold text-fg">
                Sign in to manage profile and MCP tokens
              </h2>
              <p className="text-[14px] text-fg-secondary">
                Dietary guardrails and bearer tokens belong to your authenticated account.
              </p>
            </div>
            <Link
              href="/login"
              className="ember-btn inline-flex h-11 shrink-0 items-center rounded-xl px-5 text-[14px] font-semibold text-white"
            >
              Sign in
            </Link>
          </div>
        ) : profile ? (
          <div className="grid gap-6 lg:grid-cols-12">
            <section className="glass-panel min-w-0 rounded-3xl p-6 sm:p-7 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[18px] font-semibold text-fg">
                  Dietary profile & delivery address
                </h2>
                {dirty && (
                  <span className="rounded-md border border-warn/35 bg-warn-soft px-2.5 py-0.5 font-mono text-[11px] font-semibold text-warn">
                    Unsaved changes
                  </span>
                )}
              </div>
              <form onSubmit={saveProfile} className="mt-6 space-y-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block space-y-1.5 text-[13px]">
                    <span className="font-medium text-fg-secondary">City</span>
                    <select
                      value={profile.city}
                      onChange={(e) => setProfile({ ...profile, city: e.target.value })}
                      className="recessed-well h-11 w-full rounded-xl px-3 text-[15px] text-fg"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c} className="bg-surface">
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1.5 text-[13px]">
                    <span className="font-medium text-fg-secondary">Diet</span>
                    <select
                      value={profile.diet}
                      onChange={(e) => setProfile({ ...profile, diet: e.target.value })}
                      className="recessed-well h-11 w-full rounded-xl px-3 text-[15px] text-fg"
                    >
                      {DIETS.map((d) => (
                        <option key={d} value={d} className="bg-surface">
                          {DIET_LABELS[d]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {cityChanged && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-xl border border-warn/40 bg-warn-soft px-3.5 py-2.5 text-[13px] text-warn"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
                    <span>
                      Changing your delivery city from{" "}
                      <strong className="font-semibold">{savedSnapshot?.city}</strong> to{" "}
                      <strong className="font-semibold">{profile.city}</strong> will invalidate
                      out-of-city cart items and pending order confirmations when saved.
                    </span>
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-3">
                  <label className="block space-y-1.5 text-[13px] sm:col-span-2">
                    <span className="font-medium text-fg-secondary">Address</span>
                    <input
                      type="text"
                      required
                      value={profile.address}
                      onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                      className="recessed-well h-11 w-full rounded-xl px-3.5 text-[15px] text-fg"
                    />
                    <span className="block text-[12px] text-fg-muted">
                      Editing the address text does not change coordinates, so ETA uses the city centre.
                    </span>
                  </label>
                  <label className="block space-y-1.5 text-[13px]">
                    <span className="font-medium text-fg-secondary">Soft budget (₹)</span>
                    <input
                      type="number"
                      min={50}
                      max={100000}
                      inputMode="numeric"
                      value={budgetInput}
                      onChange={(e) => setBudgetInput(e.target.value)}
                      className="recessed-well h-11 w-full rounded-xl px-3.5 font-mono text-[15px] text-fg tabular-nums"
                    />
                  </label>
                </div>

                <div className="space-y-2.5">
                  <span className="block text-[13px] font-medium text-fg-secondary">
                    Allergens (hard-blocked in code; MCP tools cannot edit these)
                  </span>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Built-in allergens">
                    {ALLERGENS.map((a) => {
                      const active = profile.allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            setProfile({
                              ...profile,
                              allergens: active
                                ? profile.allergens.filter((x) => x !== a)
                                : [...profile.allergens, a],
                            })
                          }
                          className={`h-9 rounded-lg border px-3 font-mono text-[12px] font-semibold transition-colors ${
                            active
                              ? "border-danger bg-danger text-white"
                              : "border-border bg-bg/55 text-fg-secondary hover:border-border-strong hover:text-fg"
                          }`}
                        >
                          {a}
                        </button>
                      );
                    })}
                  </div>

                  {customAllergens.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="font-mono text-[11px] text-fg-muted">Custom:</span>
                      {customAllergens.map((a) => (
                        <button
                          key={a}
                          type="button"
                          aria-pressed="true"
                          aria-label={`Remove custom allergen ${a}`}
                          onClick={() =>
                            setProfile({
                              ...profile,
                              allergens: profile.allergens.filter((x) => x !== a),
                            })
                          }
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-saffron/45 bg-saffron-soft px-2.5 font-mono text-[12px] font-semibold text-saffron transition-colors hover:border-danger/60 hover:bg-danger-soft hover:text-danger"
                        >
                          <span>{a}</span>
                          <X className="h-3 w-3" strokeWidth={2.2} />
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex gap-2 pt-1">
                    <input
                      type="text"
                      aria-label="Custom allergen"
                      placeholder="Custom allergen (e.g. sesame)"
                      value={customAllergen}
                      onChange={(e) => setCustomAllergen(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addCustomAllergen();
                        }
                      }}
                      className="recessed-well h-10 min-w-0 flex-1 rounded-xl px-3.5 text-[14px] text-fg"
                    />
                    <button
                      type="button"
                      onClick={addCustomAllergen}
                      className="glass-card h-10 shrink-0 rounded-xl px-4 text-[14px] font-semibold text-fg"
                    >
                      Add
                    </button>
                  </div>
                </div>

                <div className="recessed-well space-y-3 rounded-2xl p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-fg">
                      <ShieldCheck className="h-4 w-4 text-ok" strokeWidth={1.9} />
                      What-if dietary impact simulator
                    </span>
                    <span className="font-mono text-[11px] text-fg-muted">
                      {previewLoading
                        ? "Calculating..."
                        : safetyPreview
                          ? `${safetyPreview.projected.city} · ${safetyPreview.projected.diet}`
                          : "Live preview"}
                    </span>
                  </div>

                  {previewError ? (
                    <p className="text-[12px] text-danger">{previewError}</p>
                  ) : safetyPreview ? (
                    <>
                      <div className="grid grid-cols-3 gap-2.5">
                        <div className="rounded-xl border border-border bg-surface/75 p-3">
                          <p className="text-[11px] text-fg-muted">Safe dishes</p>
                          <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums">
                            <span className="text-[18px] font-semibold text-fg">
                              {safetyPreview.projected.safe_dishes}
                            </span>
                            <span
                              className={`text-[11px] font-semibold ${
                                safetyPreview.delta.safe_dishes > 0
                                  ? "text-ok"
                                  : safetyPreview.delta.safe_dishes < 0
                                    ? "text-warn"
                                    : "text-fg-muted"
                              }`}
                            >
                              ({formatDelta(safetyPreview.delta.safe_dishes)})
                            </span>
                          </div>
                          <p className="mt-0.5 font-mono text-[10px] text-fg-muted tabular-nums">
                            Now {safetyPreview.current.safe_dishes} of{" "}
                            {safetyPreview.projected.total_dishes}
                          </p>
                        </div>

                        <div className="rounded-xl border border-border bg-surface/75 p-3">
                          <p className="text-[11px] text-fg-muted">Open kitchens</p>
                          <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums">
                            <span className="text-[18px] font-semibold text-fg">
                              {safetyPreview.projected.open_restaurants}
                            </span>
                            <span
                              className={`text-[11px] font-semibold ${
                                safetyPreview.delta.open_restaurants > 0
                                  ? "text-ok"
                                  : safetyPreview.delta.open_restaurants < 0
                                    ? "text-warn"
                                    : "text-fg-muted"
                              }`}
                            >
                              ({formatDelta(safetyPreview.delta.open_restaurants)})
                            </span>
                          </div>
                          <p className="mt-0.5 font-mono text-[10px] text-fg-muted tabular-nums">
                            Now {safetyPreview.current.open_restaurants} open
                          </p>
                        </div>

                        <div className="rounded-xl border border-border bg-surface/75 p-3">
                          <p className="text-[11px] text-fg-muted">Safe cuisines</p>
                          <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums">
                            <span className="text-[18px] font-semibold text-saffron">
                              {safetyPreview.projected.cuisines}
                            </span>
                            <span
                              className={`text-[11px] font-semibold ${
                                safetyPreview.delta.cuisines > 0
                                  ? "text-ok"
                                  : safetyPreview.delta.cuisines < 0
                                    ? "text-warn"
                                    : "text-fg-muted"
                              }`}
                            >
                              ({formatDelta(safetyPreview.delta.cuisines)})
                            </span>
                          </div>
                          <p className="mt-0.5 font-mono text-[10px] text-fg-muted tabular-nums">
                            {safetyPreview.projected.blocked_by_diet} diet ·{" "}
                            {safetyPreview.projected.blocked_by_allergen} allergen blocked
                          </p>
                        </div>
                      </div>

                      {safetyPreview.cart_conflicts.length > 0 && (
                        <div
                          role="alert"
                          className="space-y-1.5 rounded-xl border border-warn/40 bg-warn-soft p-3 text-[12px] text-warn"
                        >
                          <p className="font-semibold">
                            Active cart conflicts ({safetyPreview.cart_conflicts.length})
                          </p>
                          <ul className="space-y-1 text-fg-secondary">
                            {safetyPreview.cart_conflicts.map((conflict) => (
                              <li key={conflict.dish_id} className="font-mono text-[11px]">
                                <span className="font-semibold text-fg">
                                  {conflict.dish_name}
                                </span>{" "}
                                ({conflict.restaurant_name}):{" "}
                                <span className="text-warn">{conflict.reason}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {safetyPreview.warnings.length > 0 && (
                        <ul className="space-y-1 text-[11px] text-fg-muted">
                          {safetyPreview.warnings.map((w, idx) => (
                            <li key={idx}>{w}</li>
                          ))}
                        </ul>
                      )}
                    </>
                  ) : (
                    <p className="text-[12px] text-fg-muted">
                      Adjust city, diet, or allergens above to preview live dish coverage.
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={savingProfile}
                  className="ember-btn h-11 rounded-xl px-6 text-[14px] font-semibold text-white disabled:opacity-50"
                >
                  {savingProfile ? "Saving..." : "Save changes"}
                </button>
              </form>
            </section>

            <section className="glass-panel min-w-0 space-y-5 rounded-3xl p-6 sm:p-7 lg:col-span-5">
              <div>
                <h2 className="inline-flex items-center gap-2 text-[18px] font-semibold text-fg">
                  <KeyRound className="h-4 w-4 text-saffron" strokeWidth={2} />
                  MCP bearer tokens
                </h2>
                <p className="mt-1.5 text-[13px] leading-relaxed text-fg-secondary">
                  Stored only as SHA-256 hashes. Paste into Claude, Cursor, or
                  MCP Inspector.
                </p>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="Token label"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void createToken();
                    }
                  }}
                  placeholder="Token label"
                  className="recessed-well h-10 min-w-0 flex-1 rounded-xl px-3.5 text-[14px] text-fg"
                />
                <button
                  type="button"
                  disabled={creatingToken}
                  onClick={() => void createToken()}
                  className="h-10 shrink-0 rounded-xl bg-fg px-4 text-[14px] font-semibold text-bg transition-colors hover:bg-white disabled:opacity-50"
                >
                  {creatingToken ? "Creating..." : "Create"}
                </button>
              </div>

              {freshToken && (
                <div className="space-y-3 rounded-xl border border-warn/40 bg-warn-soft p-3.5 text-[13px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-warn">
                      Copy now, shown once
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyFreshToken(freshToken)}
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-semibold text-fg hover:underline"
                    >
                      {copiedKey ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-ok" strokeWidth={2.2} />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" strokeWidth={1.8} />
                          Copy token
                        </>
                      )}
                    </button>
                  </div>
                  <code className="recessed-well block break-all rounded-lg p-2.5 font-mono text-[12px] text-fg">
                    {freshToken}
                  </code>
                  <div className="recessed-well space-y-1 rounded-lg p-2.5 font-mono text-[11px] text-fg-secondary">
                    <p className="break-all">Endpoint: {mcpEndpoint}</p>
                    <p className="break-all">Header: Authorization: Bearer {freshToken}</p>
                  </div>
                  {clipboardNotice && (
                    <p className="text-[12px] text-warn">{clipboardNotice}</p>
                  )}
                </div>
              )}

              <div className="space-y-3 rounded-2xl border border-border bg-bg-deep/75 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-fg">
                    <Terminal className="h-3.5 w-3.5 text-saffron" strokeWidth={1.9} />
                    {freshToken ? "1-click client configs (token pre-filled)" : "Client setup preview"}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyClientConfig(activeConfigText)}
                    className="glass-card inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 font-mono text-[11px] font-semibold text-fg"
                  >
                    {copiedConfig ? (
                      <>
                        <Check className="h-3 w-3 text-ok" strokeWidth={2.2} />
                        <span>Copied config</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" strokeWidth={1.8} />
                        <span>Copy config</span>
                      </>
                    )}
                  </button>
                </div>

                <div
                  className="recessed-well flex gap-1 rounded-xl p-1 text-[12px]"
                  role="tablist"
                  aria-label="MCP client configuration formats"
                >
                  {(
                    [
                      { id: "claude", label: "Claude Desktop" },
                      { id: "cursor", label: "Cursor" },
                      { id: "inspector", label: "MCP Inspector" },
                    ] as const
                  ).map((tab) => {
                    const selected = mcpTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => {
                          setMcpTab(tab.id);
                          setCopiedConfig(false);
                        }}
                        className={`flex-1 rounded-lg px-2 py-1.5 font-medium transition-colors ${
                          selected
                            ? "border border-border-strong bg-surface-2 text-fg"
                            : "text-fg-muted hover:text-fg"
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                <pre className="recessed-well max-h-56 overflow-x-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed text-fg-secondary">
                  {activeConfigText}
                </pre>

                {!freshToken && (
                  <p className="text-[12px] text-fg-muted">
                    Create a bearer token above to pre-fill this config with your live secret.
                  </p>
                )}
                {!freshToken && clipboardNotice && (
                  <p className="text-[12px] text-warn">{clipboardNotice}</p>
                )}
              </div>

              <div className="recessed-well divide-y divide-border rounded-xl">
                {tokens.length === 0 ? (
                  <p className="p-4 text-[14px] text-fg-muted">
                    No tokens created yet.
                  </p>
                ) : (
                  tokens.map((t) => {
                    const createdLabel = formatShortDate(t.created_at);
                    const lastUsedLabel = formatShortDate(t.last_used_at) ?? "Never used";
                    const expiresLabel = formatShortDate(t.expires_at) ?? "No expiry";
                    const isRevoking = revokingId === t.id;
                    return (
                      <div
                        key={t.id}
                        className="flex items-start justify-between gap-2 px-4 py-3 text-[13px]"
                      >
                        <div className="min-w-0 space-y-1">
                          <p className="truncate font-semibold text-fg">{t.label}</p>
                          <p className="font-mono text-[11px] text-fg-muted">
                            {t.token_prefix}...
                            {createdLabel ? `, created ${createdLabel}` : ""}
                          </p>
                          <p className="font-mono text-[11px] text-fg-muted">
                            Last used: {lastUsedLabel}, {expiresLabel}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <StatusPill
                            label={t.revoked_at ? "Revoked" : "Active"}
                            tone={t.revoked_at ? "neutral" : "ok"}
                          />
                          {!t.revoked_at && (
                            <button
                              type="button"
                              disabled={Boolean(revokingId)}
                              onClick={() => void revokeToken(t.id)}
                              aria-label={`Revoke ${t.label}`}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border text-fg-muted transition-colors hover:border-danger hover:text-danger disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                            </button>
                          )}
                          {isRevoking && (
                            <span className="font-mono text-[11px] text-fg-muted">
                              Revoking...
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        ) : null}
      </main>
    </div>
  );
}
