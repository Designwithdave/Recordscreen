import type { CursorPoint, CursorRawPoint, CursorSmoothingConfig, CursorSmoothingConfigInput, SmoothedPathResult } from "./motionTypes";
import { DEFAULT_SMOOTHING_CONFIG, normalizeConfig } from "./motionTypes";
import { clamp, lerp, hypot } from "./mathUtils";
import { PathFilterEngine } from "./PathFilterEngine";
import { SplineInterpolator } from "./SplineInterpolator";
import { PathSampler } from "./PathSampler";
import { SmoothingCache } from "./SmoothingCache";
import { CursorConfigResolver } from "./CursorConfigResolver";

/** Stable, typed cache key describing a smoothing invocation's inputs. */
export interface SmoothingCacheKey {
  length: number;
  firstTimestamp: number;
  lastTimestamp: number;
  algorithm: string;
  intensity: number;
  velocityAwareness: number;
  maxLagPixels: number;
}

/**
 * Integration sub-step ceiling for the mass-spring solver.
 *
 * Bounds worst-case work after a long gap (a stalled stream, a backgrounded
 * tab). At the ceiling the step size would grow past the stability limit again,
 * so `MAX_SPRING_DT_SEC` below hard-clamps the total instead.
 */
const MAX_SUBSTEPS = 64;

/** Longest interval the spring solver will integrate in one go, in seconds. */
const MAX_SPRING_DT_SEC = 0.25;

/**
 * Stable integration step for the stiffest spring the shared law can produce.
 *
 * Forward Euler needs dt < 2/ω. The stiffest config is the minimum time constant
 * (4ms → ω ≈ 605 rad/s), whose limit is ~3.3ms, so 240Hz (4.17ms) is marginally
 * inside it for the default range and far inside it at typical strengths.
 * `springStep` sub-steps on this grid.
 */
