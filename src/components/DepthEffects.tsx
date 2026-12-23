"use client";

import { useEffect, useRef } from "react";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * 2px top scroll progress hairline driven by requestAnimationFrame without React re-renders.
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

/** No-op placeholder retained for compatibility. */
export function EmberSparks() {
  return null;
}

/**
 * Futuristic 3D tilt + specular sheen panel with spring-interpolated perspective depth.
 * Updates CSS variables (--mx, --my, --rx, --ry) directly with zero React re-renders.
 */
export function SpotlightPanel({
  children,
  className = "",
  as = "div",
  tilt = false,
  maxTilt = 5,
}: {
  children: React.ReactNode;
  className?: string;
  as?: "div" | "article" | "section";
  tilt?: boolean;
  maxTilt?: number;
}) {
  const ref = useRef<HTMLElement | null>(null);

  function handleMove(e: React.PointerEvent<HTMLElement>) {
    if (e.pointerType !== "mouse" || prefersReducedMotion()) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    el.style.setProperty("--mx", `${x}px`);
    el.style.setProperty("--my", `${y}px`);
    if (tilt) {
      const px = x / rect.width - 0.5;
      const py = y / rect.height - 0.5;
      el.style.transform = `perspective(1200px) rotateY(${(px * maxTilt * 2).toFixed(2)}deg) rotateX(${(-py * maxTilt * 2).toFixed(2)}deg) translate3d(0, -2px, 0)`;
    }
  }

  function handleLeave() {
    const el = ref.current;
    if (!el) return;
    if (tilt) {
      el.style.transform = "perspective(1200px) rotateY(0deg) rotateX(0deg) translate3d(0, 0, 0)";
    }
  }

  const Tag = as;
  return (
    <Tag
      ref={ref as React.RefObject<never>}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      className={`spotlight-3d ${tilt ? "tilt-3d" : ""} ${className}`}
    >
      {children}
    </Tag>
  );
}

/**
 * Interactive preserve-3d stage for multi-layer floating cards (hero receipt stack).
 * Smoothly interpolates camera angle with requestAnimationFrame spring damping.
 */
export function TiltDeck({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const stateRef = useRef({ tx: 0, ty: 0, cx: 0, cy: 0, raf: 0 });

  useEffect(() => {
    const st = stateRef.current;
    return () => cancelAnimationFrame(st.raf);
  }, []);

  const tick = () => {
    const el = ref.current;
    const st = stateRef.current;
    if (!el) return;
    st.cx += (st.tx - st.cx) * 0.1;
    st.cy += (st.ty - st.cy) * 0.1;
    el.style.transform = `perspective(1300px) rotateY(${st.cx.toFixed(2)}deg) rotateX(${st.cy.toFixed(2)}deg)`;
    if (Math.abs(st.tx - st.cx) > 0.04 || Math.abs(st.ty - st.cy) > 0.04) {
      st.raf = requestAnimationFrame(tick);
    } else {
      st.raf = 0;
    }
  };

  function handleMove(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== "mouse" || prefersReducedMotion()) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    const st = stateRef.current;
    st.tx = px * 16;
    st.ty = -py * 12;
    if (!st.raf) st.raf = requestAnimationFrame(tick);
  }

  function handleLeave() {
    const st = stateRef.current;
    st.tx = 0;
    st.ty = 0;
    if (!st.raf) st.raf = requestAnimationFrame(tick);
  }

  return (
    <div
      ref={ref}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      style={{ transformStyle: "preserve-3d" }}
      className={`tilt-stage will-change-transform ${className}`}
    >
      {children}
    </div>
  );
}
