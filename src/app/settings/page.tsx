"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, Check, Copy, KeyRound, LogOut, Trash2 } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { StatusPill } from "@/components/MenuPrimitives";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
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

export default function SettingsPage() {
  const router = useRouter();
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [newLabel, setNewLabel] = useState("Claude Desktop");
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [customAllergen, setCustomAllergen] = useState("");

  async function loadAll() {
    setError(null);
    try {
      const [pRes, tRes] = await Promise.all([
        fetch("/api/profile"),
        fetch("/api/tokens"),
      ]);
      if (pRes.status === 401) {
        setError("Sign in to manage your profile and MCP tokens.");
        setLoading(false);
        return;
      }
      if (!pRes.ok) throw new Error("Failed to load profile.");
      const pJson = await pRes.json();
      setProfile(pJson.profile);
      if (tRes.ok) {
        const tJson = await tRes.json();
        setTokens(tJson.tokens ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load settings.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    Promise.all([fetch("/api/profile"), fetch("/api/tokens")])
      .then(async ([pRes, tRes]) => {
        if (!active) return;
        if (pRes.status === 401) {
          setError("Sign in to manage your profile and MCP tokens.");
          setLoading(false);
          return;
        }
        if (!pRes.ok) throw new Error("Failed to load profile.");
        const pJson = await pRes.json();
        setProfile(pJson.profile);
        if (tRes.ok) {
          const tJson = await tRes.json();
          setTokens(tJson.tokens ?? []);
        }
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load settings.");
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setStatusMsg(null);
    setError(null);
    const res = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: profile.city,
        address: profile.address,
        diet: profile.diet,
        allergens: profile.allergens,
        default_budget: profile.default_budget,
      }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setError(body?.error?.message ?? "Could not save profile.");
      return;
    }
    const body = await res.json();
    setProfile(body.profile);
    setStatusMsg("Profile saved. Pending order confirmations were invalidated.");
  }

  async function createToken() {
    setError(null);
    setFreshToken(null);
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
    setFreshToken(body.token.token);
    await loadAll();
  }

  async function revokeToken(id: string) {
    const res = await fetch(`/api/tokens?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) await loadAll();
  }

  async function signOut() {
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const profileSummary = profile
    ? `${profile.city} · ${profile.diet}${
        profile.allergens.length ? ` · no ${profile.allergens.join(", ")}` : ""
      }`
    : undefined;

  return (
    <div className="min-h-screen bg-bg text-fg">
      <AppHeader
        authed={Boolean(profile)}
        profileSummary={profileSummary}
        rightSlot={
          profile ? (
            <button
              type="button"
              onClick={signOut}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3.5 text-[13px] font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.8} />
              Sign out
            </button>
          ) : undefined
        }
      />

      <main className="mx-auto max-w-[1200px] space-y-8 px-4 py-10 sm:px-6">
        <div>
          <h1 className="text-[clamp(2rem,4vw,3rem)] font-bold leading-tight tracking-[-0.03em] text-fg">
            Settings
          </h1>
          <p className="mt-1.5 text-[16px] text-fg-secondary">
            Manage dietary safety rules and bearer tokens for external MCP clients.
          </p>
        </div>

        {loading && <p className="text-[15px] text-fg-muted">Loading settings...</p>}

        {error && (
          <div className="flex items-start gap-2.5 rounded-xl border border-danger/35 bg-danger-soft px-4 py-3 text-[14px] text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
            <span>
              {error}{" "}
              {!profile && (
                <Link href="/login" className="font-semibold underline">
                  Go to sign in
                </Link>
              )}
            </span>
          </div>
        )}

        {statusMsg && (
          <div className="flex items-center gap-2.5 rounded-xl border border-ok/30 bg-ok-soft px-4 py-3 text-[14px] text-ok">
            <Check className="h-4 w-4 shrink-0" strokeWidth={2.2} />
            <span>{statusMsg}</span>
          </div>
        )}

        {profile && (
          <div className="grid gap-6 lg:grid-cols-12">
            <section className="rounded-2xl border border-border-strong bg-surface p-6 sm:p-7 lg:col-span-7">
              <h2 className="text-[18px] font-bold text-fg">
                Dietary profile & delivery address
              </h2>
              <form onSubmit={saveProfile} className="mt-6 space-y-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block space-y-1.5 text-[13px]">
                    <span className="font-medium text-fg-secondary">City</span>
                    <select
                      value={profile.city}
                      onChange={(e) => setProfile({ ...profile, city: e.target.value })}
                      className="h-11 w-full rounded-xl border border-border-strong bg-bg px-3 text-[15px] text-fg"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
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
                      className="h-11 w-full rounded-xl border border-border-strong bg-bg px-3 text-[15px] text-fg"
                    >
                      {DIETS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <label className="block space-y-1.5 text-[13px] sm:col-span-2">
                    <span className="font-medium text-fg-secondary">Address</span>
                    <input
                      type="text"
                      required
                      value={profile.address}
                      onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                      className="h-11 w-full rounded-xl border border-border-strong bg-bg px-3.5 text-[15px] text-fg"
                    />
                  </label>
                  <label className="block space-y-1.5 text-[13px]">
                    <span className="font-medium text-fg-secondary">Soft budget (₹)</span>
                    <input
                      type="number"
                      min={50}
                      value={profile.default_budget}
                      onChange={(e) =>
                        setProfile({
                          ...profile,
                          default_budget: Number(e.target.value) || 500,
                        })
                      }
                      className="h-11 w-full rounded-xl border border-border-strong bg-bg px-3.5 font-mono text-[15px] text-fg tabular-nums"
                    />
                  </label>
                </div>

                <div className="space-y-2.5">
                  <span className="block text-[13px] font-medium text-fg-secondary">
                    Allergens (hard-blocked in code; MCP tools cannot edit these)
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {[...new Set([...ALLERGENS, ...profile.allergens])].map((a) => {
                      const active = profile.allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() =>
                            setProfile({
                              ...profile,
                              allergens: active
                                ? profile.allergens.filter((x) => x !== a)
                                : [...profile.allergens, a],
                            })
                          }
                          className={`h-8 rounded-lg border px-3 font-mono text-[12px] font-semibold transition-colors ${
                            active
                              ? "border-danger bg-danger text-white"
                              : "border-border bg-bg text-fg-secondary hover:border-border-strong hover:text-fg"
                          }`}
                        >
                          {a}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex gap-2 pt-1">
                    <input
                      type="text"
                      placeholder="Custom allergen (e.g. sesame)"
                      value={customAllergen}
                      onChange={(e) => setCustomAllergen(e.target.value)}
                      className="h-10 flex-1 rounded-xl border border-border-strong bg-bg px-3.5 text-[14px] text-fg"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = customAllergen.trim().toLowerCase();
                        if (clean && !profile.allergens.includes(clean)) {
                          setProfile({
                            ...profile,
                            allergens: [...profile.allergens, clean],
                          });
                        }
                        setCustomAllergen("");
                      }}
                      className="h-10 rounded-xl border border-border-strong bg-surface-2 px-4 text-[14px] font-semibold text-fg hover:bg-surface-3"
                    >
                      Add
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  className="h-11 rounded-xl bg-flame px-6 text-[14px] font-semibold text-white transition-colors hover:bg-flame-hover"
                >
                  Save profile
                </button>
              </form>
            </section>

            <section className="space-y-5 rounded-2xl border border-border-strong bg-surface p-6 sm:p-7 lg:col-span-5">
              <div>
                <h2 className="inline-flex items-center gap-2 text-[18px] font-bold text-fg">
                  <KeyRound className="h-4 w-4 text-flame" strokeWidth={2} />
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
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="Token label"
                  className="h-10 flex-1 rounded-xl border border-border-strong bg-bg px-3.5 text-[14px] text-fg"
                />
                <button
                  type="button"
                  onClick={createToken}
                  className="h-10 shrink-0 rounded-xl bg-fg px-4 text-[14px] font-semibold text-bg hover:bg-white"
                >
                  Create
                </button>
              </div>

              {freshToken && (
                <div className="space-y-2.5 rounded-xl border border-warn/40 bg-warn-soft p-3.5 text-[13px]">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-warn">
                      Copy now — shown once
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(freshToken).then(() => {
                          setCopiedKey(true);
                          setTimeout(() => setCopiedKey(false), 1800);
                        });
                      }}
                      className="inline-flex items-center gap-1 font-semibold text-fg"
                    >
                      {copiedKey ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-ok" strokeWidth={2.2} />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" strokeWidth={1.8} />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                  <code className="block break-all rounded-lg border border-border bg-bg p-2.5 font-mono text-[12px] text-fg">
                    {freshToken}
                  </code>
                </div>
              )}

              <div className="divide-y divide-border rounded-xl border border-border">
                {tokens.length === 0 ? (
                  <p className="p-4 text-[14px] text-fg-muted">
                    No tokens created yet.
                  </p>
                ) : (
                  tokens.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-2 px-4 py-3 text-[13px]"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-fg">{t.label}</p>
                        <p className="font-mono text-[11px] text-fg-muted">
                          {t.token_prefix}...
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusPill
                          label={t.revoked_at ? "REVOKED" : "ACTIVE"}
                          tone={t.revoked_at ? "neutral" : "ok"}
                        />
                        {!t.revoked_at && (
                          <button
                            type="button"
                            onClick={() => revokeToken(t.id)}
                            aria-label={`Revoke ${t.label}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border text-fg-muted transition-colors hover:border-danger hover:text-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
