"use client";

import { useEffect, useRef } from "react";

// Spread relative India-hub spherical positions preserving accurate geographic layout
// (North: Delhi, West: Mumbai & Pune, Center: Hyderabad, South: Bengaluru & Chennai)
const INDIA_CITIES = [
  { name: "Delhi", lat: 40, lng: 0, dx: 0, dy: -11 },
  { name: "Mumbai", lat: 8, lng: -34, dx: -11, dy: -2 },
  { name: "Pune", lat: -8, lng: -22, dx: -11, dy: 4 },
  { name: "Hyderabad", lat: 0, lng: 14, dx: 11, dy: 3 },
  { name: "Bengaluru", lat: -30, lng: -4, dx: -11, dy: 5 },
  { name: "Chennai", lat: -24, lng: 30, dx: 11, dy: 5 },
] as const;

const ARCS: Array<[number, number]> = [
  [0, 1], // Delhi -> Mumbai
  [0, 3], // Delhi -> Hyderabad
  [1, 2], // Mumbai -> Pune
  [1, 4], // Mumbai -> Bengaluru
  [3, 4], // Hyderabad -> Bengaluru
  [4, 5], // Bengaluru -> Chennai
  [3, 5], // Hyderabad -> Chennai
  [2, 3], // Pune -> Hyderabad
];

function latLngToVec3(latDeg: number, lngDeg: number, radius = 1): [number, number, number] {
  const lat = (latDeg * Math.PI) / 180;
  const lng = (lngDeg * Math.PI) / 180;
  return [
    radius * Math.cos(lat) * Math.sin(lng),
    -radius * Math.sin(lat),
    radius * Math.cos(lat) * Math.cos(lng),
  ];
}

