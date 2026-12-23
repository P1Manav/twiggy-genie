"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, Check, Copy, KeyRound, LogOut, Trash2 } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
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
    setStatusMsg("Profile saved. Any pending order confirmation was invalidated.");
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
    <div className="min-h-screen bg-paper text-ink">
      <AppHeader
        authed={Boolean(profile)}
        profileSummary={profileSummary}
        rightSlot={
          profile ? (
            <button
              type="button"
              onClick={signOut}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[13px] font-medium text-ink-secondary transition-colors hover:border-line-strong hover:text-ink"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.6} />
              Sign out
            </button>
          ) : undefined
        }
      />

      <main className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
        <div>
          <h1 className="font-serif text-[36px] leading-tight tracking-[-0.02em] text-ink">
            Settings
          </h1>
          <p className="mt-1 text-[14px] text-ink-secondary">
            Manage dietary safety rules and bearer tokens for external MCP clients.
          </p>
        </div>

        {loading && <p className="text-[14px] text-ink-muted">Loading settings</p>}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-danger/20 bg-danger-soft px-4 py-3 text-[13px] text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.6} />
            <span>
              {error}{" "}
              {!profile && (
                <Link href="/login" className="font-medium underline">
                  Go to sign in
                </Link>
              )}
            </span>
          </div>
        )}

        {statusMsg && (
          <div className="flex items-center gap-2 rounded-xl border border-ok/20 bg-ok-soft px-4 py-3 text-[13px] text-ok">
            <Check className="h-4 w-4 shrink-0" strokeWidth={1.8} />
            <span>{statusMsg}</span>
          </div>
        )}

        {profile && (
          <div className="grid gap-6 lg:grid-cols-12">
            <section className="rounded-2xl border border-line bg-surface p-6 lg:col-span-7">
              <h2 className="text-[16px] font-medium text-ink">
                Dietary profile and delivery address
              </h2>
              <form onSubmit={saveProfile} className="mt-5 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block space-y-1.5 text-[13px]">
                    <span className="font-medium text-ink-secondary">City</span>
                    <select
                      value={profile.city}
                      onChange={(e) => setProfile({ ...profile, city: e.target.value })}
                      className="h-10 w-full rounded-lg border border-line-strong bg-paper px-3 text-[14px] text-ink"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1.5 text-[13px]">
                    <span className="font-medium text-ink-secondary">Diet</span>
                    <select
                      value={profile.diet}
                      onChange={(e) => setProfile({ ...profile, diet: e.target.value })}
                      className="h-10 w-full rounded-lg border border-line-strong bg-paper px-3 text-[14px] text-ink"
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
                    <span className="font-medium text-ink-secondary">Address</span>
                    <input
                      type="text"
                      required
                      value={profile.address}
                      onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                      className="h-10 w-full rounded-lg border border-line-strong bg-paper px-3 text-[14px] text-ink"
                    />
                  </label>
                  <label className="block space-y-1.5 text-[13px]">
                    <span className="font-medium text-ink-secondary">Budget (₹)</span>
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
                      className="h-10 w-full rounded-lg border border-line-strong bg-paper px-3 font-mono text-[14px] text-ink tabular-nums"
                    />
                  </label>
                </div>

                <div className="space-y-2">
                  <span className="block text-[13px] font-medium text-ink-secondary">
                    Allergens (hard-blocked in code; MCP tools cannot edit these)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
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
                          className={`h-7 rounded-md border px-2.5 font-mono text-[12px] transition-colors ${
                            active
                              ? "border-danger bg-danger text-paper"
                              : "border-line-strong bg-paper text-ink-secondary hover:border-ink"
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
                      className="h-9 flex-1 rounded-lg border border-line-strong bg-paper px-3 text-[13px]"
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
                      className="h-9 rounded-lg border border-line-strong bg-paper px-3.5 text-[13px] font-medium text-ink transition-colors hover:bg-raised"
                    >
                      Add
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  className="h-10 rounded-xl bg-accent px-5 text-[13px] font-medium text-paper transition-colors hover:bg-accent-hover"
                >
                  Save profile
                </button>
              </form>
            </section>

            <section className="space-y-4 rounded-2xl border border-line bg-surface p-6 lg:col-span-5">
              <div>
                <h2 className="inline-flex items-center gap-2 text-[16px] font-medium text-ink">
                  <KeyRound className="h-4 w-4 text-ink-muted" strokeWidth={1.6} />
                  MCP bearer tokens
                </h2>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-secondary">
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
                  className="h-9 flex-1 rounded-lg border border-line-strong bg-paper px-3 text-[13px]"
                />
                <button
                  type="button"
                  onClick={createToken}
                  className="h-9 shrink-0 rounded-lg bg-ink px-3.5 text-[13px] font-medium text-paper transition-colors hover:bg-ink/90"
                >
                  Create
                </button>
              </div>

              {freshToken && (
                <div className="space-y-2 rounded-xl border border-warn/30 bg-warn-soft p-3 text-[12px]">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-ink">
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
                      className="inline-flex items-center gap-1 font-medium text-ink-secondary hover:text-ink"
                    >
                      {copiedKey ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-ok" strokeWidth={1.8} />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                  <code className="block break-all rounded-lg border border-line bg-surface p-2 font-mono text-[11px] text-ink">
                    {freshToken}
                  </code>
                </div>
              )}

              <div className="divide-y divide-line rounded-xl border border-line">
                {tokens.length === 0 ? (
                  <p className="p-3.5 text-[13px] text-ink-muted">
                    No tokens created yet.
                  </p>
                ) : (
                  tokens.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-[13px]"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{t.label}</p>
                        <p className="font-mono text-[11px] text-ink-muted">
                          {t.token_prefix}... ·{" "}
                          {t.revoked_at ? "Revoked" : "Active"}
                        </p>
                      </div>
                      {!t.revoked_at && (
                        <button
                          type="button"
                          onClick={() => revokeToken(t.id)}
                          aria-label={`Revoke ${t.label}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-line text-ink-muted transition-colors hover:border-danger hover:text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                        </button>
                      )}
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
