/**
 * WebGL2 crop + scale renderer for the recording bridge.
 *
 * Uploads the raw source frame to a texture once per frame and composites it
 * onto the output canvas through a fullscreen quad. The fragment shader also
 * renders the spotlight halo and the cinematic-pan grid guides in the same
 * pass, so the whole frame costs a single `drawArrays` call.
 *
 * Falls back to a Canvas2D path elsewhere if WebGL2 is unavailable.
 */

/** Pixel-space source crop plus the overlays that should be composited. */
export interface ZoomWebGLDrawOptions {
  /** The raw screen-capture frame to read pixels from. */
  source: HTMLCanvasElement;
  /** Crop rect expressed in source pixels: origin + width/height. */
  crop: { x: number; y: number; w: number; h: number };
  /** Output canvas dimensions in device pixels. */
  outputWidth: number;
  outputHeight: number;
  /** Spotlight halo to draw on top of the cropped frame, or null. */
  spotlight?: { cursorX: number; cursorY: number; radius: number; dim: number } | null;
  /** Grid-guide overlay for cinematic-pan, or null. */
  grid?: { opacity: number; cellsX: number; cellsY: number } | null;
}

const VERTEX_SHADER = `
attribute vec2 aPosition;
attribute vec2 aUv;
uniform vec4 uCrop;
uniform vec2 uSourceSize;
varying vec2 vUv;
varying vec2 vPos;
void main() {
  vPos = vec2(aUv.x * uCrop.z + uCrop.x, aUv.y * uCrop.w + uCrop.y);
  vUv = vec2(vPos.x / uSourceSize.x, 1.0 - vPos.y / uSourceSize.y);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision mediump float;
varying vec2 vUv;
varying vec2 vPos;
uniform sampler2D uTexture;
uniform float uSpotActive;
uniform vec2 uCursor;
uniform float uInnerRadius;
uniform float uOuterRadius;
uniform float uSpotDim;
uniform float uGridActive;
uniform float uGridOpacity;
uniform vec2 uGridCells;
void main() {
  vec4 color = texture2D(uTexture, vUv);
  if (uSpotActive > 0.5) {
    float d = distance(vPos, uCursor);
    float spot = uSpotDim * smoothstep(uInnerRadius, uOuterRadius, d);
    color.rgb *= (1.0 - spot);
  }
  if (uGridActive > 0.5) {
    vec2 f = fract(vUv * uGridCells);
    float line = max(smoothstep(0.96, 1.0, f.x), smoothstep(0.96, 1.0, f.y));
    color.rgb = mix(color.rgb, vec3(1.0, 1.0, 1.0), line * uGridOpacity);
  }
  gl_FragColor = color;
}
`;

/** Fullscreen triangle strip: two triangles covering -1..1. */
const QUAD_POSITIONS = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
const QUAD_UVS = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);

export class ZoomWebGLRenderer {
  private outputCanvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private positionBuffer: WebGLBuffer | null = null;
  private uvBuffer: WebGLBuffer | null = null;
  private texture: WebGLTexture | null = null;

  private aPosition = -1;
  private aUv = -1;
  private uCrop: WebGLUniformLocation | null = null;
  private uSourceSize: WebGLUniformLocation | null = null;
  private uTexture: WebGLUniformLocation | null = null;
  private uSpotActive: WebGLUniformLocation | null = null;
  private uCursor: WebGLUniformLocation | null = null;
  private uInnerRadius: WebGLUniformLocation | null = null;
  private uOuterRadius: WebGLUniformLocation | null = null;
  private uSpotDim: WebGLUniformLocation | null = null;
  private uGridActive: WebGLUniformLocation | null = null;
  private uGridOpacity: WebGLUniformLocation | null = null;
  private uGridCells: WebGLUniformLocation | null = null;

  constructor(outputCanvas: HTMLCanvasElement) {
    this.outputCanvas = outputCanvas;
  }

  /** Whether a WebGL2 context can be created in this environment. */
  static isSupported(): boolean {
    if (typeof document === "undefined") return false;
    try {
      const probe = document.createElement("canvas");
      return probe.getContext("webgl2") !== null;
    } catch {
      return false;
    }
  }

