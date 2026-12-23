"use client";

import { useEffect, useRef } from "react";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * 2px glowing saffron-to-ember progress bar tracking page scroll position without React re-renders.
 */
export function ScrollProgressRail() {
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let raf = 0;
    const update = () => {
      const el = barRef.current;
      if (!el) return;
      const doc = document.documentElement;
      const max = doc.scrollHeight - doc.clientHeight;
      const pct = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      el.style.transform = `scaleX(${pct})`;
    };
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[2px] bg-transparent"
      aria-hidden="true"
    >
      <div
        ref={barRef}
        className="scroll-rail h-full origin-left"
        style={{ transform: "scaleX(0)" }}
      />
    </div>
  );
}

// Deterministic positions/timings so SSR and hydration match identically
const SPARKS = [
  { left: "58%", bottom: "18%", size: 4, dur: "6.4s", delay: "0s", drift: "16px" },
  { left: "64%", bottom: "12%", size: 3, dur: "7.8s", delay: "1.2s", drift: "-18px" },
  { left: "71%", bottom: "22%", size: 5, dur: "8.2s", delay: "0.4s", drift: "22px" },
  { left: "77%", bottom: "15%", size: 3, dur: "5.9s", delay: "2.1s", drift: "-12px" },
  { left: "83%", bottom: "25%", size: 4, dur: "7.1s", delay: "0.9s", drift: "14px" },
  { left: "89%", bottom: "14%", size: 3, dur: "6.8s", delay: "3.0s", drift: "-20px" },
  { left: "67%", bottom: "32%", size: 3, dur: "8.6s", delay: "1.8s", drift: "12px" },
  { left: "74%", bottom: "28%", size: 4, dur: "7.4s", delay: "2.6s", drift: "-16px" },
  { left: "80%", bottom: "19%", size: 3, dur: "6.1s", delay: "3.7s", drift: "20px" },
  { left: "86%", bottom: "30%", size: 5, dur: "9.0s", delay: "1.5s", drift: "-14px" },
  { left: "61%", bottom: "26%", size: 3, dur: "7.6s", delay: "4.1s", drift: "18px" },
  { left: "92%", bottom: "21%", size: 4, dur: "6.9s", delay: "2.9s", drift: "-22px" },
];

export function EmberSparks() {
  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden"
      aria-hidden="true"
    >
      {SPARKS.map((s, i) => (
        <span
          key={i}
          className="ember-spark"
          style={
            {
              left: s.left,
              bottom: s.bottom,
              width: `${s.size}px`,
              height: `${s.size}px`,
              "--dur": s.dur,
              "--delay": s.delay,
              "--drift": s.drift,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

/**
 * Interactive cursor-tracking specular glass surface (updates CSS vars --mx/--my without React re-renders).
 */
export function SpotlightPanel({
  children,
  className = "",
  as = "div",
}: {
  children: React.ReactNode;
  className?: string;
  as?: "div" | "article" | "section";
}) {
  const ref = useRef<HTMLElement | null>(null);

  function handleMove(e: React.PointerEvent<HTMLElement>) {
    if (e.pointerType !== "mouse" || prefersReducedMotion()) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - rect.left}px`);
    el.style.setProperty("--my", `${e.clientY - rect.top}px`);
  }

  const Tag = as;
  return (
    <Tag
      ref={ref as React.RefObject<never>}
      onPointerMove={handleMove}
      className={`spotlight-surface spotlight-rim ${className}`}
    >
      <div className="relative z-10 h-full">{children}</div>
    </Tag>
  );
}

/**
 * Gentle physical 3D tilt deck responding to cursor position on the hero ticket collage.
 */
export function TiltDeck({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  function handleMove(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== "mouse" || prefersReducedMotion()) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    el.style.transform = `perspective(1100px) rotateY(${(px * 9).toFixed(2)}deg) rotateX(${(-py * 7).toFixed(2)}deg)`;
  }

  function handleLeave() {
    const el = ref.current;
    if (!el) return;
    el.style.transform = "perspective(1100px) rotateY(0deg) rotateX(0deg)";
  }

  return (
    <div
      ref={ref}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      className={`tilt-deck transition-transform duration-300 ease-out will-change-transform ${className}`}
    >
      {children}
    </div>
  );
}
