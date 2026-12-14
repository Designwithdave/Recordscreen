import type { CursorPoint } from "./motionTypes";
import { catmullRom, clamp, lerp } from "./mathUtils";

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
        x: lerp(points[0].x, points[1].x, t),
        y: lerp(points[0].y, points[1].y, t),
        timestamp: lerp(points[0].timestamp, points[1].timestamp, t),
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
        timestamp: lerp(p1.timestamp, p2.timestamp, t),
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
  const clamped = clamp(smoothingStrength, 0, 100);
  const factor = clamped / 100;
  return Math.max(2, Math.round(baseSegments + factor * 12));
}