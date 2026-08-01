import type { CursorClick, CursorPoint, CursorSmoothingConfig, SmoothedPathResult } from "./motionTypes";
import { DEFAULT_SMOOTHING_CONFIG } from "./motionTypes";

type RawPoint = { t: number; x: number; y: number; click?: boolean };
const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** Fixed-size allocation-free buffer suitable for a 120Hz native input callback. */
export class CursorRingBuffer {
  private readonly points: CursorPoint[];
  private writeIndex = 0;
  private count = 0;

  constructor(public readonly capacity = 8) {
    this.points = new Array(Math.max(2, capacity));
  }

  push(point: CursorPoint): void {
    this.points[this.writeIndex] = point;
    this.writeIndex = (this.writeIndex + 1) % this.points.length;
    this.count = Math.min(this.count + 1, this.points.length);
  }

  get size(): number { return this.count; }

  toArray(): CursorPoint[] {
    const start = (this.writeIndex - this.count + this.points.length) % this.points.length;
    return Array.from({ length: this.count }, (_, i) => this.points[(start + i) % this.points.length]);
  }
}

export interface RealtimeCursorState {
  position: CursorPoint;
  velocity: { x: number; y: number };
  trail: CursorPoint[];
}

/**
 * Streaming cursor filter. It never predicts beyond the latest raw point and
 * clamps presentation lag, which keeps a preview responsive while still
 * removing high-frequency hand jitter.
 */
export class RealtimeCursorSmoother {
  private readonly history: CursorRingBuffer;
  private position: CursorPoint | null = null;
  private velocity = { x: 0, y: 0 };
  private lastClickAt = -Infinity;

  constructor(private readonly config: CursorSmoothingConfig = DEFAULT_SMOOTHING_CONFIG) {
    this.history = new CursorRingBuffer(config.bufferSize);
  }

  push(raw: CursorPoint, click = false): RealtimeCursorState {
    const previous = this.position ?? raw;
    const dt = Math.max(1 / 240, (raw.timestamp - previous.timestamp) / 1000);
    const rawVx = (raw.x - previous.x) / dt;
    const rawVy = (raw.y - previous.y) / dt;
    const speed = Math.hypot(rawVx, rawVy);
    const velocityRatio = clamp(speed / 1600);
    const intensity = this.effectiveIntensity(velocityRatio, click);
    const alpha = 1 - Math.pow(1 - intensity, dt * 60);
    const next = this.config.algorithm === "mass-spring"
      ? this.springStep(previous, raw, dt, click)
      : { x: lerp(previous.x, raw.x, alpha), y: lerp(previous.y, raw.y, alpha) };
    const dx = next.x - raw.x;
    const dy = next.y - raw.y;
    const lag = Math.hypot(dx, dy);
    if (lag > this.config.maxLagPixels) {
      const scale = this.config.maxLagPixels / lag;
      next.x = raw.x + dx * scale;
      next.y = raw.y + dy * scale;
    }
    this.velocity = { x: (next.x - previous.x) / dt, y: (next.y - previous.y) / dt };
    this.position = { x: next.x, y: next.y, timestamp: raw.timestamp };
    this.history.push(raw);
    if (click) this.lastClickAt = raw.timestamp;
    return { position: this.position, velocity: this.velocity, trail: this.history.toArray() };
  }

  sample(timestamp: number): RealtimeCursorState | null {
    if (!this.position) return null;
    return { position: { ...this.position, timestamp }, velocity: this.velocity, trail: this.history.toArray() };
  }

  private effectiveIntensity(velocityRatio: number, click: boolean): number {
    const base = clamp(this.config.intensity);
    const velocityReduction = velocityRatio * clamp(this.config.velocityAwareness);
    const clickReduction = click || this.position && this.position.timestamp - this.lastClickAt < 0.12 ? 0.22 : 0;
    return clamp(base * (1 - velocityReduction) - clickReduction);
  }

  private springStep(current: CursorPoint, target: CursorPoint, dt: number, click: boolean): { x: number; y: number } {
    const stiffness = Math.max(1, this.config.tension) * (click ? 1.35 : 1);
    const damping = Math.max(0, this.config.friction);
    const ax = (stiffness * (target.x - current.x) - damping * this.velocity.x) / Math.max(0.1, this.config.mass);
    const ay = (stiffness * (target.y - current.y) - damping * this.velocity.y) / Math.max(0.1, this.config.mass);
    this.velocity.x += ax * dt;
    this.velocity.y += ay * dt;
    return { x: current.x + this.velocity.x * dt, y: current.y + this.velocity.y * dt };
  }
}

