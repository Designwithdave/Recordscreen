export type ZoomKeyframe = {
  id: string;
  time: number;
  value: number;
  type: "zoom";
};

export function clamp(value: number, min: number, max: number): number {
  const safeMin = Number(min) || 0;
  const safeMaxCandidate = Number(max);
  const safeMax = Number.isFinite(safeMaxCandidate)
    ? Math.max(safeMin, safeMaxCandidate)
    : safeMin;
  const safeValueCandidate = Number(value);
  const safeValue = Number.isFinite(safeValueCandidate)
    ? safeValueCandidate
    : safeMin;
  return Math.min(safeMax, Math.max(safeMin, safeValue));
}

export function interpolateLinear(
  aTime: number,
  aValue: number,
  bTime: number,
  bValue: number,
  t: number
): number {
  if (bTime <= aTime) return bValue;
  const ratio = (t - aTime) / (bTime - aTime);
  return aValue + (bValue - aValue) * ratio;
}

export function interpolateZoom(
  currentTime: number,
  keyframes: ZoomKeyframe[] | undefined,
  fallback = 1
): number {
  if (!keyframes || keyframes.length === 0) return fallback;

  const sorted = [...keyframes]
    .filter((k) => k.type === "zoom")
    .sort((a, b) => a.time - b.time);

  if (sorted.length === 0) return fallback;
  if (currentTime <= sorted[0].time) return sorted[0].value;

  const last = sorted[sorted.length - 1];
  if (currentTime >= last.time) return last.value;

  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (currentTime >= a.time && currentTime <= b.time) {
      return interpolateLinear(a.time, a.value, b.time, b.value, currentTime);
    }
  }

  return fallback;
}

