export const DEFAULT_FRAME_RATE = 60;

export function normalizeFrameRate(value: unknown, fallback = DEFAULT_FRAME_RATE): number {
  const parsed = typeof value === "string" ? Number.parseFloat(value) : Number(value);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return Math.min(120, Math.max(1, Math.round(parsed)));
}
