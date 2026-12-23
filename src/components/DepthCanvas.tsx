"use client";

import { useEffect, useRef } from "react";

interface Particle3D {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  hue: "ember" | "saffron" | "ivory";
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Pure 3D perspective-projected ambient particle & orbital ring canvas.
 * Zero external deps, DPR-capped at 2x, mouse camera parallax, reduced-motion safe.
 */
export function DepthField({
  density = 68,
  showRings = true,
  className = "",
  intensity = 1,
}: {
  density?: number;
  showRings?: boolean;
  className?: string;
  intensity?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = prefersReducedMotion();
    let width = 0;
    let height = 0;
    let dpr = 1;
    let raf = 0;
    let targetCamX = 0;
    let targetCamY = 0;
    let camX = 0;
    let camY = 0;
    let scrollTilt = 0;
    let time = 0;

    // Seed deterministic-feeling pseudo-random particles spread in 3D cube
    const particles: Particle3D[] = Array.from({ length: density }, (_, i) => {
      const seed = (i + 1) * 2654435761;
      const rand = (n: number) => {
        const s = Math.sin(seed * 0.00001 + n * 78.233) * 43758.5453;
        return s - Math.floor(s);
      };
      const hues: Array<Particle3D["hue"]> = ["ember", "saffron", "ivory"];
      return {
        x: (rand(1) - 0.5) * 2.2,
        y: (rand(2) - 0.5) * 1.8,
        z: 0.25 + rand(3) * 2.1,
        vx: (rand(4) - 0.5) * 0.0007,
        vy: -0.00035 - rand(5) * 0.0007,
        vz: (rand(6) - 0.5) * 0.0006,
        size: 1 + rand(7) * 2.8,
        hue: hues[i % 3]!,
      };
    });

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || reduced) return;
      targetCamX = (e.clientX / window.innerWidth - 0.5) * 0.42;
      targetCamY = (e.clientY / window.innerHeight - 0.5) * 0.28;
    };

    const onScroll = () => {
      if (reduced) return;
      scrollTilt = Math.min(1, window.scrollY / Math.max(1, window.innerHeight));
    };

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });

    const colorFor = (hue: Particle3D["hue"], alpha: number) => {
      if (hue === "ember") return `rgba(255, 92, 46, ${alpha.toFixed(3)})`;
      if (hue === "saffron") return `rgba(245, 184, 65, ${alpha.toFixed(3)})`;
      return `rgba(245, 239, 230, ${alpha.toFixed(3)})`;
    };

    const drawRing3D = (
      cx: number,
      cy: number,
      radius: number,
      tiltX: number,
      rotZ: number,
      stroke: string,
      dash: number[] = [],
    ) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rotZ);
      ctx.scale(1, Math.cos(tiltX));
      ctx.beginPath();
      ctx.setLineDash(dash);
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    };

    const renderFrame = () => {
      ctx.clearRect(0, 0, width, height);

      // Smooth spring camera interpolation
      camX += (targetCamX - camX) * 0.05;
      camY += (targetCamY - camY) * 0.05;
      time += reduced ? 0 : 0.012;

      const focal = Math.min(width, height) * 0.9;
      const centerY = height * 0.5 - camY * height * 0.08;

      // Subtle tilted 3D orbital rings centered around the feast/focal zone
      if (showRings) {
        const ringBase = Math.min(width, height) * 0.44;
        const rx = width * 0.68 - camX * width * 0.08;
        drawRing3D(
          rx,
          centerY,
          ringBase * 0.88,
          1.12 + camY * 0.35 + scrollTilt * 0.18,
          -0.28 + time * 0.14 + camX * 0.4,
          `rgba(245, 184, 65, ${(0.28 * intensity).toFixed(3)})`,
          [4, 9],
        );
        drawRing3D(
          rx,
          centerY,
          ringBase * 1.18,
          1.22 - camY * 0.25,
          0.32 - time * 0.1 - camX * 0.3,
          `rgba(255, 92, 46, ${(0.24 * intensity).toFixed(3)})`,
        );
        drawRing3D(
          rx,
          centerY,
          ringBase * 0.6,
          0.92 + Math.sin(time * 0.6) * 0.08 + camY * 0.3,
          0.12 + time * 0.2,
          `rgba(245, 239, 230, ${(0.14 * intensity).toFixed(3)})`,
          [2, 12],
        );
      }

      // Project particles into 2D screen coordinates
      const projected: Array<{ sx: number; sy: number; r: number; alpha: number; hue: Particle3D["hue"]; z: number }> = [];

      for (const p of particles) {
        if (!reduced) {
          p.x += p.vx;
          p.y += p.vy;
          p.z += p.vz;
          if (p.y < -1.05) p.y = 1.05;
          if (p.x < -1.25) p.x = 1.25;
          if (p.x > 1.25) p.x = -1.25;
          if (p.z < 0.3) p.z = 2.25;
          if (p.z > 2.35) p.z = 0.35;
        }

        const rx = p.x - camX * (1.2 / p.z);
        const ry = p.y - camY * (1.2 / p.z) + scrollTilt * 0.25 / p.z;
        const scale = focal / (p.z * 520 + 260);
        const sx = width * 0.5 + rx * width * 0.52 * scale;
        const sy = height * 0.5 + ry * height * 0.52 * scale;

        if (sx < -40 || sx > width + 40 || sy < -40 || sy > height + 40) continue;

        const depthFade = Math.max(0.12, Math.min(1, 1.35 - p.z * 0.52));
        const r = p.size * (0.65 + scale * 1.15);
        const alpha = depthFade * 0.62 * intensity;
        projected.push({ sx, sy, r, alpha, hue: p.hue, z: p.z });
      }

      // Subtle 3D constellation lines between nearby particles (depth-weighted)
      ctx.lineWidth = 0.7;
      for (let i = 0; i < projected.length; i++) {
        const a = projected[i]!;
        for (let j = i + 1; j < projected.length; j++) {
          const b = projected[j]!;
          if (Math.abs(a.z - b.z) > 0.45) continue;
          const dx = a.sx - b.sx;
          const dy = a.sy - b.sy;
          const distSq = dx * dx + dy * dy;
          if (distSq < 110 * 110) {
            const lineAlpha = (1 - Math.sqrt(distSq) / 110) * 0.14 * intensity * Math.min(a.alpha, b.alpha) * 1.6;
            ctx.beginPath();
            ctx.moveTo(a.sx, a.sy);
            ctx.lineTo(b.sx, b.sy);
            ctx.strokeStyle = `rgba(223, 168, 70, ${lineAlpha.toFixed(3)})`;
            ctx.stroke();
          }
        }
      }

      // Sort back-to-front for natural depth layering
      projected.sort((a, b) => b.z - a.z);
      for (const pt of projected) {
        if (pt.r > 2.2) {
          const grad = ctx.createRadialGradient(pt.sx, pt.sy, 0, pt.sx, pt.sy, pt.r * 3.4);
          grad.addColorStop(0, colorFor(pt.hue, pt.alpha * 0.9));
          grad.addColorStop(0.4, colorFor(pt.hue, pt.alpha * 0.28));
          grad.addColorStop(1, colorFor(pt.hue, 0));
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(pt.sx, pt.sy, pt.r * 3.4, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = colorFor(pt.hue, Math.min(0.95, pt.alpha * 1.35));
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, Math.max(0.8, pt.r * 0.85), 0, Math.PI * 2);
        ctx.fill();
      }

      if (!reduced) {
        raf = requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("scroll", onScroll);
    };
  }, [density, showRings, intensity]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none block h-full w-full ${className}`}
    />
  );
}
