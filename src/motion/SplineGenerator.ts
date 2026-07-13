import type { CursorPoint } from "./motionTypes";

function catmullRom(p0: CursorPoint, p1: CursorPoint, p2: CursorPoint, p3: CursorPoint, t: number): { x: number; y: number } {
  const t2 = t * t;
  const t3 = t2 * t;

  const x =
    0.5 *
    (2 * p1.x +
      (-p0.x + p2.x) * t +
      (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
      (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);

  const y =
    0.5 *
    (2 * p1.y +
      (-p0.y + p2.y) * t +
      (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
      (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);

  return { x, y };
}

function lerpTimestamp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function generateCatmullRomSpline(
  points: CursorPoint[],
  segmentsPerSpan: number
): CursorPoint[] {
  if (points.length < 2) return [...points];
  if (points.length === 2) {
    const result: CursorPoint[] = [];
    for (let i = 0; i <= segmentsPerSpan; i++) {
      const t = i / segmentsPerSpan;
      result.push({
        x: points[0].x + (points[1].x - points[0].x) * t,
        y: points[0].y + (points[1].y - points[0].y) * t,
        timestamp: lerpTimestamp(points[0].timestamp, points[1].timestamp, t),
      });
    }
    return result;
  }

  const result: CursorPoint[] = [];
  const n = points.length;

  for (let i = 0; i < n - 1; i++) {
    const p0 = i > 0 ? points[i - 1] : points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = i + 2 < n ? points[i + 2] : points[i + 1];

    for (let j = 0; j < segmentsPerSpan; j++) {
      const t = j / segmentsPerSpan;
      const pos = catmullRom(p0, p1, p2, p3, t);
      result.push({
        x: pos.x,
        y: pos.y,
        timestamp: lerpTimestamp(p1.timestamp, p2.timestamp, t),
      });
    }
  }

  const last = points[n - 1];
  result.push({ x: last.x, y: last.y, timestamp: last.timestamp });

  return result;
}

export function computeSegmentsPerSpan(
  smoothingStrength: number,
  baseSegments: number = 8
): number {
  const clamped = Math.max(0, Math.min(100, smoothingStrength));
  const factor = clamped / 100;
  return Math.max(2, Math.round(baseSegments + factor * 12));
}
