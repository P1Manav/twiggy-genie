"use client";

import { useEffect, useRef } from "react";

/**
 * 2px top scroll progress bar driven by requestAnimationFrame without React re-renders.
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

/** No-op placeholder retained for import compatibility. */
export function EmberSparks() {
  return null;
}

/**
 * Quiet raised panel container (keeps layout contract without decorative radial glows).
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
  const Tag = as;
  return <Tag className={className}>{children}</Tag>;
}

/**
 * Grounded static container for the hero ticket composition (no hover wobble).
 */
export function TiltDeck({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={className}>{children}</div>;
}