function rotateVec3(
  [x, y, z]: [number, number, number],
  rotY: number,
  rotX: number,
): [number, number, number] {
  const cy = Math.cos(rotY);
  const sy = Math.sin(rotY);
  const x1 = x * cy + z * sy;
  const z1 = -x * sy + z * cy;
  const cx = Math.cos(rotX);
  const sx = Math.sin(rotX);
  const y2 = y * cx - z1 * sx;
  const z2 = y * sx + z1 * cx;
  return [x1, y2, z2];
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Interactive draggable 3D spherical network globe visualizing Twiggy's 6 live Indian cities
 * connected by animated great-circle delivery corridors. Pure Canvas 2D, zero dependencies.
 */
export function IndiaGlobe3D({ className = "" }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = prefersReducedMotion();
    let width = 0;
    let height = 0;
    let raf = 0;

    // Centered squarely on India hub network (0°, 0°) facing camera
    let rotY = 0;
    let rotX = 0.06;
    let velY = 0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let time = 0;

    // Fibonacci sphere lattice dots
    const dots: Array<[number, number, number]> = [];
    const totalDots = 420;
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < totalDots; i++) {
      const y = 1 - (i / (totalDots - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      dots.push([Math.cos(theta) * r, y, Math.sin(theta) * r]);
    }

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture?.(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      rotY += dx * 0.008;
      rotX = Math.max(-0.85, Math.min(0.85, rotX + dy * 0.006));
      velY = dx * 0.0028;
    };
    const onUp = (e: PointerEvent) => {
      dragging = false;
      canvas.releasePointerCapture?.(e.pointerId);
    };

    resize();
    window.addEventListener("resize", resize);
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);

    const project = (v: [number, number, number], radius: number, cx: number, cy: number) => {
      const [rx, ry, rz] = rotateVec3(v, rotY, rotX);
      const perspective = 3.0 / (3.0 - rz);
      return {
        x: cx + rx * radius * perspective,
        y: cy + ry * radius * perspective,
        z: rz,
        p: perspective,
      };
    };

    const render = () => {
      ctx.clearRect(0, 0, width, height);

      if (!reduced && !dragging) {
        velY *= 0.94;
        rotY += velY;
        const target = Math.sin(time * 0.35) * 0.28;
        if (Math.abs(velY) < 0.0008) {
          rotY += (target - rotY) * 0.015;
          rotX += (0.06 - rotX) * 0.015;
        }
        time += 0.016;
      }

      const cx = width * 0.5;
      const cy = height * 0.5;
      const radius = Math.min(width, height) * 0.39;

      // Deep ambient atmospheric halo
      const halo = ctx.createRadialGradient(cx, cy, radius * 0.3, cx, cy, radius * 1.45);
      halo.addColorStop(0, "rgba(255, 81, 38, 0.22)");
      halo.addColorStop(0.55, "rgba(223, 168, 70, 0.1)");
      halo.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.45, 0, Math.PI * 2);
      ctx.fill();

      // Solid smoked sphere core with 3D directional lighting
      const sphereFill = ctx.createRadialGradient(
        cx - radius * 0.32,
        cy - radius * 0.32,
        radius * 0.1,
        cx,
        cy,
        radius,
      );
      sphereFill.addColorStop(0, "rgba(52, 41, 35, 0.94)");
      sphereFill.addColorStop(0.68, "rgba(20, 16, 14, 0.96)");
      sphereFill.addColorStop(1, "rgba(10, 8, 7, 0.99)");
      ctx.fillStyle = sphereFill;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "rgba(245, 184, 65, 0.32)";
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Futuristic tilted orbital ring around globe
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.22 + Math.sin(time * 0.25) * 0.06);
      ctx.scale(1, 0.32);
      ctx.beginPath();
      ctx.setLineDash([5, 9]);
      ctx.arc(0, 0, radius * 1.32, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(245, 184, 65, 0.24)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();

      // Wireframe meridian curves for unmistakable 3D sphere read
      ctx.lineWidth = 0.7;
      for (const lng of [-60, -30, 0, 30, 60]) {
        ctx.beginPath();
        let started = false;
        for (let lat = -80; lat <= 80; lat += 10) {
          const pt = project(latLngToVec3(lat, lng, 1), radius, cx, cy);
          if (pt.z < -0.1) { started = false; continue; }
          if (!started) { ctx.moveTo(pt.x, pt.y); started = true; }
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.strokeStyle = "rgba(245, 239, 230, 0.06)";
        ctx.stroke();
      }
      for (const lat of [-40, -15, 15, 40]) {
        ctx.beginPath();
        let started = false;
        for (let lng = -90; lng <= 90; lng += 10) {
          const pt = project(latLngToVec3(lat, lng, 1), radius, cx, cy);
          if (pt.z < -0.1) { started = false; continue; }
          if (!started) { ctx.moveTo(pt.x, pt.y); started = true; }
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.strokeStyle = "rgba(245, 239, 230, 0.06)";
        ctx.stroke();
      }

      // Fibonacci lattice dots
      for (const dot of dots) {
        const pt = project(dot, radius, cx, cy);
        if (pt.z < -0.15) continue;
        const alpha = Math.max(0.06, (pt.z + 0.15) * 0.24);
        ctx.fillStyle = `rgba(245, 239, 230, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Math.max(0.65, 1.05 * pt.p * (0.6 + pt.z * 0.35)), 0, Math.PI * 2);
        ctx.fill();
      }

      // Elevated 3D great-circle delivery arcs
      ARCS.forEach(([ai, bi], idx) => {
        const a = latLngToVec3(INDIA_CITIES[ai]!.lat, INDIA_CITIES[ai]!.lng, 1);
        const b = latLngToVec3(INDIA_CITIES[bi]!.lat, INDIA_CITIES[bi]!.lng, 1);
        const steps = 28;
        ctx.beginPath();
        let started = false;
        let pulsePt: { x: number; y: number; z: number } | null = null;
        const pulseT = (time * 0.34 + idx * 0.16) % 1;

        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const elev = 1 + Math.sin(t * Math.PI) * 0.2;
          const vx = a[0] * (1 - t) + b[0] * t;
          const vy = a[1] * (1 - t) + b[1] * t;
          const vz = a[2] * (1 - t) + b[2] * t;
          const len = Math.hypot(vx, vy, vz) || 1;
          const pt = project([(vx / len) * elev, (vy / len) * elev, (vz / len) * elev], radius, cx, cy);
          if (Math.abs(t - pulseT) < 0.03 && pt.z > -0.1) pulsePt = pt;
          if (pt.z < -0.15) { started = false; continue; }
          if (!started) { ctx.moveTo(pt.x, pt.y); started = true; }
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.strokeStyle = "rgba(255, 102, 48, 0.62)";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        if (pulsePt && !reduced) {
          const glow = ctx.createRadialGradient(pulsePt.x, pulsePt.y, 0, pulsePt.x, pulsePt.y, 9);
          glow.addColorStop(0, "rgba(255, 232, 168, 1)");
          glow.addColorStop(0.5, "rgba(255, 92, 46, 0.55)");
          glow.addColorStop(1, "rgba(255, 92, 46, 0)");
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(pulsePt.x, pulsePt.y, 9, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      // Glowing city beacons with crisp legible pill labels
      ctx.font = "500 11px ui-monospace, SFMono-Regular, monospace";
      for (const city of INDIA_CITIES) {
        const pt = project(latLngToVec3(city.lat, city.lng, 1.02), radius, cx, cy);
        if (pt.z < -0.05) continue;

        const beaconGlow = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, 16);
        beaconGlow.addColorStop(0, "rgba(245, 184, 65, 0.92)");
        beaconGlow.addColorStop(0.42, "rgba(204, 59, 22, 0.45)");
        beaconGlow.addColorStop(1, "rgba(204, 59, 22, 0)");
        ctx.fillStyle = beaconGlow;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 16, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#fff4d9";
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 3.6, 0, Math.PI * 2);
        ctx.fill();

        const tw = ctx.measureText(city.name).width;
        const padX = 6;
        const lx =
          city.dx < 0 ? pt.x + city.dx - tw - padX * 2 : city.dx === 0 ? pt.x - tw / 2 - padX : pt.x + city.dx;
        const ly = pt.y + city.dy - 9;

        ctx.fillStyle = "rgba(18, 14, 12, 0.86)";
        ctx.strokeStyle = "rgba(245, 239, 230, 0.16)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(lx, ly, tw + padX * 2, 18, 5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#f5efe6";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(city.name, lx + padX, ly + 9.5);
      }

      if (!reduced) {
        raf = requestAnimationFrame(render);
      }
    };

    render();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Interactive 3D globe showing Twiggy's six Indian cities: Delhi, Mumbai, Pune, Hyderabad, Bengaluru, and Chennai. Drag to rotate."
      className={`h-full w-full cursor-grab touch-none active:cursor-grabbing ${className}`}
    />
  );
}
