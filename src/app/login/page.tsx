"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, ChevronDown, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { BrandMark } from "@/components/AppHeader";
import { DepthField } from "@/components/DepthCanvas";
import { SpotlightPanel } from "@/components/DepthEffects";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
const DIET_LABELS: Record<(typeof DIETS)[number], string> = {
  veg: "Vegetarian",
  jain: "Jain (no root veg, onion, or garlic)",
  eggetarian: "Eggetarian",
  nonveg: "Non-vegetarian",
};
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
  const [showPassword, setShowPassword] = useState(false);
  const [city, setCity] = useState<(typeof CITIES)[number]>("Bengaluru");
  const [diet, setDiet] = useState<(typeof DIETS)[number]>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budgetInput, setBudgetInput] = useState("500");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function switchMode(nextMode: "login" | "signup") {
    setMode(nextMode);
    setError(null);
  }

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const parsedBudget = Number(budgetInput);
    if (
      mode === "signup" &&
      (!Number.isFinite(parsedBudget) || parsedBudget < 50 || parsedBudget > 100000)
    ) {
      setError("Soft budget must be between ₹50 and ₹1,00,000.");
      return;
    }

    const safeBudget =
      Number.isFinite(parsedBudget) && parsedBudget >= 50 && parsedBudget <= 100000
        ? Math.round(parsedBudget)
        : 500;

    setBusy(true);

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
          default_budget: safeBudget,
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
    <div className="canvas-atmosphere relative grid min-h-dvh text-fg lg:grid-cols-12">
      {/* Subtle 3D orbital depth field behind auth column */}
      <div className="pointer-events-none fixed inset-0" aria-hidden="true">
        <DepthField density={38} showRings={false} intensity={0.55} />
      </div>

      {/* Left moody visual split pinned to viewport height */}
      <div className="relative hidden overflow-hidden lg:sticky lg:top-0 lg:col-span-6 lg:block lg:h-dvh">
        <div
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: "url('/hero-feast.jpg')" }}
          aria-hidden="true"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#12100f] via-[#12100f]/45 to-[#12100f]/45" />
        <div className="absolute inset-y-0 right-0 w-24 bg-gradient-to-l from-[#12100f] to-transparent" />
        <div className="relative flex h-full flex-col justify-between p-10">
          <Link href="/">
            <BrandMark />
          </Link>
          <div className="max-w-md space-y-4">
            <SpotlightPanel
              tilt
              maxTilt={5}
              className="ticket-float w-fit rounded-xl px-4 py-3 text-[13px]"
            >
              <p className="flex items-center gap-2 font-mono text-[11px] font-semibold text-[#7a6452]">
                <span>D0005</span>
                <span>Bengaluru</span>
              </p>
              <p className="mt-0.5 flex items-baseline justify-between gap-4 font-semibold text-[#1a110d]">
                <span>Idli Sambar</span>
                <span className="font-mono tabular-nums">₹286</span>
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-[#117c46]">Jain safe, allergen check passed</p>
            </SpotlightPanel>
            <h2 className="text-[40px] font-semibold leading-[1.06] tracking-[-0.03em] text-fg">
              Six cities, zero guardrail leaks.
            </h2>
            <p className="text-[16px] leading-relaxed text-fg-secondary">
              Every order checks diet, allergens, open hours, and explicit
              confirmation inside Postgres transactions.
            </p>
          </div>
        </div>
      </div>

      <main
        id="main-content"
        className="relative flex min-h-dvh flex-col items-center justify-center px-5 py-6 sm:px-10 lg:col-span-6"
      >
        <div className="mx-auto w-full max-w-[460px]">
          <div className="mb-4 flex justify-center lg:hidden">
            <Link href="/" className="rounded-lg">
              <BrandMark />
            </Link>
          </div>

          <div className="mb-4 flex justify-center">
            <div className="recessed-well grid w-full grid-cols-2 rounded-xl p-1 text-[13px]">
              <button
                type="button"
                aria-pressed={mode === "login"}
                onClick={() => switchMode("login")}
                className={`h-9 rounded-lg px-4 font-semibold transition-colors ${
                  mode === "login"
                    ? "ember-btn text-white"
                    : "text-fg-secondary hover:text-fg"
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                aria-pressed={mode === "signup"}
                onClick={() => switchMode("signup")}
                className={`h-9 rounded-lg px-4 font-semibold transition-colors ${
                  mode === "signup"
                    ? "ember-btn text-white"
                    : "text-fg-secondary hover:text-fg"
                }`}
              >
                Sign up
              </button>
            </div>
          </div>

          {/* Compact mobile value-prop strip */}
          <div className="glass-card mb-4 flex items-start gap-3 rounded-xl p-3.5 lg:hidden">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-ok" strokeWidth={1.75} />
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-fg">
                Six Indian cities, zero guardrail leaks
              </p>
              <p className="mt-0.5 text-[12px] text-fg-secondary">
                Diet, allergen, open hours, and explicit order confirmation stay enforced in Postgres.
              </p>
            </div>
          </div>

          <form
            onSubmit={onSubmit}
            className="glass-panel animate-rise space-y-3.5 rounded-2xl p-5 sm:p-6"
          >
            <div>
              <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-fg">
                {mode === "login" ? "Sign in" : "Create account"}
              </h1>
              <p className="mt-1 text-[13px] text-fg-secondary">
                {mode === "login"
                  ? "Access your Twiggy Genie concierge and MCP tokens."
                  : "Set your dietary safety rules once; they stay enforced everywhere."}
              </p>
            </div>

            <div className="space-y-1">
              <label className="block text-[13px] font-medium text-fg-secondary" htmlFor="email">
                Email
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="recessed-well h-10 w-full rounded-lg px-3.5 text-[14px] text-fg focus:border-flame focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[13px] font-medium text-fg-secondary" htmlFor="password">
                Password
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="recessed-well h-10 w-full rounded-lg px-3.5 pr-11 text-[14px] text-fg focus:border-flame focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-fg-muted transition-colors hover:text-fg"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" strokeWidth={1.6} />
                  ) : (
                    <Eye className="h-4 w-4" strokeWidth={1.6} />
                  )}
                </button>
              </div>
            </div>

            {mode === "signup" && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1.15fr_0.85fr]">
                  <div className="min-w-0 space-y-1">
                    <label className="block text-[13px] font-medium text-fg-secondary" htmlFor="city">
                      City
                    </label>
                    <div className="relative">
                      <select
                        id="city"
                        value={city}
                        onChange={(e) => setCity(e.target.value as (typeof CITIES)[number])}
                        className="recessed-well h-10 w-full min-w-0 appearance-none rounded-lg pl-3 pr-8 text-[14px] text-fg"
                      >
                        {CITIES.map((c) => (
                          <option key={c} value={c} className="bg-surface">
                            {c}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted"
                        strokeWidth={1.6}
                      />
                    </div>
                  </div>
                  <div className="min-w-0 space-y-1">
                    <label className="block text-[13px] font-medium text-fg-secondary" htmlFor="diet">
                      Diet
                    </label>
                    <div className="relative">
                      <select
                        id="diet"
                        value={diet}
                        onChange={(e) => setDiet(e.target.value as (typeof DIETS)[number])}
                        className="recessed-well h-10 w-full min-w-0 appearance-none rounded-lg pl-3 pr-8 text-[14px] text-fg"
                      >
                        {DIETS.map((d) => (
                          <option key={d} value={d} className="bg-surface">
                            {DIET_LABELS[d]}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted"
                        strokeWidth={1.6}
                      />
                    </div>
                  </div>
                  <div className="min-w-0 space-y-1">
                    <label className="block text-[13px] font-medium text-fg-secondary" htmlFor="budget">
                      Budget (₹)
                    </label>
                    <input
                      id="budget"
                      type="number"
                      min={50}
                      max={100000}
                      inputMode="numeric"
                      value={budgetInput}
                      onChange={(e) => setBudgetInput(e.target.value)}
                      onBlur={() => {
                        if (budgetInput.trim() === "") setBudgetInput("500");
                      }}
                      className="recessed-well h-10 w-full min-w-0 rounded-lg px-3 font-mono text-[14px] text-fg tabular-nums"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[13px] font-medium text-fg-secondary">
                    Allergens blocked in code
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {ALLERGEN_OPTIONS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleAllergen(a)}
                          className={`h-8 truncate rounded-lg border px-1.5 font-mono text-[11px] font-medium transition-colors ${
                            active
                              ? "border-danger bg-danger text-white"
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
              <div className="flex items-start gap-2 rounded-lg border border-danger/35 bg-danger-soft px-3 py-2 text-[13px] text-danger">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="ember-btn mt-1 h-11 w-full rounded-lg px-5 text-[14px] font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Working..." : mode === "login" ? "Sign in" : "Create account"}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
