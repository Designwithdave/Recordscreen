export const AURORA_FRAGMENT_SHADER = `
precision highp float;
uniform float uTime;
uniform float uIntensity;
uniform float uSpeed;
uniform float uGlow;
uniform float uContrast;
uniform vec2 uResolution;
varying vec2 vUv;

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x*34.0)+1.0)*x); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy), dot(x12.zw,x12.zw)), 0.0);
  m = m*m;
  m = m*m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0*a0 + h*h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

void main() {
  vec2 uv = vUv;
  float t = uTime * uSpeed * 0.01;
  float noise1 = snoise(vec2(uv.x * 3.0 + t, uv.y * 2.0 - t * 0.5));
  float noise2 = snoise(vec2(uv.x * 5.0 - t * 0.7, uv.y * 3.0 + t * 0.3));
  float noise3 = snoise(vec2(uv.x * 8.0, uv.y * 6.0 + t * 0.4));
  float combined = noise1 * 0.5 + noise2 * 0.3 + noise3 * 0.2;
  float intensity = uIntensity * 0.02;
  float r = sin(combined * 3.0 + t * 0.5) * intensity + 0.5;
  float g_co = sin(combined * 4.0 + t * 0.8) * intensity + 0.3;
  float b = cos(combined * 3.5 + t * 0.6) * intensity + 0.5;
  float glow = uGlow * 0.01;
  vec3 color = vec3(r, g_co, b) * (1.0 + glow);
  color = (color - 0.5) * (uContrast * 0.02 + 1.0) + 0.5;
  color = clamp(color, 0.0, 1.0);
  gl_FragColor = vec4(color, 1.0);
}
`;

export const LIQUID_FRAGMENT_SHADER = `
precision highp float;
uniform float uTime;
uniform float uFluidity;
uniform float uSpeed;
uniform float uScale;
uniform vec2 uResolution;
varying vec2 vUv;

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x*34.0)+1.0)*x); }
float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy), dot(x12.zw,x12.zw)), 0.0);
  m = m*m; m = m*m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0*a0 + h*h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

void main() {
  vec2 uv = vUv;
  float t = uTime * uSpeed * 0.01;
  float scale = uScale * 0.1 + 1.0;
  float fluidity = uFluidity * 0.02;
  float n1 = snoise(vec2(uv.x * scale + t * fluidity, uv.y * scale));
  float n2 = snoise(vec2(uv.y * scale * 1.5 - t * 0.4, uv.x * scale));
  float metaball = 1.0 - length(vec2(uv.x - 0.5 + n1 * 0.3, uv.y - 0.5 + n2 * 0.3)) * 2.0;
  metaball = smoothstep(0.0, 0.5, metaball);
  vec3 color1 = vec3(0.4, 0.2, 0.8);
  vec3 color2 = vec3(0.1, 0.4, 0.9);
  vec3 color3 = vec3(0.8, 0.1, 0.5);
  vec3 color = mix(color1, color2, n1 * 0.5 + 0.5);
  color = mix(color, color3, metaball * 0.6);
  gl_FragColor = vec4(color, 1.0);
}
`;

export const WAVES_FRAGMENT_SHADER = `
precision highp float;
uniform float uTime;
uniform float uAmplitude;
uniform float uFrequency;
uniform float uSpeed;
uniform vec2 uResolution;
varying vec2 vUv;

void main() {
  vec2 uv = vUv;
  float t = uTime * uSpeed * 0.01;
  float freq = uFrequency * 0.05;
  float amp = uAmplitude * 0.01;
  float wave1 = sin(uv.x * freq * 10.0 + t) * amp;
  float wave2 = sin(uv.x * freq * 7.0 - t * 0.8) * amp * 0.7;
  float wave3 = cos(uv.x * freq * 12.0 + t * 0.6) * amp * 0.5;
  float dist = abs(uv.y - 0.5 + wave1 + wave2 + wave3);
  float alpha = 1.0 - smoothstep(0.0, 0.05, dist);
  vec3 color1 = vec3(0.2, 0.6, 1.0);
  vec3 color2 = vec3(0.1, 0.3, 0.8);
  vec3 bg = mix(color2, color1, uv.y);
  vec3 fg = mix(color1, vec3(0.4, 0.8, 1.0), alpha);
  gl_FragColor = vec4(mix(bg, fg, alpha), 1.0);
}
`;

export const NOISE_FRAGMENT_SHADER = `
precision highp float;
uniform float uTime;
uniform float uAmount;
uniform float uScale;
uniform float uOpacity;
uniform vec2 uResolution;
varying vec2 vUv;

float random(vec2 st) {
  return fract(sin(dot(st.xy, vec2(12.9898, 78.233))) * 43758.5453123);
}

void main() {
  vec2 uv = vUv;
  float t = uTime * 0.001;
  float noise = random(uv * uScale + t);
  float amount = uAmount * 0.01;
  float opacity = uOpacity * 0.01;
  vec3 color = vec3(0.05);
  color += noise * amount;
  gl_FragColor = vec4(color, opacity);
}
`;

export const GLASS_FRAGMENT_SHADER = `
precision highp float;
uniform float uTime;
uniform float uGlowStrength;
uniform float uBlur;
uniform float uBrightness;
uniform vec2 uResolution;
varying vec2 vUv;

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x*34.0)+1.0)*x); }
float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy), dot(x12.zw,x12.zw)), 0.0);
  m = m*m; m = m*m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0*a0 + h*h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

void main() {
  vec2 uv = vUv;
  float t = uTime * 0.001;
  float n = snoise(uv * 4.0 + t) * 0.5 + 0.5;
  float glow = uGlowStrength * 0.01;
  float bright = uBrightness * 0.02;
  vec3 color = vec3(0.1 + glow * n, 0.05 + glow * n * 0.5, 0.15 + glow * n * 0.3);
  color *= (1.0 + bright);
  color = clamp(color, 0.0, 1.0);
  gl_FragColor = vec4(color, 0.3);
}
`;