function catmull(p0: CursorPoint, p1: CursorPoint, p2: CursorPoint, p3: CursorPoint, t: number): { x: number; y: number } {
  const t2 = t * t; const t3 = t2 * t;
  return {
    x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

function normalizeConfig(config?: Partial<CursorSmoothingConfig>): CursorSmoothingConfig {
  const merged = { ...DEFAULT_SMOOTHING_CONFIG, ...config };
  const legacyStrength = config?.strength ?? (config?.intensity !== undefined ? merged.intensity * 100 : merged.strength);
  return { ...merged, strength: legacyStrength, intensity: clamp(config?.intensity ?? legacyStrength / 100), bufferSize: Math.max(2, Math.round(merged.bufferSize)) };
}

/** Deterministic post-processing path generation. Uses raw timestamps, so it can be sampled at any video FPS. */
export class CursorSmoothingEngine {
  private cache = new Map<string, SmoothedPathResult>();

  generateSmoothedPath(rawData: RawPoint[], config?: Partial<CursorSmoothingConfig>): SmoothedPathResult {
    const resolved = normalizeConfig(config);
    const rawPath = rawData.map((p) => ({ x: p.x, y: p.y, timestamp: p.t }));
    if (!resolved.enabled || rawPath.length < 2 || resolved.intensity <= 0) {
      return { rawPath, smoothedPath: [...rawPath], config: resolved, generatedAt: Date.now() };
    }
    const key = `${rawPath.length}:${rawPath[0]?.timestamp}:${rawPath.at(-1)?.timestamp}:${resolved.algorithm}:${resolved.intensity}:${resolved.velocityAwareness}`;
    const hit = this.cache.get(key); if (hit) return hit;
    const result = { rawPath, smoothedPath: this.buildPath(rawPath, resolved, rawData), config: resolved, generatedAt: Date.now() };
    this.cache.set(key, result); if (this.cache.size > 32) this.cache.delete(this.cache.keys().next().value!);
    return result;
  }

  sampleAt(points: CursorPoint[], timestamp: number): CursorPoint | null {
    if (!points.length) return null; if (points.length === 1) return { ...points[0], timestamp };
    let hi = points.length - 1; if (timestamp <= points[0].timestamp) return { ...points[0], timestamp }; if (timestamp >= points[hi].timestamp) return { ...points[hi], timestamp };
    let lo = 0; while (lo < hi) { const mid = (lo + hi) >> 1; if (points[mid].timestamp < timestamp) lo = mid + 1; else hi = mid; }
    const b = points[lo - 1], a = points[lo]; const t = clamp((timestamp - b.timestamp) / Math.max(0.0001, a.timestamp - b.timestamp)); const e = smoothstep(t);
    return { x: lerp(b.x, a.x, e), y: lerp(b.y, a.y, e), timestamp };
  }

  getClickAwareConfig(config: Partial<CursorSmoothingConfig> | undefined, click?: CursorClick): Partial<CursorSmoothingConfig> {
    if (!click) return config ?? {};
    return { ...config, intensity: Math.min(0.28, config?.intensity ?? DEFAULT_SMOOTHING_CONFIG.intensity), maxLagPixels: Math.min(8, config?.maxLagPixels ?? 20) };
  }

  invalidateCache(): void { this.cache.clear(); }

  private buildPath(raw: CursorPoint[], config: CursorSmoothingConfig, source: RawPoint[]): CursorPoint[] {
    const segments = Math.max(2, Math.min(16, 4 + Math.round(config.intensity * 8)));
    const out: CursorPoint[] = [];
    for (let i = 0; i < raw.length - 1; i++) {
      const p0 = raw[Math.max(0, i - 1)], p1 = raw[i], p2 = raw[i + 1], p3 = raw[Math.min(raw.length - 1, i + 2)];
      const speed = Math.hypot(p2.x - p1.x, p2.y - p1.y) / Math.max(0.001, p2.timestamp - p1.timestamp);
      const velocityFactor = 1 - clamp(speed / 1600) * config.velocityAwareness;
      const blend = clamp(config.intensity * velocityFactor);
      for (let j = 0; j < segments; j++) {
        const t = j / segments; const curve = catmull(p0, p1, p2, p3, t); const e = smoothstep(t);
        out.push({ x: lerp(lerp(p1.x, p2.x, e), curve.x, blend), y: lerp(lerp(p1.y, p2.y, e), curve.y, blend), timestamp: lerp(p1.timestamp, p2.timestamp, t) });
      }
      if (source[i]?.click) out[out.length - 1] = { ...p1 };
    }
    out.push({ ...raw[raw.length - 1] }); return out;
  }
}
