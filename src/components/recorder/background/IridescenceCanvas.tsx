import { Renderer, Program, Mesh, Triangle } from "ogl";
import { useEffect, useRef } from "react";
import { IRIDESCENCE_VERTEX_SHADER, IRIDESCENCE_FRAGMENT_SHADER } from "./shaders";

function hexToVec3(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ];
}

interface IridescenceCanvasProps {
  color?: string;
  speed?: number;
  amplitude?: number;
  enableMouseInteraction?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

export default function IridescenceCanvas({
  color = "#7c3aed",
  speed = 0.5,
  amplitude = 0.1,
  enableMouseInteraction = false,
  className,
  style,
}: IridescenceCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const container = containerRef.current;

    const renderer = new Renderer();
    const gl = renderer.gl;
    gl.clearColor(1, 1, 1, 1);

    let program: Program | null = null;
    const mousePos = { x: 0.5, y: 0.5 };

    function resize() {
      renderer.setSize(container.offsetWidth, container.offsetHeight);
      if (program) {
        const res = program.uniforms.uResolution.value as [number, number, number];
        res[0] = gl.canvas.width;
        res[1] = gl.canvas.height;
        res[2] = gl.canvas.width / Math.max(1, gl.canvas.height);
      }
    }

    window.addEventListener("resize", resize);
    resize();

    const geometry = new Triangle(gl);
    program = new Program(gl, {
      vertex: IRIDESCENCE_VERTEX_SHADER,
      fragment: IRIDESCENCE_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: hexToVec3(color) },
        uResolution: {
          value: [gl.canvas.width, gl.canvas.height, gl.canvas.width / Math.max(1, gl.canvas.height)] as [number, number, number],
        },
        uMouse: { value: new Float32Array([0.5, 0.5]) },
        uAmplitude: { value: amplitude },
        uSpeed: { value: speed },
      },
    });

    const mesh = new Mesh(gl, { geometry, program });
    gl.canvas.style.width = "100%";
    gl.canvas.style.height = "100%";
    container.appendChild(gl.canvas);

    let animationFrameId: number;
    function update(time: number) {
      animationFrameId = requestAnimationFrame(update);
      program.uniforms.uTime.value = time * 0.001;
      renderer.render({ scene: mesh });
    }
    animationFrameId = requestAnimationFrame(update);

    function handleMouseMove(e: MouseEvent) {
      const rect = gl.canvas.getBoundingClientRect();
      mousePos.x = (e.clientX - rect.left) / rect.width;
      mousePos.y = 1 - (e.clientY - rect.top) / rect.height;
      const mouse = program.uniforms.uMouse.value as Float32Array;
      mouse[0] = mousePos.x;
      mouse[1] = mousePos.y;
    }

    if (enableMouseInteraction) {
      gl.canvas.addEventListener("mousemove", handleMouseMove);
    }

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
  }, [color, speed, amplitude, enableMouseInteraction]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ width: "100%", height: "100%", ...style }}
    />
  );
}
