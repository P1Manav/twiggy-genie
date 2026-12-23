"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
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
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [customAllergen, setCustomAllergen] = useState("");

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [pRes, tRes] = await Promise.all([
        fetch("/api/profile"),
        fetch("/api/tokens"),
      ]);
      if (pRes.status === 401) {
        setError("Please log in to manage your profile and MCP tokens.");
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
          setError("Please log in to manage your profile and MCP tokens.");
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

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://twiggy-genie-psi-gray.vercel.app";

  return (
    <main className="mx-auto max-w-3xl space-y-8 px-5 py-8">
      <header className="flex items-center justify-between border-b border-stone-200 pb-4">
        <div className="flex items-center gap-4">
          <Link href="/" className="text-lg font-semibold text-stone-900">
            Twiggy Genie
          </Link>
          <nav className="flex gap-3 text-sm text-stone-600">
            <Link href="/" className="hover:text-stone-900">
              Chat
            </Link>
            <Link href="/orders" className="hover:text-stone-900">
              Orders
            </Link>
            <Link href="/settings" className="font-medium text-stone-900">
              Settings
            </Link>
          </nav>
        </div>
        <button
          type="button"
          onClick={signOut}
          className="text-sm text-stone-600 hover:text-stone-900"
        >
          Sign out
        </button>
      </header>

      {loading && <p className="text-sm text-stone-500">Loading settings...</p>}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}{" "}
          {!profile && (
            <Link href="/login" className="font-medium underline">
              Go to login
            </Link>
          )}
        </div>
      )}

      {statusMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {statusMsg}
        </div>
      )}

      {profile && (
        <section className="rounded-xl border border-stone-200 bg-white p-6">
          <h1 className="mb-4 text-lg font-semibold text-stone-900">
            Dietary Profile & Delivery Address
          </h1>
          <form onSubmit={saveProfile} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1 text-sm">
                <span className="font-medium text-stone-700">City</span>
                <select
                  value={profile.city}
                  onChange={(e) => setProfile({ ...profile, city: e.target.value })}
                  className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-sm">
                <span className="font-medium text-stone-700">Diet</span>
                <select
                  value={profile.diet}
                  onChange={(e) => setProfile({ ...profile, diet: e.target.value })}
                  className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2"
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
              <label className="block space-y-1 text-sm sm:col-span-2">
                <span className="font-medium text-stone-700">Address</span>
                <input
                  type="text"
                  required
                  value={profile.address}
                  onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                  className="w-full rounded-lg border border-stone-300 px-3 py-2"
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium text-stone-700">Default budget (₹)</span>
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
                  className="w-full rounded-lg border border-stone-300 px-3 py-2"
                />
              </label>
            </div>

            <div className="space-y-2">
              <span className="block text-sm font-medium text-stone-700">
                Allergens (hard-blocked in core; MCP tools cannot alter these)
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
                      className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                        active
                          ? "border-red-700 bg-red-700 text-white"
                          : "border-stone-300 bg-white text-stone-700 hover:border-stone-500"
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
                  placeholder="Add custom allergen (e.g. sesame)"
                  value={customAllergen}
                  onChange={(e) => setCustomAllergen(e.target.value)}
                  className="flex-1 rounded-lg border border-stone-300 px-3 py-1.5 text-sm"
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
                  className="rounded-lg border border-stone-300 px-3 py-1.5 text-sm font-medium text-stone-700 hover:bg-stone-50"
                >
                  Add
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800"
            >
              Save profile
            </button>
          </form>
        </section>
      )}

      {profile && (
        <section className="space-y-4 rounded-xl border border-stone-200 bg-white p-6">
          <div>
            <h2 className="text-lg font-semibold text-stone-900">MCP Bearer Tokens</h2>
            <p className="mt-1 text-sm text-stone-600">
              Tokens are stored only as SHA-256 hashes. Use them with Cursor, Claude
              Desktop, or MCP Inspector at{" "}
              <code className="rounded bg-stone-100 px-1 py-0.5 text-xs">
                {origin}/mcp
              </code>
              .
            </p>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Token label"
              className="flex-1 rounded-lg border border-stone-300 px-3 py-2 text-sm"
            />
            <button
              type="button"
              onClick={createToken}
              className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800"
            >
              Create token
            </button>
          </div>

          {freshToken && (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
              <p className="font-medium text-amber-900">
                Copy this token now — it will not be shown again:
              </p>
              <code className="block break-all rounded bg-white p-2 text-xs text-stone-900">
                {freshToken}
              </code>
            </div>
          )}

          <div className="divide-y divide-stone-100 rounded-lg border border-stone-200">
            {tokens.length === 0 ? (
              <p className="p-3 text-sm text-stone-500">No tokens created yet.</p>
            ) : (
              tokens.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between px-3 py-2.5 text-sm"
                >
                  <div>
                    <p className="font-medium text-stone-900">
                      {t.label}{" "}
                      <span className="font-mono text-xs text-stone-500">
                        {t.token_prefix}...
                      </span>
                    </p>
                    <p className="text-xs text-stone-500">
                      {t.revoked_at
                        ? "Revoked"
                        : t.expires_at
                          ? `Expires ${new Date(t.expires_at).toLocaleString()}`
                          : "Active"}
                    </p>
                  </div>
                  {!t.revoked_at && (
                    <button
                      type="button"
                      onClick={() => revokeToken(t.id)}
                      className="rounded border border-stone-300 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </main>
  );
}
