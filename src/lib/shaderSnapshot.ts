import { Renderer, Program, Mesh, Triangle } from "ogl";
import {
  LINEWAVES_VERTEX_SHADER,
  LINEWAVES_FRAGMENT_SHADER,
  UV_VERTEX_SHADER,
  LIQUIDCHROME_FRAGMENT_SHADER,
  BALATRO_FRAGMENT_SHADER,
  IRIDESCENCE_VERTEX_SHADER,
  IRIDESCENCE_FRAGMENT_SHADER,
  THREADS_FRAGMENT_SHADER,
  FAULTY_TERMINAL_FRAGMENT_SHADER,
  DITHER_FRAGMENT_SHADER,
  GALAXY_FRAGMENT_SHADER,
  BEAMS_FRAGMENT_SHADER,
  GRADIENT_BLINDS_FRAGMENT_SHADER,
  RB_AURORA_VERTEX_SHADER,
  RB_AURORA_FRAGMENT_SHADER,
  SOFT_AURORA_FRAGMENT_SHADER,
} from "../components/recorder/background/shaders";
import type { ShaderConfig, ShaderKind } from "./editorScene";

function hexToVec3(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ];
}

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

export interface ShaderSnapshotOptions {
  width: number;
  height: number;
  /** Time in seconds for animated shaders. Defaults to 0. */
  time?: number;
  /** Supersample high quality exports before compositing into the video frame. */
  quality?: "low" | "medium" | "high";
}

export interface ShaderSnapshotResult {
  bitmap: ImageBitmap;
  /** True if the requested shader kind is not yet supported for export snapshots. */
  fallback: boolean;
}

// OGL's browser typings only accept HTMLCanvasElement, while its renderer also
// works with OffscreenCanvas in a dedicated worker. Keep that platform boundary
// local instead of weakening the types of the shader API itself.
function createShaderCanvas(width: number, height: number): HTMLCanvasElement {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }
  return new OffscreenCanvas(w, h) as unknown as HTMLCanvasElement;
}

/**
 * Renders the configured shader into an ImageBitmap at export resolution.
 * Supports the shader kinds used as background options. Other shader kinds
 * return a fallback transparent bitmap.
 */
