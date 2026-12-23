"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { BrandMark } from "@/components/AppHeader";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
const ALLERGEN_OPTIONS = [
  "peanut",
  "tree_nut",
  "gluten",
  "dairy",
  "soy",
  "egg",
  "shellfish",
  "fish",
] as const;

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState<(typeof CITIES)[number]>("Bengaluru");
  const [diet, setDiet] = useState<(typeof DIETS)[number]>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState(500);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const supabase = createSupabaseBrowserClient();
      if (mode === "signup") {
        const { error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
        });
        if (signUpErr) throw signUpErr;
      } else {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInErr) throw signInErr;
      }

      const res = await fetch("/api/auth/bootstrap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          city,
          diet,
          allergens,
          default_budget: budget,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message ?? "Failed to initialize profile.");
      }

      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="canvas-atmosphere relative grid min-h-screen text-fg lg:grid-cols-12">
      <div className="depth-grid pointer-events-none absolute inset-0 opacity-45" aria-hidden="true" />

      {/* Left moody visual split with warm ember halo and layered depth */}
      <div className="relative hidden overflow-hidden lg:col-span-6 lg:block">
        <div
          className="absolute inset-0 scale-105 bg-cover bg-center"
          style={{ backgroundImage: "url('/hero-feast.jpg')" }}
          aria-hidden="true"
        />
        <div
          className="hero-ember-halo absolute inset-0 mix-blend-screen"
          aria-hidden="true"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#110b09] via-[#110b09]/40 to-[#110b09]/45" />
        <div className="absolute inset-y-0 right-0 w-28 bg-gradient-to-l from-[#110b09] to-transparent" />
        <div className="relative flex h-full flex-col justify-between p-10">
          <Link href="/">
            <BrandMark />
          </Link>
          <div className="max-w-md space-y-4">
            <div className="ticket-float w-fit -rotate-1 rounded-xl px-4 py-3 text-[13px]">
              <p className="font-mono text-[11px] font-semibold text-[#7a6452]">D0005 · Bengaluru</p>
              <p className="mt-0.5 font-semibold text-[#1a110d]">Idli Sambar — ₹286</p>
              <p className="mt-0.5 font-mono text-[11px] text-[#117c46]">Jain safe, allergen check passed</p>
            </div>
            <h2 className="text-[40px] font-bold leading-[1.04] tracking-[-0.03em] text-fg drop-shadow-[0_6px_24px_rgba(0,0,0,0.65)]">
              Six cities, zero guardrail leaks.
            </h2>
            <p className="text-[16px] leading-relaxed text-fg-secondary">
              Every order checks diet, allergens, open hours, and explicit
              confirmation inside Postgres transactions.
            </p>
          </div>
        </div>
      </div>

      {/* Right frosted glass form column */}
      <main id="main-content" className="relative flex flex-col justify-center px-5 py-12 sm:px-10 lg:col-span-6">
        <div className="mx-auto w-full max-w-md">
          <div className="mb-8 flex items-center justify-between lg:justify-end">
            <Link href="/" className="lg:hidden">
              <BrandMark />
            </Link>
            <div className="recessed-well flex rounded-xl p-1 text-[13px]">
              <button
                type="button"
                onClick={() => setMode("login")}
                className={`h-8 rounded-lg px-4 font-semibold transition-all ${
                  mode === "login"
                    ? "ember-btn text-white"
                    : "text-fg-secondary hover:text-fg"
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => setMode("signup")}
                className={`h-8 rounded-lg px-4 font-semibold transition-all ${
                  mode === "signup"
                    ? "ember-btn text-white"
                    : "text-fg-secondary hover:text-fg"
                }`}
              >
                Sign up
              </button>
            </div>
          </div>

          <form
            onSubmit={onSubmit}
            className="glass-panel animate-rise space-y-5 rounded-3xl p-7 sm:p-8"
          >
            <div>
              <h1 className="text-[30px] font-bold leading-tight tracking-[-0.025em] text-fg">
                {mode === "login" ? "Sign in" : "Create account"}
              </h1>
              <p className="mt-1 text-[14px] text-fg-secondary">
                {mode === "login"
                  ? "Access your Twiggy Genie concierge and MCP tokens."
                  : "Set your dietary safety rules once — enforced everywhere."}
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[13px] font-medium text-fg-secondary" htmlFor="email">
                Email
              </label>
              <input
                id="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="recessed-well h-11 w-full rounded-xl px-3.5 text-[15px] text-fg focus:border-flame focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-[13px] font-medium text-fg-secondary" htmlFor="password">
                Password
              </label>
              <input
                id="password"
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="recessed-well h-11 w-full rounded-xl px-3.5 text-[15px] text-fg focus:border-flame focus:outline-none"
              />
            </div>

            {mode === "signup" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="block text-[13px] font-medium text-fg-secondary" htmlFor="city">
                      City
                    </label>
                    <select
                      id="city"
                      value={city}
                      onChange={(e) => setCity(e.target.value as (typeof CITIES)[number])}
                      className="recessed-well h-11 w-full rounded-xl px-3 text-[15px] text-fg"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c} className="bg-surface">
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-[13px] font-medium text-fg-secondary" htmlFor="diet">
                      Diet
                    </label>
                    <select
                      id="diet"
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as (typeof DIETS)[number])}
                      className="recessed-well h-11 w-full rounded-xl px-3 text-[15px] text-fg"
                    >
                      {DIETS.map((d) => (
                        <option key={d} value={d} className="bg-surface">
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[13px] font-medium text-fg-secondary" htmlFor="budget">
                    Soft budget (₹)
                  </label>
                  <input
                    id="budget"
                    type="number"
                    min={50}
                    max={100000}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value) || 500)}
                    className="recessed-well h-11 w-full rounded-xl px-3.5 font-mono text-[15px] text-fg tabular-nums"
                  />
                </div>

                <div className="space-y-2">
                  <span className="block text-[13px] font-medium text-fg-secondary">
                    Allergens blocked in code
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGEN_OPTIONS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`h-8 rounded-lg border px-3 font-mono text-[12px] font-semibold transition-all ${
                            active
                              ? "border-danger bg-danger text-white shadow-[0_6px_16px_-6px_rgba(240,68,56,0.75)]"
                              : "border-border bg-bg/60 text-fg-secondary hover:border-border-strong hover:text-fg"
                          }`}
                        >
                          {a}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="ember-btn h-12 w-full rounded-xl px-5 text-[15px] font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Working..." : mode === "login" ? "Sign in" : "Create account"}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
