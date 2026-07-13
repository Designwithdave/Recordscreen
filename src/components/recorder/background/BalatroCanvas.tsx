import { Renderer, Program, Mesh, Triangle } from "ogl";
import { useEffect, useRef } from "react";
import { UV_VERTEX_SHADER, BALATRO_FRAGMENT_SHADER } from "./shaders";

function hexToVec4(hex: string): [number, number, number, number] {
  const h = hex.replace("#", "");
  if (h.length === 6) {
    return [
      parseInt(h.slice(0, 2), 16) / 255,
      parseInt(h.slice(2, 4), 16) / 255,
      parseInt(h.slice(4, 6), 16) / 255,
      1,
    ];
  }
  if (h.length === 8) {
    return [
      parseInt(h.slice(0, 2), 16) / 255,
      parseInt(h.slice(2, 4), 16) / 255,
      parseInt(h.slice(4, 6), 16) / 255,
      parseInt(h.slice(6, 8), 16) / 255,
    ];
  }
  return [0, 0, 0, 1];
}

interface BalatroCanvasProps {
  spinRotation?: number;
  spinSpeed?: number;
  contrast?: number;
  lighting?: number;
  spinAmount?: number;
  pixelFilter?: number;
  spinEase?: number;
  isRotate?: boolean;
  color1?: string;
  color2?: string;
  color3?: string;
  enableMouseInteraction?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

export default function BalatroCanvas({
  spinRotation = -2,
  spinSpeed = 7,
  contrast = 3.5,
  lighting = 0.4,
  spinAmount = 0.25,
  pixelFilter = 745,
  spinEase = 1,
  isRotate = false,
  color1 = "#DE443B",
  color2 = "#006BB4",
  color3 = "#162325",
  enableMouseInteraction = false,
  className,
  style,
}: BalatroCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const container = containerRef.current;

    const renderer = new Renderer({ alpha: true, antialias: true });
    const gl = renderer.gl;
    gl.clearColor(0, 0, 0, 1);

    const geometry = new Triangle(gl);
    const program = new Program(gl, {
      vertex: UV_VERTEX_SHADER,
      fragment: BALATRO_FRAGMENT_SHADER,
      uniforms: {
        iTime: { value: 0 },
        iResolution: {
          value: [gl.canvas.width, gl.canvas.height, gl.canvas.width / Math.max(1, gl.canvas.height)] as [number, number, number],
        },
        uSpinRotation: { value: spinRotation },
        uSpinSpeed: { value: spinSpeed },
        uOffset: { value: [0, 0] as [number, number] },
        uColor1: { value: hexToVec4(color1) },
        uColor2: { value: hexToVec4(color2) },
        uColor3: { value: hexToVec4(color3) },
        uContrast: { value: contrast },
        uLighting: { value: lighting },
        uSpinAmount: { value: spinAmount },
        uPixelFilter: { value: pixelFilter },
        uSpinEase: { value: spinEase },
        uIsRotate: { value: isRotate },
        uMouse: { value: [0.5, 0.5] as [number, number] },
      },
    });

    const mesh = new Mesh(gl, { geometry, program });
    gl.canvas.style.width = "100%";
    gl.canvas.style.height = "100%";
    container.appendChild(gl.canvas);

    function resize() {
      renderer.setSize(container.offsetWidth, container.offsetHeight);
      const res = program.uniforms.iResolution.value as [number, number, number];
      res[0] = gl.canvas.width;
      res[1] = gl.canvas.height;
      res[2] = gl.canvas.width / Math.max(1, gl.canvas.height);
    }

    function handleMouseMove(e: MouseEvent) {
      const rect = gl.canvas.getBoundingClientRect();
      const mouse = program.uniforms.uMouse.value as [number, number];
      mouse[0] = (e.clientX - rect.left) / rect.width;
      mouse[1] = 1 - (e.clientY - rect.top) / rect.height;
    }

    window.addEventListener("resize", resize);
    resize();
    if (enableMouseInteraction) {
      gl.canvas.addEventListener("mousemove", handleMouseMove);
    }

    let animationFrameId: number;
    function update(time: number) {
      animationFrameId = requestAnimationFrame(update);
      program.uniforms.iTime.value = time * 0.001;
      renderer.render({ scene: mesh });
    }
    animationFrameId = requestAnimationFrame(update);

    return () => {
      cancelAnimationFrame(animationFrameId);
      window.removeEventListener("resize", resize);
      if (enableMouseInteraction) {
        gl.canvas.removeEventListener("mousemove", handleMouseMove);
      }
      if (gl.canvas.parentNode === container) {
        container.removeChild(gl.canvas);
      }
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [
    spinRotation,
    spinSpeed,
    contrast,
    lighting,
    spinAmount,
    pixelFilter,
    spinEase,
    isRotate,
    color1,
    color2,
    color3,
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