export async function renderShaderToBitmap(
  config: ShaderConfig,
  options: ShaderSnapshotOptions
): Promise<ShaderSnapshotResult> {
  const { width, height, time = 0, quality = "high" } = options;
  // Render above the output resolution so fine shader detail survives the
  // 2D compositor's downsample. Keep a pixel budget so a 4K export does not
  // allocate an unnecessarily large WebGL surface for every frame.
  const requestedScale = quality === "high" ? 2 : quality === "medium" ? 1.25 : 1;
  const maxShaderPixels = quality === "high" ? 24_000_000 : 16_000_000;
  const sourcePixels = Math.max(1, width * height);
  const renderScale = Math.min(
    requestedScale,
    Math.sqrt(maxShaderPixels / sourcePixels)
  );
  const renderWidth = Math.max(1, Math.round(width * renderScale));
  const renderHeight = Math.max(1, Math.round(height * renderScale));

  switch (config.kind) {
    case "linewaves": {
      const bitmap = await renderLineWaves(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    case "liquidchrome": {
      const bitmap = await renderLiquidChrome(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    case "balatro": {
      const bitmap = await renderBalatro(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    case "dotfield": {
      const bitmap = await renderDotField(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    case "waves": {
      const bitmap = await renderWaves(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    case "iridescence": {
      const bitmap = await renderIridescence(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    case "threads": {
      const bitmap = await renderThreads(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    case "faultyterminal": {
      const bitmap = await renderFaultyTerminal(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    case "dither": {
      const bitmap = await renderDither(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    case "galaxy": {
      const bitmap = await renderGalaxy(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    case "beams": {
      const bitmap = await renderBeams(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    case "gradientblinds": {
      const bitmap = await renderGradientBlinds(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    case "rbAurora": {
      const bitmap = await renderRbAurora(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    case "softaurora": {
      const bitmap = await renderSoftAurora(config, renderWidth, renderHeight, time);
      return { bitmap, fallback: false };
    }
    default:
      break;
  }

  // Fallback for unsupported shader kinds: produce a transparent bitmap.
  // The export compositor will fall back to backgroundFill in this case.
  const canvas = createShaderCanvas(width, height);
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const bitmap = await createImageBitmap(canvas);
  return { bitmap, fallback: true };
}

async function renderLineWaves(
  config: ShaderConfig,
  width: number,
  height: number,
  time: number
): Promise<ImageBitmap> {
  const params = config.linewaves;

  // Create a detached canvas at the target export size.
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  const renderer = new Renderer({
    canvas,
    alpha: true,
    premultipliedAlpha: false,
  });
  const gl = renderer.gl;
  gl.clearColor(0, 0, 0, 0);
  renderer.setSize(canvas.width, canvas.height);

  const geometry = new Triangle(gl);
  const rotationRad = ((params.rotation ?? -45) * Math.PI) / 180;

  const program = new Program(gl, {
    vertex: LINEWAVES_VERTEX_SHADER,
    fragment: LINEWAVES_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: time },
      uResolution: {
        value: [canvas.width, canvas.height, canvas.width / Math.max(1, canvas.height)] as [number, number, number],
      },
      uSpeed: { value: ((params.speed ?? 50) / 100) * 0.6 },
      uInnerLines: { value: params.innerLineCount ?? 32 },
      uOuterLines: { value: params.outerLineCount ?? 36 },
      uWarpIntensity: { value: (params.warpIntensity ?? 100) / 100 },
      uRotation: { value: rotationRad },
      uEdgeFadeWidth: { value: (params.edgeFadeWidth ?? 0) / 100 },
      uColorCycleSpeed: { value: (params.colorCycleSpeed ?? 100) / 100 },
      uBrightness: { value: (params.brightness ?? 20) / 100 },
      uColor1: { value: hexToVec3(params.color1 ?? "#ffffff") },
      uColor2: { value: hexToVec3(params.color2 ?? "#ffffff") },
      uColor3: { value: hexToVec3(params.color3 ?? "#ffffff") },
      uMouse: { value: new Float32Array([0.5, 0.5]) },
      uMouseInfluence: { value: (params.mouseInfluence ?? 200) / 100 },
      uEnableMouse: { value: 0 },
    },
  });

  const mesh = new Mesh(gl, { geometry, program });
  renderer.render({ scene: mesh });

  const bitmap = await createImageBitmap(canvas);

  // Clean up the WebGL context to free GPU resources.
  gl.getExtension("WEBGL_lose_context")?.loseContext();

  return bitmap;
}

async function renderLiquidChrome(
  config: ShaderConfig,
  width: number,
  height: number,
  time: number
): Promise<ImageBitmap> {
  const params = config.liquidchrome;
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  const renderer = new Renderer({
    canvas,
    alpha: true,
    antialias: true,
  });
  const gl = renderer.gl;
  gl.clearColor(1, 1, 1, 1);
  renderer.setSize(canvas.width, canvas.height);

  const geometry = new Triangle(gl);
  const program = new Program(gl, {
    vertex: UV_VERTEX_SHADER,
    fragment: LIQUIDCHROME_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: time * ((params.speed ?? 20) / 100) * 2 },
      uResolution: {
        value: new Float32Array([
          canvas.width,
          canvas.height,
          canvas.width / Math.max(1, canvas.height),
        ]),
      },
      uBaseColor: { value: new Float32Array(hexToVec3(params.baseColor ?? "#1a1a1a")) },
      uAmplitude: { value: (params.amplitude ?? 30) / 100 },
      uFrequencyX: { value: (params.frequencyX ?? 30) / 10 },
      uFrequencyY: { value: (params.frequencyY ?? 30) / 10 },
      uMouse: { value: new Float32Array([0.5, 0.5]) },
    },
  });

  const mesh = new Mesh(gl, { geometry, program });
  renderer.render({ scene: mesh });

  const bitmap = await createImageBitmap(canvas);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return bitmap;
}

async function renderBalatro(
  config: ShaderConfig,
  width: number,
  height: number,
  time: number
): Promise<ImageBitmap> {
  const params = config.balatro;
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  const renderer = new Renderer({
    canvas,
    alpha: true,
    antialias: true,
  });
  const gl = renderer.gl;
  gl.clearColor(0, 0, 0, 1);
  renderer.setSize(canvas.width, canvas.height);

  const geometry = new Triangle(gl);
  const program = new Program(gl, {
    vertex: UV_VERTEX_SHADER,
    fragment: BALATRO_FRAGMENT_SHADER,
    uniforms: {
      iTime: { value: time },
      iResolution: {
        value: [
          canvas.width,
          canvas.height,
          canvas.width / Math.max(1, canvas.height),
        ] as [number, number, number],
      },
      uSpinRotation: { value: (params.spinRotation ?? -20) / 10 },
      uSpinSpeed: { value: (params.spinSpeed ?? 70) / 10 },
      uOffset: { value: [0, 0] as [number, number] },
      uColor1: { value: hexToVec4(params.color1 ?? "#DE443B") },
      uColor2: { value: hexToVec4(params.color2 ?? "#006BB4") },
      uColor3: { value: hexToVec4(params.color3 ?? "#162325") },
      uContrast: { value: (params.contrast ?? 35) / 10 },
      uLighting: { value: (params.lighting ?? 40) / 100 },
      uSpinAmount: { value: (params.spinAmount ?? 25) / 100 },
      uPixelFilter: { value: ((params.pixelFilter ?? 75) / 100) * 1000 },
      uSpinEase: { value: (params.spinEase ?? 10) / 10 },
      uIsRotate: { value: params.isRotate ?? false },
      uMouse: { value: [0.5, 0.5] as [number, number] },
    },
  });

  const mesh = new Mesh(gl, { geometry, program });
  renderer.render({ scene: mesh });

  const bitmap = await createImageBitmap(canvas);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return bitmap;
}

async function renderDotField(
  config: ShaderConfig,
  width: number,
  height: number,
  _time: number
): Promise<ImageBitmap> {
  const params = config.dotfield;
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const w = canvas.width;
  const h = canvas.height;
  const dotRadius = 0.5 + ((params.dotRadius ?? 15) / 100) * 7.5;
  const dotSpacing = 4 + ((params.dotSpacing ?? 20) / 100) * 36;
  const waveAmplitude = ((params.waveAmplitude ?? 20) / 100) * 20;

  const step = dotRadius + dotSpacing;
  const cols = Math.floor(w / step);
  const rows = Math.floor(h / step);
  const padX = (w % step) / 2;
  const padY = (h % step) / 2;
  const rad = dotRadius / 2;
  const t = 0;

  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, params.gradientFrom ?? "rgba(168, 85, 247, 0.35)");
  grad.addColorStop(1, params.gradientTo ?? "rgba(180, 151, 207, 0.25)");
  ctx.fillStyle = grad;
  ctx.beginPath();

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const ax = padX + col * step + step / 2;
      const ay = padY + row * step + step / 2;
      let drawX = ax;
      let drawY = ay;
      if (waveAmplitude > 0) {
        drawY += Math.sin(ax * 0.03 + t) * waveAmplitude;
        drawX += Math.cos(ay * 0.03 + t * 0.7) * waveAmplitude * 0.5;
      }
      ctx.moveTo(drawX + rad, drawY);
      ctx.arc(drawX, drawY, rad, 0, Math.PI * 2);
    }
  }

  ctx.fill();
  return createImageBitmap(canvas);
}

class Grad {
  constructor(public x: number, public y: number, public z: number) {}
  dot2(x: number, y: number) {
    return this.x * x + this.y * y;
  }
}

class Noise {
  private grad3: Grad[];
  private p: number[];
  private perm: number[];
  private gradP: Grad[];

  constructor(seed = 0) {
    this.grad3 = [
      new Grad(1, 1, 0), new Grad(-1, 1, 0), new Grad(1, -1, 0), new Grad(-1, -1, 0),
      new Grad(1, 0, 1), new Grad(-1, 0, 1), new Grad(1, 0, -1), new Grad(-1, 0, -1),
      new Grad(0, 1, 1), new Grad(0, -1, 1), new Grad(0, 1, -1), new Grad(0, -1, -1),
    ];
    this.p = [
      151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225, 140, 36, 103, 30, 69, 142, 8, 99, 37, 240,
      21, 10, 23, 190, 6, 148, 247, 120, 234, 75, 0, 26, 197, 62, 94, 252, 219, 203, 117, 35, 11, 32, 57, 177, 33, 88,
      237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175, 74, 165, 71, 134, 139, 48, 27, 166, 77, 146, 158, 231, 83,
      111, 229, 122, 60, 211, 133, 230, 220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54, 65, 25, 63, 161, 1, 216,
      80, 73, 209, 76, 132, 187, 208, 89, 18, 169, 200, 196, 135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173, 186,
      3, 64, 52, 217, 226, 250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212, 207, 206, 59, 227, 47, 16, 58,
      17, 182, 189, 28, 42, 223, 183, 170, 213, 119, 248, 152, 2, 44, 154, 163, 70, 221, 153, 101, 155, 167, 43, 172, 9,
      129, 22, 39, 253, 19, 98, 108, 110, 79, 113, 224, 232, 178, 185, 112, 104, 218, 246, 97, 228, 251, 34, 242, 193,
      238, 210, 144, 12, 191, 179, 162, 241, 81, 51, 145, 235, 249, 14, 239, 107, 49, 192, 214, 31, 181, 199, 106, 157,
      184, 84, 204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205, 93, 222, 114, 67, 29, 24, 72, 243, 141, 128,
      195, 78, 66, 215, 61, 156, 180,
    ];
    this.perm = new Array(512);
    this.gradP = new Array(512);
    this.seed(seed);
  }

  seed(seed: number) {
    if (seed > 0 && seed < 1) seed *= 65536;
    seed = Math.floor(seed);
    if (seed < 256) seed |= seed << 8;
    for (let i = 0; i < 256; i++) {
      const v =
        i & 1 ? this.p[i] ^ (seed & 255) : this.p[i] ^ ((seed >> 8) & 255);
      this.perm[i] = this.perm[i + 256] = v;
      this.gradP[i] = this.gradP[i + 256] = this.grad3[v % 12];
    }
  }

  fade(t: number) {
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  lerp(a: number, b: number, t: number) {
    return (1 - t) * a + t * b;
  }

  perlin2(x: number, y: number) {
    let X = Math.floor(x);
    let Y = Math.floor(y);
    x -= X;
    y -= Y;
    X &= 255;
    Y &= 255;
    const n00 = this.gradP[X + this.perm[Y]].dot2(x, y);
    const n01 = this.gradP[X + this.perm[Y + 1]].dot2(x, y - 1);
    const n10 = this.gradP[X + 1 + this.perm[Y]].dot2(x - 1, y);
    const n11 = this.gradP[X + 1 + this.perm[Y + 1]].dot2(x - 1, y - 1);
    const u = this.fade(x);
    return this.lerp(
      this.lerp(n00, n10, u),
      this.lerp(n01, n11, u),
      this.fade(y)
    );
  }
}

async function renderWaves(
  config: ShaderConfig,
  width: number,
  height: number,
  _time: number
): Promise<ImageBitmap> {
  const params = config.waves;
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext("2d")!;

  const w = canvas.width;
  const h = canvas.height;
  const lineColor = params.lineColor ?? "#000000";
  const backgroundColor = params.backgroundColor ?? "transparent";
  const waveSpeedX = ((params.waveSpeedX ?? 25) / 100) * 0.05;
  const waveSpeedY = ((params.waveSpeedY ?? 10) / 100) * 0.05;
  const waveAmpX = params.waveAmpX ?? 32;
  const waveAmpY = params.waveAmpY ?? 16;
  const xGap = 8 + ((params.xGap ?? 10) / 100) * 80;
  const yGap = 8 + ((params.yGap ?? 32) / 100) * 80;

  ctx.fillStyle = backgroundColor;
  ctx.fillRect(0, 0, w, h);

  const noise = new Noise(0);
  const lines: { x: number; y: number; wave: { x: number; y: number } }[][] = [];
  const oWidth = w + 200;
  const oHeight = h + 30;
  const totalLines = Math.ceil(oWidth / xGap);
  const totalPoints = Math.ceil(oHeight / yGap);
  const xStart = (w - xGap * totalLines) / 2;
  const yStart = (h - yGap * totalPoints) / 2;

  for (let i = 0; i <= totalLines; i++) {
    const pts: { x: number; y: number; wave: { x: number; y: number } }[] = [];
    for (let j = 0; j <= totalPoints; j++) {
      pts.push({ x: xStart + xGap * i, y: yStart + yGap * j, wave: { x: 0, y: 0 } });
    }
    lines.push(pts);
  }

  for (const pts of lines) {
    for (const p of pts) {
      const move =
        noise.perlin2(
          (p.x + waveSpeedX) * 0.002,
          (p.y + waveSpeedY) * 0.0015
        ) * 12;
      p.wave.x = Math.cos(move) * waveAmpX;
      p.wave.y = Math.sin(move) * waveAmpY;
    }
  }

  ctx.beginPath();
  ctx.strokeStyle = lineColor;
  for (const points of lines) {
    const p0 = points[0];
    ctx.moveTo(p0.x + p0.wave.x, p0.y + p0.wave.y);
    for (let idx = 0; idx < points.length; idx++) {
      const p = points[idx];
      ctx.lineTo(p.x + p.wave.x, p.y + p.wave.y);
    }
  }
  ctx.stroke();

  return createImageBitmap(canvas);
}

async function renderIridescence(
  config: ShaderConfig,
  width: number,
  height: number,
  time: number
): Promise<ImageBitmap> {
  const params = config.iridescence;
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  const renderer = new Renderer({ canvas });
  const gl = renderer.gl;
  gl.clearColor(1, 1, 1, 1);
  renderer.setSize(canvas.width, canvas.height);

  const geometry = new Triangle(gl);
  const program = new Program(gl, {
    vertex: IRIDESCENCE_VERTEX_SHADER,
    fragment: IRIDESCENCE_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: time },
      uColor: { value: hexToVec3(params.color ?? "#7c3aed") },
      uResolution: {
        value: [canvas.width, canvas.height, canvas.width / Math.max(1, canvas.height)] as [number, number, number],
      },
      uMouse: { value: new Float32Array([0.5, 0.5]) },
      uAmplitude: { value: (params.amplitude ?? 10) / 100 },
      uSpeed: { value: (params.speed ?? 50) / 100 },
    },
  });

  const mesh = new Mesh(gl, { geometry, program });
  renderer.render({ scene: mesh });
  const bitmap = await createImageBitmap(canvas);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return bitmap;
}

async function renderThreads(
  config: ShaderConfig,
  width: number,
  height: number,
  time: number
): Promise<ImageBitmap> {
  const params = config.threads;
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  const renderer = new Renderer({ canvas, alpha: true });
  const gl = renderer.gl;
  gl.clearColor(0, 0, 0, 0);
  renderer.setSize(canvas.width, canvas.height);

  const geometry = new Triangle(gl);
  const program = new Program(gl, {
    vertex: UV_VERTEX_SHADER,
    fragment: THREADS_FRAGMENT_SHADER,
    uniforms: {
      iTime: { value: time },
      iResolution: {
        value: [canvas.width, canvas.height, canvas.width / Math.max(1, canvas.height)] as [number, number, number],
      },
      uColor: { value: hexToVec3(params.color ?? "#a855f7") },
      uAmplitude: { value: (params.amplitude ?? 50) / 100 },
      uDistance: { value: (params.distance ?? 50) / 100 },
      uMouse: { value: new Float32Array([0.5, 0.5]) },
    },
  });

  const mesh = new Mesh(gl, { geometry, program });
  renderer.render({ scene: mesh });
  const bitmap = await createImageBitmap(canvas);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return bitmap;
}

async function renderFaultyTerminal(
  config: ShaderConfig,
  width: number,
  height: number,
  time: number
): Promise<ImageBitmap> {
  const params = config.faultyterminal;
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  const renderer = new Renderer({ canvas });
  const gl = renderer.gl;
  gl.clearColor(0, 0, 0, 1);
  renderer.setSize(canvas.width, canvas.height);

  const geometry = new Triangle(gl);
  const program = new Program(gl, {
    vertex: UV_VERTEX_SHADER,
    fragment: FAULTY_TERMINAL_FRAGMENT_SHADER,
    uniforms: {
      iTime: { value: time * ((params.timeScale ?? 30) / 100) },
      iResolution: {
        value: [canvas.width, canvas.height, canvas.width / Math.max(1, canvas.height)] as [number, number, number],
      },
      uScale: { value: (params.scale ?? 50) / 50 },
      uGridMul: { value: new Float32Array([2, 1]) },
      uDigitSize: { value: 0.5 + ((params.digitSize ?? 50) / 100) * 2.0 },
      uScanlineIntensity: { value: (params.scanlineIntensity ?? 30) / 100 },
      uGlitchAmount: { value: (params.glitchAmount ?? 50) / 50 },
      uFlickerAmount: { value: (params.flickerAmount ?? 50) / 50 },
      uNoiseAmp: { value: (params.noiseAmp ?? 0) / 100 },
      uChromaticAberration: { value: (params.chromaticAberration ?? 0) / 10 },
      uDither: { value: (params.dither ?? 0) / 100 },
      uCurvature: { value: (params.curvature ?? 20) / 100 },
      uTint: { value: hexToVec3(params.tint ?? "#00ff41") },
      uMouse: { value: new Float32Array([0.5, 0.5]) },
      uMouseStrength: { value: 0.2 },
      uUseMouse: { value: 0 },
      uBrightness: { value: (params.brightness ?? 100) / 100 },
    },
  });

  const mesh = new Mesh(gl, { geometry, program });
  renderer.render({ scene: mesh });
  const bitmap = await createImageBitmap(canvas);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return bitmap;
}

async function renderDither(
  config: ShaderConfig,
  width: number,
  height: number,
  time: number
): Promise<ImageBitmap> {
  const params = config.dither;
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  const renderer = new Renderer({ canvas });
  const gl = renderer.gl;
  gl.clearColor(0, 0, 0, 1);
  renderer.setSize(canvas.width, canvas.height);

  const geometry = new Triangle(gl);
  const program = new Program(gl, {
    vertex: UV_VERTEX_SHADER,
    fragment: DITHER_FRAGMENT_SHADER,
    uniforms: {
      uResolution: { value: [canvas.width, canvas.height] as [number, number] },
      uTime: { value: time },
      uWaveSpeed: { value: (params.waveSpeed ?? 5) / 100 },
      uWaveFrequency: { value: (params.waveFrequency ?? 30) / 10 },
      uWaveAmplitude: { value: (params.waveAmplitude ?? 30) / 100 },
      uWaveColor: { value: hexToVec3(params.waveColor ?? "#8b5cf6") },
      uColorNum: { value: Math.max(2, params.colorNum ?? 4) },
      uPixelSize: { value: Math.max(0.5, ((params.pixelSize ?? 10) / 100) * 5) },
    },
  });

  const mesh = new Mesh(gl, { geometry, program });
  renderer.render({ scene: mesh });
  const bitmap = await createImageBitmap(canvas);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return bitmap;
}

async function renderGalaxy(
  config: ShaderConfig,
  width: number,
  height: number,
  time: number
): Promise<ImageBitmap> {
  const params = config.galaxy;
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  const renderer = new Renderer({ canvas, alpha: params.transparent ?? true });
  const gl = renderer.gl;
  if (params.transparent ?? true) {
    gl.clearColor(0, 0, 0, 0);
  } else {
    gl.clearColor(0, 0, 0, 1);
  }
  renderer.setSize(canvas.width, canvas.height);

  const geometry = new Triangle(gl);
  const program = new Program(gl, {
    vertex: UV_VERTEX_SHADER,
    fragment: GALAXY_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: time },
      uResolution: {
        value: [canvas.width, canvas.height, canvas.width / Math.max(1, canvas.height)] as [number, number, number],
      },
      uFocal: { value: new Float32Array([0.5, 0.5]) },
      uRotation: { value: new Float32Array([1.0, 0.0]) },
      uStarSpeed: { value: (time * ((params.starSpeed ?? 50) / 100)) / 10 },
      uDensity: { value: (params.density ?? 50) / 50 },
      uHueShift: { value: params.hueShift ?? 140 },
      uSpeed: { value: (params.speed ?? 50) / 50 },
      uMouse: { value: new Float32Array([0.5, 0.5]) },
      uGlowIntensity: { value: (params.glowIntensity ?? 30) / 100 },
      uSaturation: { value: (params.saturation ?? 0) / 100 },
      uMouseRepulsion: { value: false },
      uTwinkleIntensity: { value: (params.twinkleIntensity ?? 30) / 100 },
      uRotationSpeed: { value: (params.rotationSpeed ?? 10) / 1000 },
      uRepulsionStrength: { value: (params.repulsionStrength ?? 20) / 10 },
      uMouseActiveFactor: { value: 0 },
      uAutoCenterRepulsion: { value: 0 },
      uTransparent: { value: params.transparent ?? true },
    },
  });

  const mesh = new Mesh(gl, { geometry, program });
  renderer.render({ scene: mesh });
  const bitmap = await createImageBitmap(canvas);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return bitmap;
}

async function renderBeams(
  config: ShaderConfig,
  width: number,
  height: number,
  time: number
): Promise<ImageBitmap> {
  const params = config.beams;
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  const renderer = new Renderer({ canvas, alpha: true });
  const gl = renderer.gl;
  gl.clearColor(0, 0, 0, 0);
  renderer.setSize(canvas.width, canvas.height);

  const geometry = new Triangle(gl);
  const program = new Program(gl, {
    vertex: UV_VERTEX_SHADER,
    fragment: BEAMS_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: time },
      uResolution: { value: [canvas.width, canvas.height] as [number, number] },
      uLightColor: { value: hexToVec3(params.lightColor ?? "#ffffff") },
      uSpeed: { value: (params.speed ?? 20) / 10 },
      uNoiseIntensity: { value: (params.noiseIntensity ?? 50) / 30 },
      uScale: { value: (params.scale ?? 20) / 100 },
      uBeamCount: { value: Math.max(1, Math.round(params.beamNumber ?? 12)) },
      uBeamWidth: { value: (params.beamWidth ?? 20) / 10 },
    },
  });

  const mesh = new Mesh(gl, { geometry, program });
  renderer.render({ scene: mesh });
  const bitmap = await createImageBitmap(canvas);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return bitmap;
}

function prepStops(stops: string[] | undefined): { arr: [number, number, number][]; count: number } {
  const MAX_COLORS = 8;
  const base = (stops && stops.length ? stops : ["#FF9FFC", "#5227FF"]).slice(0, MAX_COLORS);
  if (base.length === 1) base.push(base[0]);
  while (base.length < MAX_COLORS) base.push(base[base.length - 1]);
  const arr = base.map(hexToVec3);
  const count = Math.max(2, Math.min(MAX_COLORS, stops?.length ?? 2));
  return { arr, count };
}

async function renderGradientBlinds(
  config: ShaderConfig,
  width: number,
  height: number,
  time: number
): Promise<ImageBitmap> {
  const params = config.gradientblinds;
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  const renderer = new Renderer({ canvas, alpha: true, antialias: true });
  const gl = renderer.gl;
  gl.clearColor(0, 0, 0, 0);
  renderer.setSize(canvas.width, canvas.height);

  const { arr: colorArr, count: colorCount } = prepStops(params.gradientColors);
  const geometry = new Triangle(gl);
  const program = new Program(gl, {
    vertex: UV_VERTEX_SHADER,
    fragment: GRADIENT_BLINDS_FRAGMENT_SHADER,
    uniforms: {
      iResolution: { value: [canvas.width, canvas.height, 1] as [number, number, number] },
      iMouse: { value: [canvas.width / 2, canvas.height / 2] as [number, number] },
      iTime: { value: time },
      uAngle: { value: ((params.angle ?? 0) * Math.PI) / 180 },
      uNoise: { value: (params.noise ?? 30) / 100 },
      uBlindCount: { value: Math.max(1, params.blindCount ?? 16) },
      uSpotlightRadius: { value: (params.spotlightRadius ?? 50) / 100 },
      uSpotlightSoftness: { value: (params.spotlightSoftness ?? 50) / 50 },
      uSpotlightOpacity: { value: (params.spotlightOpacity ?? 80) / 100 },
      uMirror: { value: params.mirrorGradient ? 1 : 0 },
      uDistort: { value: (params.distortAmount ?? 0) / 100 },
      uShineFlip: { value: params.shineDirection === "right" ? 1 : 0 },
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

  const mesh = new Mesh(gl, { geometry, program });
  renderer.render({ scene: mesh });
  const bitmap = await createImageBitmap(canvas);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return bitmap;
}

async function renderRbAurora(
  config: ShaderConfig,
  width: number,
  height: number,
  time: number
): Promise<ImageBitmap> {
  const params = config.rbAurora;
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  const renderer = new Renderer({ canvas, alpha: true, antialias: true });
  const gl = renderer.gl;
  gl.clearColor(0, 0, 0, 0);
  renderer.setSize(canvas.width, canvas.height);

  const geometry = new Triangle(gl);
  const colorStopsArray = (params.colorStops ?? ["#5227FF", "#7cff67", "#5227FF"]).map(hexToVec3);
  const program = new Program(gl, {
    vertex: RB_AURORA_VERTEX_SHADER,
    fragment: RB_AURORA_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: time * ((params.speed ?? 50) / 50) * 0.1 },
      uAmplitude: { value: (params.amplitude ?? 50) / 50 },
      uColorStops: { value: colorStopsArray },
      uResolution: { value: [canvas.width, canvas.height] as [number, number] },
      uBlend: { value: (params.blend ?? 50) / 100 },
    },
  });

  const mesh = new Mesh(gl, { geometry, program });
  renderer.render({ scene: mesh });
  const bitmap = await createImageBitmap(canvas);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return bitmap;
}

async function renderSoftAurora(
  config: ShaderConfig,
  width: number,
  height: number,
  time: number
): Promise<ImageBitmap> {
  const params = config.softaurora;
  const canvas = createShaderCanvas(width, height);
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  const renderer = new Renderer({ canvas, alpha: true });
  const gl = renderer.gl;
  gl.clearColor(0, 0, 0, 0);
  renderer.setSize(canvas.width, canvas.height);

  const geometry = new Triangle(gl);
  const program = new Program(gl, {
    vertex: UV_VERTEX_SHADER,
    fragment: SOFT_AURORA_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: time },
      uResolution: {
        value: [canvas.width, canvas.height, canvas.width / Math.max(1, canvas.height)] as [number, number, number],
      },
      uSpeed: { value: (params.speed ?? 60) / 100 },
      uScale: { value: ((params.scale ?? 50) / 100) * 3 },
      uBrightness: { value: (params.brightness ?? 80) / 100 },
      uColor1: { value: hexToVec3(params.color1 ?? "#f7f7f7") },
      uColor2: { value: hexToVec3(params.color2 ?? "#e100ff") },
      uNoiseFreq: { value: (params.noiseFrequency ?? 25) / 10 },
      uNoiseAmp: { value: (params.noiseAmplitude ?? 50) / 50 },
      uBandHeight: { value: (params.bandHeight ?? 50) / 100 },
      uBandSpread: { value: (params.bandSpread ?? 50) / 50 },
      uOctaveDecay: { value: (params.octaveDecay ?? 10) / 100 },
      uLayerOffset: { value: (params.layerOffset ?? 0) / 100 },
      uColorSpeed: { value: (params.colorSpeed ?? 50) / 50 },
      uMouse: { value: new Float32Array([0.5, 0.5]) },
      uMouseInfluence: { value: 0.25 },
      uEnableMouse: { value: false },
    },
  });

  const mesh = new Mesh(gl, { geometry, program });
  renderer.render({ scene: mesh });
  const bitmap = await createImageBitmap(canvas);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return bitmap;
}
