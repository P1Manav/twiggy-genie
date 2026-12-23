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
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center bg-paper px-5 py-12 text-ink">
      <div className="mb-8 flex items-center justify-between">
        <Link href="/">
          <BrandMark />
        </Link>
        <div className="flex rounded-lg border border-line bg-surface p-0.5 text-[13px]">
          <button
            type="button"
            onClick={() => setMode("login")}
            className={`h-7 rounded-md px-3 font-medium transition-colors ${
              mode === "login"
                ? "bg-ink text-paper"
                : "text-ink-secondary hover:text-ink"
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => setMode("signup")}
            className={`h-7 rounded-md px-3 font-medium transition-colors ${
              mode === "signup"
                ? "bg-ink text-paper"
                : "text-ink-secondary hover:text-ink"
            }`}
          >
            Sign up
          </button>
        </div>
      </div>

      <form
        onSubmit={onSubmit}
        className="animate-rise space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-[0_8px_24px_rgba(31,27,22,0.05)]"
      >
        <h1 className="font-serif text-[32px] leading-tight tracking-[-0.02em] text-ink">
          {mode === "login" ? "Sign in" : "Create account"}
        </h1>

        <div className="space-y-1.5">
          <label className="block text-[13px] font-medium text-ink-secondary" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-10 w-full rounded-lg border border-line-strong bg-paper px-3 text-[14px] text-ink focus:border-ink focus:outline-none"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-[13px] font-medium text-ink-secondary" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="h-10 w-full rounded-lg border border-line-strong bg-paper px-3 text-[14px] text-ink focus:border-ink focus:outline-none"
          />
        </div>

        {mode === "signup" && (
          <>
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="space-y-1.5">
                <label className="block text-[13px] font-medium text-ink-secondary" htmlFor="city">
                  City
                </label>
                <select
                  id="city"
                  value={city}
                  onChange={(e) => setCity(e.target.value as (typeof CITIES)[number])}
                  className="h-10 w-full rounded-lg border border-line-strong bg-paper px-2.5 text-[14px] text-ink"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="block text-[13px] font-medium text-ink-secondary" htmlFor="diet">
                  Diet
                </label>
                <select
                  id="diet"
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as (typeof DIETS)[number])}
                  className="h-10 w-full rounded-lg border border-line-strong bg-paper px-2.5 text-[14px] text-ink"
                >
                  {DIETS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[13px] font-medium text-ink-secondary" htmlFor="budget">
                Default budget (₹)
              </label>
              <input
                id="budget"
                type="number"
                min={50}
                max={100000}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value) || 500)}
                className="h-10 w-full rounded-lg border border-line-strong bg-paper px-3 font-mono text-[14px] text-ink tabular-nums"
              />
            </div>

            <div className="space-y-2">
              <span className="block text-[13px] font-medium text-ink-secondary">
                Allergens blocked in server code
              </span>
              <div className="flex flex-wrap gap-1.5">
                {ALLERGEN_OPTIONS.map((a) => {
                  const active = allergens.includes(a);
                  return (
                    <button
                      key={a}
                      type="button"
                      onClick={() => toggleAllergen(a)}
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
            </div>
          </>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-[13px] text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.6} />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="h-10 w-full rounded-xl bg-accent px-4 text-[14px] font-medium text-paper transition-colors hover:bg-accent-hover disabled:opacity-50"
        >
          {busy ? "Working" : mode === "login" ? "Sign in" : "Create account"}
        </button>
      </form>
    </main>
  );
}
