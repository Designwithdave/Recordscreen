/**
 * Smoothing utilities for cursor path smoothing.
 *
 * Used by:
 *   - cursorPreprocessor (renderer)
 *   - zoomEngine (renderer)
 */

/**
 * Exponential moving average smoothing.
 * alpha = 1 → no smoothing; alpha = 0 → maximum smoothing.
 */
export function emaSmooth(values: number[], alpha: number): number[] {
  if (values.length === 0) return [];
  const result = new Array<number>(values.length);
  result[0] = values[0];
  for (let i = 1; i < values.length; i++) {
    result[i] = alpha * values[i] + (1 - alpha) * result[i - 1];
  }
  return result;
}

/**
 * Gaussian kernel smoothing.
 * radius — number of samples on each side of center.
 * sigma  — standard deviation of the Gaussian.
 */
export function gaussianSmooth(
  values: number[],
  radius = 3,
  sigma = 1.5
): number[] {
  if (values.length === 0) return [];

  // Build kernel
  const kernel: number[] = [];
  let kernelSum = 0;
  for (let i = -radius; i <= radius; i++) {
    const w = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel.push(w);
    kernelSum += w;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= kernelSum;

  const result = new Array<number>(values.length);
  for (let i = 0; i < values.length; i++) {
    let acc = 0;
    for (let k = 0; k < kernel.length; k++) {
      const j = Math.max(0, Math.min(values.length - 1, i + k - radius));
      acc += kernel[k] * values[j];
    }
    result[i] = acc;
  }
  return result;
}

/**
 * Savitzky-Golay style smoothing (5-point quadratic).
 * Good for preserving peak structure while reducing noise.
 */
export function sgSmooth5(values: number[]): number[] {
  if (values.length < 5) return [...values];
  const result = new Array<number>(values.length);
  const n = values.length;

  // Coefficients for 5-point quadratic (convolution weights)
  const C = [-3, 12, 17, 12, -3];
  const norm = 35;

  for (let i = 0; i < n; i++) {
    if (i < 2 || i > n - 3) {
      result[i] = values[i];
      continue;
    }
    result[i] =
      (C[0] * values[i - 2] +
        C[1] * values[i - 1] +
        C[2] * values[i] +
        C[3] * values[i + 1] +
        C[4] * values[i + 2]) /
      norm;
  }
  return result;
}

/**
 * Clamp a value to [min, max].
 */
export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Compute instantaneous velocity (units/sec) between adjacent samples.
 * Returns an array one element shorter than the input (differences).
 */
export function computeVelocity(
  xs: number[],
  ys: number[],
  ts: number[]
): number[] {
  const n = xs.length;
  if (n < 2) return new Array(n).fill(0);
  const v: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const dt = ts[i] - ts[i - 1];
    if (dt <= 0) { v[i] = v[i - 1]; continue; }
    const dx = xs[i] - xs[i - 1];
    const dy = ys[i] - ys[i - 1];
    v[i] = Math.sqrt(dx * dx + dy * dy) / dt;
  }
  v[0] = v[1];
  return v;
}
