import { useEffect, useRef } from "react";

interface Dot {
  ax: number;
  ay: number;
  sx: number;
  sy: number;
  vx: number;
  vy: number;
  x: number;
  y: number;
}

interface DotFieldCanvasProps {
  dotRadius?: number;
  dotSpacing?: number;
  waveAmplitude?: number;
  gradientFrom?: string;
  gradientTo?: string;
  enableMouseInteraction?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

export default function DotFieldCanvas({
  dotRadius = 1.5,
  dotSpacing = 14,
  waveAmplitude = 0,
  gradientFrom = "rgba(168, 85, 247, 0.35)",
  gradientTo = "rgba(180, 151, 207, 0.25)",
  enableMouseInteraction = false,
  className,
  style,
}: DotFieldCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const dotsRef: { current: Dot[] } = { current: [] };
    const mouseRef = { x: -9999, y: -9999, prevX: -9999, prevY: -9999, speed: 0 };
    const sizeRef = { w: 0, h: 0 };
    let frameCount = 0;
    let rafId = 0;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;

    function buildDots(w: number, h: number) {
      const step = dotRadius + dotSpacing;
      const cols = Math.floor(w / step);
      const rows = Math.floor(h / step);
      const padX = (w % step) / 2;
      const padY = (h % step) / 2;
      const dots: Dot[] = [];

      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const ax = padX + col * step + step / 2;
          const ay = padY + row * step + step / 2;
          dots.push({ ax, ay, sx: ax, sy: ay, vx: 0, vy: 0, x: ax, y: ay });
        }
      }
      dotsRef.current = dots;
    }

    function doResize() {
      const rect = container.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sizeRef.w = w;
      sizeRef.h = h;
      buildDots(w, h);
    }

    function resize() {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(doResize, 100);
    }

    function onMouseMove(e: MouseEvent) {
      const rect = container.getBoundingClientRect();
      mouseRef.x = e.clientX - rect.left;
      mouseRef.y = e.clientY - rect.top;
    }

    function updateMouseSpeed() {
      const dx = mouseRef.prevX - mouseRef.x;
      const dy = mouseRef.prevY - mouseRef.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      mouseRef.speed += (dist - mouseRef.speed) * 0.5;
      if (mouseRef.speed < 0.001) mouseRef.speed = 0;
      mouseRef.prevX = mouseRef.x;
      mouseRef.prevY = mouseRef.y;
    }

    const speedInterval = setInterval(updateMouseSpeed, 20);

    function tick() {
      frameCount++;
      const dots = dotsRef.current;
      const m = mouseRef;
      const { w, h } = sizeRef;
      const t = frameCount * 0.02;
      const engagement = enableMouseInteraction ? Math.min(m.speed / 5, 1) : 0;
      const rad = dotRadius / 2;
      const cr = 500;
      const crSq = cr * cr;
      const isBulge = true;

      ctx.clearRect(0, 0, w, h);
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, gradientFrom);
      grad.addColorStop(1, gradientTo);
      ctx.fillStyle = grad;
      ctx.beginPath();

      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        const dx = m.x - d.ax;
        const dy = m.y - d.ay;
        const distSq = dx * dx + dy * dy;

        if (enableMouseInteraction && distSq < crSq && engagement > 0.01) {
          const dist = Math.sqrt(distSq);
          const tt = 1 - dist / cr;
          const push = tt * tt * 67 * engagement;
          const angle = Math.atan2(dy, dx);
          d.sx += (d.ax - Math.cos(angle) * push - d.sx) * 0.15;
          d.sy += (d.ay - Math.sin(angle) * push - d.sy) * 0.15;
        } else {
          d.sx += (d.ax - d.sx) * 0.1;
          d.sy += (d.ay - d.sy) * 0.1;
        }

        let drawX = d.sx;
        let drawY = d.sy;
        if (waveAmplitude > 0) {
          drawY += Math.sin(d.ax * 0.03 + t) * waveAmplitude;
          drawX += Math.cos(d.ay * 0.03 + t * 0.7) * waveAmplitude * 0.5;
        }

        ctx.moveTo(drawX + rad, drawY);
        ctx.arc(drawX, drawY, rad, 0, Math.PI * 2);
      }

      ctx.fill();
      rafId = requestAnimationFrame(tick);
    }

    doResize();
    window.addEventListener("resize", resize);
    if (enableMouseInteraction) {
      window.addEventListener("mousemove", onMouseMove);
    }
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      if (resizeTimer) clearTimeout(resizeTimer);
      clearInterval(speedInterval);
      window.removeEventListener("resize", resize);
      if (enableMouseInteraction) {
        window.removeEventListener("mousemove", onMouseMove);
      }
    };
  }, [dotRadius, dotSpacing, waveAmplitude, gradientFrom, gradientTo, enableMouseInteraction]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", ...style }}
    >
      <canvas
        ref={canvasRef}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
      />
    </div>
  );
}