const MAX_STABLE_STEP_S = 1 / 240;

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

  /**
   * Iterate buffered points oldest→newest without allocating. Preferred over
   * toArray() inside a 120Hz callback.
   */
  forEach(callback: (point: CursorPoint, index: number) => void): void {
    if (this.count === 0) return;
    const start = (this.writeIndex - this.count + this.points.length) % this.points.length;
    for (let i = 0; i < this.count; i++) callback(this.points[(start + i) % this.points.length], i);
  }

  toArray(): CursorPoint[] {
    const start = (this.writeIndex - this.count + this.points.length) % this.points.length;
    return Array.from({ length: this.count }, (_, i) => this.points[(start + i) % this.points.length]);
  }

  /** Drop every buffered sample. */
  clear(): void {
    this.writeIndex = 0;
    this.count = 0;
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
  private readonly config: CursorSmoothingConfig;
  private position: CursorPoint | null = null;
  private velocity = { x: 0, y: 0 };
  private lastClickAt = -Infinity;

  constructor(config: CursorSmoothingConfigInput = DEFAULT_SMOOTHING_CONFIG) {
    this.config = normalizeConfig(config);
    this.history = new CursorRingBuffer(this.config.physics.bufferSize);
  }

  push(raw: CursorPoint, click = false): RealtimeCursorState {
    const physics = this.config.physics;
    const previous = this.position ?? raw;
    const dt = Math.max(1 / 240, (raw.timestamp - previous.timestamp) / 1000);
    const rawVx = (raw.x - previous.x) / dt;
    const rawVy = (raw.y - previous.y) / dt;
    const speed = hypot(rawVx, rawVy);
    const velocityRatio = clamp(speed / 1600);
    const intensity = this.effectiveIntensity(velocityRatio, click);
    const alpha = 1 - Math.pow(1 - intensity, dt * 60);
    const next = physics.algorithm === "mass-spring"
      ? this.springStep(previous, raw, dt, click)
      : { x: lerp(previous.x, raw.x, alpha), y: lerp(previous.y, raw.y, alpha) };
    const dx = next.x - raw.x;
    const dy = next.y - raw.y;
    const lag = hypot(dx, dy);
    if (lag > physics.maxLagPixels) {
      const scale = physics.maxLagPixels / lag;
      next.x = raw.x + dx * scale;
      next.y = raw.y + dy * scale;
    }
    this.velocity = { x: (next.x - previous.x) / dt, y: (next.y - previous.y) / dt };
    this.position = { x: next.x, y: next.y, timestamp: raw.timestamp };
    this.history.push(raw);
    if (click) this.lastClickAt = raw.timestamp;
    return { position: this.position, velocity: this.velocity, trail: this.buildTrail() };
  }

  sample(timestamp: number): RealtimeCursorState | null {
    if (!this.position) return null;
    return { position: { ...this.position, timestamp }, velocity: this.velocity, trail: this.buildTrail() };
  }

  private buildTrail(): CursorPoint[] {
    const trail: CursorPoint[] = new Array(this.history.size);
    this.history.forEach((p, i) => { trail[i] = p; });
    return trail;
  }

  dispose(): void {
    this.position = null;
    this.velocity = { x: 0, y: 0 };
    this.history.clear();
  }

  private effectiveIntensity(velocityRatio: number, click: boolean): number {
    const physics = this.config.physics;
    const base = clamp(physics.intensity);
    const velocityReduction = velocityRatio * clamp(physics.velocityAwareness);
    const clickReduction = click || this.position && this.position.timestamp - this.lastClickAt < 0.12 ? 0.22 : 0;
    return clamp(base * (1 - velocityReduction) - clickReduction);
  }

  private springStep(current: CursorPoint, target: CursorPoint, dt: number, click: boolean): { x: number; y: number } {
    const physics = this.config.physics;
    // A click stiffens the spring so the cursor lands on its target instead of
    // coasting — the offline equivalent of the live path's click handling.
    const stiffness = Math.max(1, physics.tension) * (click ? 1.35 : 1);
    const damping = Math.max(0, physics.friction);
    const mass = Math.max(0.1, physics.mass);

    // Explicit (forward) Euler on a spring is only stable while dt < 2/ω. The
    // shared spring at the default strength has ω ≈ 134.5 rad/s, giving a
    // stability limit of ~14.9ms — *shorter* than one 60Hz telemetry step. So a
    // single step per sample does not merely drift, it diverges to ±1e9 and
    // beyond within a few frames.
    //
    // Sub-stepping on a fixed grid is the fix, and is also why the stiffnesses
    // used to be so much softer than the live path's: they were constrained by
    // this integrator, not chosen for feel.
    const steps = Math.min(
      MAX_SUBSTEPS,
      Math.max(1, Math.ceil(dt / MAX_STABLE_STEP_S)),
    );
    const h = Math.min(dt, MAX_SPRING_DT_SEC) / steps;

    for (let i = 0; i < steps; i++) {
      const ax = (stiffness * (target.x - current.x) - damping * this.velocity.x) / mass;
      const ay = (stiffness * (target.y - current.y) - damping * this.velocity.y) / mass;
      this.velocity.x += ax * h;
      this.velocity.y += ay * h;
      current.x += this.velocity.x * h;
      current.y += this.velocity.y * h;
    }

    return { x: current.x, y: current.y };
  }
}

/**
 * Deterministic post-processing path generation. Uses raw timestamps, so it can
 * be sampled at any video FPS.
 *
 * This class only orchestrates the focused units that do the actual work:
 * CursorConfigResolver normalizes the config, PathFilterEngine removes jitter,
 * SplineInterpolator rebuilds a smooth curve, and SmoothingCache memoizes the
 * result. Results are keyed by a typed SmoothingCacheKey, not a concatenated
 * string.
 */
export class CursorSmoothingEngine {
  private readonly cache = new SmoothingCache<SmoothingCacheKey, SmoothedPathResult>(32);
  private readonly sampler = new PathSampler();