export const PARTICLES_VERTEX_SHADER = `
attribute vec2 aPosition;
attribute float aSize;
attribute float aOpacity;
uniform float uTime;
uniform float uSpeed;
uniform vec2 uResolution;
varying float vOpacity;
varying float vSize;

void main() {
  vec2 pos = aPosition;
  float t = uTime * uSpeed * 0.001;
  pos.x += sin(pos.y * 3.0 + t) * 0.02;
  pos.y += cos(pos.x * 3.0 + t * 1.3) * 0.02;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = aSize;
  vOpacity = aOpacity;
  vSize = aSize;
}
`;

export const PARTICLES_FRAGMENT_SHADER = `
precision highp float;
varying float vOpacity;
varying float vSize;

void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float alpha = 1.0 - smoothstep(0.0, 1.0, d);
  alpha *= vOpacity;
  vec3 color = mix(vec3(0.3, 0.5, 1.0), vec3(0.8, 0.3, 1.0), gl_PointCoord.y);
  gl_FragColor = vec4(color, alpha);
}
`;

export const ABSTRACT_FRAGMENT_SHADER = `
precision highp float;
uniform float uTime;
uniform float uDensity;
uniform float uMovement;
uniform float uComplexity;
uniform vec2 uResolution;
varying vec2 vUv;

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x*34.0)+1.0)*x); }
float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy), dot(x12.zw,x12.zw)), 0.0);
  m = m*m; m = m*m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0*a0 + h*h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

void main() {
  vec2 uv = vUv;
  float t = uTime * uMovement * 0.01;
  float density = uDensity * 0.1;
  float complexity = uComplexity * 0.02;
  float n1 = snoise(vec2(uv.x * density, uv.y * density + t));
  float n2 = snoise(vec2(uv.x * density * 1.5 + t * 0.8, uv.y * density * 1.2 - t * 0.3));
  float n3 = snoise(vec2(uv.x * density * 3.0 - t * 0.5, uv.y * density * 2.5 + t * 0.6));
  float n = n1 * 0.5 + n2 * 0.3 + n3 * 0.2;
  vec3 color1 = vec3(0.1, 0.1, 0.4);
  vec3 color2 = vec3(0.6, 0.2, 0.4);
  vec3 color3 = vec3(0.1, 0.5, 0.6);
  float mix1 = sin(n * complexity + t) * 0.5 + 0.5;
  float mix2 = cos(n * complexity * 1.3 - t * 0.7) * 0.5 + 0.5;
  vec3 color = mix(color1, color2, mix1);
  color = mix(color, color3, mix2);
  gl_FragColor = vec4(color, 1.0);
}
`;

export const VERTEX_SHADER = `
attribute vec2 aPosition;
varying vec2 vUv;

void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

export interface ShaderProgram {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation>;
  vertexShader: WebGLShader;
  fragmentShader: WebGLShader;
}

export function createShaderProgram(
  gl: WebGLRenderingContext,
  vertSrc: string,
  fragSrc: string
): ShaderProgram | null {
  const vertexShader = gl.createShader(gl.VERTEX_SHADER);
  if (!vertexShader) return null;
  gl.shaderSource(vertexShader, vertSrc);
  gl.compileShader(vertexShader);

  if (!gl.getShaderParameter(vertexShader, gl.COMPILE_STATUS)) {
    console.error("Vertex shader compile error:", gl.getShaderInfoLog(vertexShader));
    gl.deleteShader(vertexShader);
    return null;
  }

  const fragmentShader = gl.createShader(gl.FRAGMENT_SHADER);
  if (!fragmentShader) {
    gl.deleteShader(vertexShader);
    return null;
  }
  gl.shaderSource(fragmentShader, fragSrc);
  gl.compileShader(fragmentShader);

  if (!gl.getShaderParameter(fragmentShader, gl.COMPILE_STATUS)) {
    console.error("Fragment shader compile error:", gl.getShaderInfoLog(fragmentShader));
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    return null;
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    return null;
  }
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error("Program link error:", gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    return null;
  }

  const uniformCount = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  const uniforms: Record<string, WebGLUniformLocation> = {};
  for (let i = 0; i < uniformCount; i++) {
    const info = gl.getActiveUniform(program, i);
    if (info) {
      uniforms[info.name] = gl.getUniformLocation(program, info.name)!;
    }
  }

  return { program, uniforms, vertexShader, fragmentShader };
}

export function destroyShaderProgram(gl: WebGLRenderingContext, program: ShaderProgram) {
  gl.deleteShader(program.vertexShader);
  gl.deleteShader(program.fragmentShader);
  gl.deleteProgram(program.program);
}

export const SHADER_SOURCES: Record<string, { vertex: string; fragment: string }> = {
  aurora: { vertex: VERTEX_SHADER, fragment: AURORA_FRAGMENT_SHADER },
  liquid: { vertex: VERTEX_SHADER, fragment: LIQUID_FRAGMENT_SHADER },
  waves: { vertex: VERTEX_SHADER, fragment: WAVES_FRAGMENT_SHADER },
  noise: { vertex: VERTEX_SHADER, fragment: NOISE_FRAGMENT_SHADER },
  glass: { vertex: VERTEX_SHADER, fragment: GLASS_FRAGMENT_SHADER },
  particles: { vertex: PARTICLES_VERTEX_SHADER, fragment: PARTICLES_FRAGMENT_SHADER },
  abstract: { vertex: VERTEX_SHADER, fragment: ABSTRACT_FRAGMENT_SHADER },
};