  /** Compiles shaders and allocates buffers. Returns false on failure. */
  init(): boolean {
    if (this.gl) return true;
    const gl = this.outputCanvas.getContext("webgl2");
    if (!gl) return false;
    this.gl = gl;

    const program = this.buildProgram(gl);
    if (!program) {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      return false;
    }
    this.program = program;
    gl.useProgram(program);

    this.positionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, QUAD_POSITIONS, gl.STATIC_DRAW);

    this.uvBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, QUAD_UVS, gl.STATIC_DRAW);

    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.aPosition = gl.getAttribLocation(program, "aPosition");
    this.aUv = gl.getAttribLocation(program, "aUv");
    this.uCrop = gl.getUniformLocation(program, "uCrop");
    this.uSourceSize = gl.getUniformLocation(program, "uSourceSize");
    this.uTexture = gl.getUniformLocation(program, "uTexture");
    this.uSpotActive = gl.getUniformLocation(program, "uSpotActive");
    this.uCursor = gl.getUniformLocation(program, "uCursor");
    this.uInnerRadius = gl.getUniformLocation(program, "uInnerRadius");
    this.uOuterRadius = gl.getUniformLocation(program, "uOuterRadius");
    this.uSpotDim = gl.getUniformLocation(program, "uSpotDim");
    this.uGridActive = gl.getUniformLocation(program, "uGridActive");
    this.uGridOpacity = gl.getUniformLocation(program, "uGridOpacity");
    this.uGridCells = gl.getUniformLocation(program, "uGridCells");
    return true;
  }

  /** Renders one composited frame from the source canvas. */
  draw(options: ZoomWebGLDrawOptions): void {
    const gl = this.gl;
    if (!gl || !this.program) return;
    const { source, crop, outputWidth, outputHeight, spotlight, grid } = options;
    if (source.width === 0 || source.height === 0) return;

    gl.viewport(0, 0, outputWidth, outputHeight);
    gl.useProgram(this.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

    gl.uniform4f(this.uCrop, crop.x, crop.y, crop.w, crop.h);
    gl.uniform2f(this.uSourceSize, source.width, source.height);
    gl.uniform1i(this.uTexture, 0);

    const spot = spotlight;
    gl.uniform1f(this.uSpotActive, spot ? 1 : 0);
    if (spot) {
      gl.uniform2f(this.uCursor, spot.cursorX, spot.cursorY);
      gl.uniform1f(this.uInnerRadius, Math.max(1, spot.radius * 0.6));
      gl.uniform1f(this.uOuterRadius, Math.max(spot.radius, spot.radius * 0.6 + 1));
      gl.uniform1f(this.uSpotDim, spot.dim);
    }

    const gridState = grid;
    gl.uniform1f(this.uGridActive, gridState ? 1 : 0);
    if (gridState) {
      gl.uniform1f(this.uGridOpacity, gridState.opacity);
      gl.uniform2f(this.uGridCells, gridState.cellsX, gridState.cellsY);
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    gl.enableVertexAttribArray(this.aPosition);
    gl.vertexAttribPointer(this.aPosition, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer);
    gl.enableVertexAttribArray(this.aUv);
    gl.vertexAttribPointer(this.aUv, 2, gl.FLOAT, false, 0, 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  /** Frees all GPU resources and lets go of the context. */
  dispose(): void {
    if (!this.gl) return;
    const gl = this.gl;
    if (this.texture) gl.deleteTexture(this.texture);
    if (this.positionBuffer) gl.deleteBuffer(this.positionBuffer);
    if (this.uvBuffer) gl.deleteBuffer(this.uvBuffer);
    if (this.program) gl.deleteProgram(this.program);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.gl = null;
    this.program = null;
    this.texture = null;
    this.positionBuffer = null;
    this.uvBuffer = null;
  }

  private buildProgram(gl: WebGL2RenderingContext): WebGLProgram | null {
    const vertex = this.compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    if (!vertex) return null;
    const fragment = this.compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!fragment) return null;
    const program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn("[ZoomEngine] WebGL program link failed:", gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      return null;
    }
    return program;
  }

  private compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.warn("[ZoomEngine] WebGL shader compile failed:", gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }
}