  generateSmoothedPath(rawData: CursorRawPoint[], config?: CursorSmoothingConfigInput): SmoothedPathResult {
    const resolved = CursorConfigResolver.normalize(config);
    const physics = resolved.physics;
    const rawPath = rawData.map((p) => ({ x: p.x, y: p.y, timestamp: p.t }));
    if (!resolved.enabled || rawPath.length < 2 || physics.intensity <= 0) {
      return { rawPath, smoothedPath: [...rawPath], config: resolved, generatedAt: Date.now() };
    }
    const key = this.buildCacheKey(rawPath, resolved);
    const hit = this.cache.get(key);
    if (hit) return hit;
    const clickMask = rawData.map((p) => Boolean(p.click));
    const filtered = PathFilterEngine.filter(rawPath, {
      intensity: physics.intensity,
      maxLagPixels: physics.maxLagPixels,
      clickMask,
    });
    const smoothedPath = SplineInterpolator.interpolate(
      filtered,
      { intensity: physics.intensity, velocityAwareness: physics.velocityAwareness },
      clickMask,
    );

    const result: SmoothedPathResult = { rawPath, smoothedPath, config: resolved, generatedAt: Date.now() };
    this.cache.set(key, result);
    return result;
  }

  /** Resample a smoothed path at an arbitrary timestamp (delegates to PathSampler). */
  sampleAt(points: CursorPoint[], timestamp: number): CursorPoint | null {
    return this.sampler.sample(points, timestamp);
  }

  invalidateCache(): void {
    this.cache.clear();
  }

  dispose(): void {
    this.cache.clear();
  }

  private buildCacheKey(rawPath: CursorPoint[], config: CursorSmoothingConfig): SmoothingCacheKey {
    return {
      length: rawPath.length,
      firstTimestamp: rawPath[0].timestamp,
      lastTimestamp: rawPath[rawPath.length - 1].timestamp,
      algorithm: config.physics.algorithm,
      intensity: config.physics.intensity,
      velocityAwareness: config.physics.velocityAwareness,
      maxLagPixels: config.physics.maxLagPixels,
    };
  }
}

/** Timestamps are compared to a 1e-5 epsilon like the legacy click detection. */
function roundToEpsilon(t: number): number {
  return Math.round(t * 100000) / 100000;
}

/** Adapter used by export/compositor code paths before they become replay events. */
export function smoothCursorTrack(
  rawData: CursorRawPoint[],
  config?: CursorSmoothingConfigInput,
): CursorRawPoint[] {
  if (!config?.enabled || rawData.length < 2) return rawData;
  const result = new CursorSmoothingEngine().generateSmoothedPath(rawData, config);
  if (result.config.physics.intensity <= 0) return rawData;

  // Fast path: samples are usually already timestamp-sorted, and the copy +
  // sort costs O(n log n). Verify in a single pass and only sort if needed.
  let sorted = true;
  for (let i = 1; i < rawData.length; i++) {
    if (rawData[i].t < rawData[i - 1].t) { sorted = false; break; }
  }
  const metadata = sorted ? rawData : [...rawData].sort((a, b) => a.t - b.t);

  // Pre-build O(1) timestamp → click-sample lookups (exact + epsilon-rounded
  // keys) so we never scan the metadata per emitted point.
  const clickByTimestamp = new Map<number, CursorRawPoint>();
  const clickByRoundedTimestamp = new Map<number, CursorRawPoint>();
  for (const sample of metadata) {
    if (!sample.click) continue;
    if (!clickByTimestamp.has(sample.t)) clickByTimestamp.set(sample.t, sample);
    const rounded = roundToEpsilon(sample.t);
    if (!clickByRoundedTimestamp.has(rounded)) clickByRoundedTimestamp.set(rounded, sample);
  }

  // Single ascending sweep for the "latest sample at-or-before" lookup.
  const out: CursorRawPoint[] = [];
  let metaIndex = 0;
  for (const point of result.smoothedPath) {
    while (metaIndex < metadata.length && metadata[metaIndex].t <= point.timestamp + 0.00001) {
      metaIndex++;
    }
    const latest = metaIndex > 0 ? metadata[metaIndex - 1] : metadata[0];
    const clickSample =
      clickByTimestamp.get(point.timestamp) ??
      clickByRoundedTimestamp.get(roundToEpsilon(point.timestamp));
    out.push({
      t: point.timestamp,
      x: point.x,
      y: point.y,
      click: !!clickSample,
      cursorType: latest?.cursorType,
    });
  }
  return out;
}
