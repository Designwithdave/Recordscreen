import { Renderer, Program, Mesh, Triangle } from "ogl";
import { useEffect, useRef } from "react";
import { UV_VERTEX_SHADER, GRADIENT_BLINDS_FRAGMENT_SHADER } from "./shaders";

const MAX_COLORS = 8;

function hexToRGB(hex: string): [number, number, number] {
  const c = hex.replace("#", "").padEnd(6, "0");
  return [
    parseInt(c.slice(0, 2), 16) / 255,
    parseInt(c.slice(2, 4), 16) / 255,
    parseInt(c.slice(4, 6), 16) / 255,
  ];
}

function prepStops(stops: string[] | undefined): { arr: [number, number, number][]; count: number } {
  const base = (stops && stops.length ? stops : ["#FF9FFC", "#5227FF"]).slice(0, MAX_COLORS);
  if (base.length === 1) base.push(base[0]);
  while (base.length < MAX_COLORS) base.push(base[base.length - 1]);
  const arr = base.map(hexToRGB);
  const count = Math.max(2, Math.min(MAX_COLORS, stops?.length ?? 2));
  return { arr, count };
}

interface GradientBlindsCanvasProps {
  gradientColors?: string[];
  angle?: number;
  noise?: number;
  blindCount?: number;
  spotlightRadius?: number;
  spotlightSoftness?: number;
  spotlightOpacity?: number;
  mirrorGradient?: boolean;
  distortAmount?: number;
  shineDirection?: "left" | "right";
  className?: string;
  style?: React.CSSProperties;
}

export default function GradientBlindsCanvas({
  gradientColors = ["#FF9FFC", "#5227FF"],
  angle = 0,
  noise = 0.3,
  blindCount = 16,
  spotlightRadius = 0.5,
  spotlightSoftness = 1,
  spotlightOpacity = 1,
  mirrorGradient = false,
  distortAmount = 0,
  shineDirection = "left",
  className,
  style,
}: GradientBlindsCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mouseTargetRef = useRef([0, 0]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const renderer = new Renderer({
      alpha: true,
      antialias: true,
    });
    const gl = renderer.gl;
    gl.clearColor(0, 0, 0, 0);

    const { arr: colorArr, count: colorCount } = prepStops(gradientColors);

    const program = new Program(gl, {
      vertex: UV_VERTEX_SHADER,
      fragment: GRADIENT_BLINDS_FRAGMENT_SHADER,
      uniforms: {
        iResolution: {
          value: [gl.drawingBufferWidth, gl.drawingBufferHeight, 1] as [number, number, number],
        },
        iMouse: { value: [0, 0] as [number, number] },
        iTime: { value: 0 },
        uAngle: { value: (angle * Math.PI) / 180 },
        uNoise: { value: noise },
        uBlindCount: { value: Math.max(1, blindCount) },
        uSpotlightRadius: { value: spotlightRadius },
        uSpotlightSoftness: { value: spotlightSoftness },
        uSpotlightOpacity: { value: spotlightOpacity },
        uMirror: { value: mirrorGradient ? 1 : 0 },
        uDistort: { value: distortAmount },
        uShineFlip: { value: shineDirection === "right" ? 1 : 0 },
        uColor0: { value: colorArr[0] },
        uColor1: { value: colorArr[1] },
        uColor2: { value: colorArr[2] },
        uColor3: { value: colorArr[3] },
        uColor4: { value: colorArr[4] },
        uColor5: { value: colorArr[5] },
        uColor6: { value: colorArr[6] },
        uColor7: { value: colorArr[7] },
        uColorCount: { value: colorCount },
      },
    });

    const geometry = new Triangle(gl);
    const mesh = new Mesh(gl, { geometry, program });
    gl.canvas.style.width = "100%";
    gl.canvas.style.height = "100%";
    container.appendChild(gl.canvas);

    const resize = () => {
      const rect = container.getBoundingClientRect();
      renderer.setSize(rect.width, rect.height);
      const res = program.uniforms.iResolution.value as [number, number, number];
      res[0] = gl.drawingBufferWidth;
      res[1] = gl.drawingBufferHeight;
      res[2] = 1;
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const onPointerMove = (e: PointerEvent) => {
      const rect = gl.canvas.getBoundingClientRect();
      const scale = renderer.dpr || 1;
      mouseTargetRef.current = [
        (e.clientX - rect.left) * scale,
        (rect.height - (e.clientY - rect.top)) * scale,
      ];
      const mouse = program.uniforms.iMouse.value as [number, number];
      mouse[0] = mouseTargetRef.current[0];
      mouse[1] = mouseTargetRef.current[1];
    };
    gl.canvas.addEventListener("pointermove", onPointerMove);

    let animationFrameId: number;
    const loop = (t: number) => {
      animationFrameId = requestAnimationFrame(loop);
      program.uniforms.iTime.value = t * 0.001;
      renderer.render({ scene: mesh });
    };
    animationFrameId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(animationFrameId);
      gl.canvas.removeEventListener("pointermove", onPointerMove);
      ro.disconnect();
      if (gl.canvas.parentElement === container) {
        container.removeChild(gl.canvas);
      }
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [
    gradientColors,
    angle,
    noise,
    blindCount,
    spotlightRadius,
    spotlightSoftness,
    spotlightOpacity,
    mirrorGradient,
    distortAmount,
    shineDirection,
  ]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ width: "100%", height: "100%", ...style }}
    />
  );
}
