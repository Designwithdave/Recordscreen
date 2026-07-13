import { Renderer, Program, Mesh, Triangle } from "ogl";
import { useEffect, useRef } from "react";
import { UV_VERTEX_SHADER, FAULTY_TERMINAL_FRAGMENT_SHADER } from "./shaders";

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "").trim();
  const full = h.length === 3
    ? h.split("").map((c) => c + c).join("")
    : h;
  const num = parseInt(full, 16);
  return [
    ((num >> 16) & 255) / 255,
    ((num >> 8) & 255) / 255,
    (num & 255) / 255,
  ];
}

interface FaultyTerminalCanvasProps {
  scale?: number;
  digitSize?: number;
  scanlineIntensity?: number;
  glitchAmount?: number;
  flickerAmount?: number;
  noiseAmp?: number;
  chromaticAberration?: number;
  dither?: number;
  curvature?: number;
  tint?: string;
  brightness?: number;
  timeScale?: number;
  enableMouseInteraction?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

export default function FaultyTerminalCanvas({
  scale = 1,
  digitSize = 1.5,
  scanlineIntensity = 0.3,
  glitchAmount = 1,
  flickerAmount = 1,
  noiseAmp = 0,
  chromaticAberration = 0,
  dither = 0,
  curvature = 0.2,
  tint = "#00ff41",
  brightness = 1,
  timeScale = 0.3,
  enableMouseInteraction = false,
  className,
  style,
}: FaultyTerminalCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mouseRef = useRef({ x: 0.5, y: 0.5 });

  useEffect(() => {
    const ctn = containerRef.current;
    if (!ctn) return;

    const renderer = new Renderer();
    const gl = renderer.gl;
    gl.clearColor(0, 0, 0, 1);

    const geometry = new Triangle(gl);
    const program = new Program(gl, {
      vertex: UV_VERTEX_SHADER,
      fragment: FAULTY_TERMINAL_FRAGMENT_SHADER,
      uniforms: {
        iTime: { value: 0 },
        iResolution: {
          value: [gl.canvas.width, gl.canvas.height, gl.canvas.width / Math.max(1, gl.canvas.height)] as [number, number, number],
        },
        uScale: { value: scale },
        uGridMul: { value: new Float32Array([2, 1]) },
        uDigitSize: { value: digitSize },
        uScanlineIntensity: { value: scanlineIntensity },
        uGlitchAmount: { value: glitchAmount },
        uFlickerAmount: { value: flickerAmount },
        uNoiseAmp: { value: noiseAmp },
        uChromaticAberration: { value: chromaticAberration },
        uDither: { value: dither },
        uCurvature: { value: curvature },
        uTint: { value: hexToRgb(tint) },
        uMouse: { value: new Float32Array([0.5, 0.5]) },
        uMouseStrength: { value: 0.2 },
        uUseMouse: { value: enableMouseInteraction ? 1 : 0 },
        uBrightness: { value: brightness },
      },
    });

    const mesh = new Mesh(gl, { geometry, program });
    gl.canvas.style.width = "100%";
    gl.canvas.style.height = "100%";
    ctn.appendChild(gl.canvas);

    function resize() {
      renderer.setSize(ctn.offsetWidth, ctn.offsetHeight);
      const res = program.uniforms.iResolution.value as [number, number, number];
      res[0] = gl.canvas.width;
      res[1] = gl.canvas.height;
      res[2] = gl.canvas.width / Math.max(1, gl.canvas.height);
    }

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(ctn);
    resize();

    const timeOffset = Math.random() * 100;
    let animationFrameId: number;
    function update(t: number) {
      animationFrameId = requestAnimationFrame(update);
      program.uniforms.iTime.value = (t * 0.001 + timeOffset) * timeScale;
      renderer.render({ scene: mesh });
    }
    animationFrameId = requestAnimationFrame(update);

    function handleMouseMove(e: MouseEvent) {
      const rect = ctn.getBoundingClientRect();
      mouseRef.current.x = (e.clientX - rect.left) / rect.width;
      mouseRef.current.y = 1 - (e.clientY - rect.top) / rect.height;
      const mouse = program.uniforms.uMouse.value as Float32Array;
      mouse[0] = mouseRef.current.x;
      mouse[1] = mouseRef.current.y;
    }

    if (enableMouseInteraction) {
      ctn.addEventListener("mousemove", handleMouseMove);
    }

    return () => {
      cancelAnimationFrame(animationFrameId);
      resizeObserver.disconnect();
      if (enableMouseInteraction) {
        ctn.removeEventListener("mousemove", handleMouseMove);
      }
      if (gl.canvas.parentElement === ctn) {
        ctn.removeChild(gl.canvas);
      }
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [
    scale,
    digitSize,
    scanlineIntensity,
    glitchAmount,
    flickerAmount,
    noiseAmp,
    chromaticAberration,
    dither,
    curvature,
    tint,
    brightness,
    timeScale,
    enableMouseInteraction,
  ]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ width: "100%", height: "100%", ...style }}
    />
  );
}
