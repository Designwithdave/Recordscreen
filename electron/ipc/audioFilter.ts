export function buildAtempoFilter(playbackRate: number): string {
  const safeRate = Number.isFinite(playbackRate) && playbackRate > 0
    ? playbackRate
    : 1;
  const filters: string[] = [];
  let remaining = safeRate;

  while (remaining > 2 + 0.0001) {
    filters.push("atempo=2");
    remaining /= 2;
  }

  while (remaining < 0.5 - 0.0001) {
    filters.push("atempo=0.5");
    remaining /= 0.5;
  }

  filters.push(`atempo=${remaining.toFixed(4)}`);
  return filters.join(",");
}

export function buildAudioFilter(
  startTime: number,
  duration: number,
  playbackRate: number,
): string {
  const safeStart = Number.isFinite(startTime) ? Math.max(0, startTime) : 0;
  const safeDuration = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
  const filters = [
    `atrim=start=${safeStart.toFixed(6)}:duration=${safeDuration.toFixed(6)}`,
    "asetpts=PTS-STARTPTS",
  ];
  if (Math.abs(safeRate - 1) > 0.0001) filters.push(buildAtempoFilter(safeRate));
  return filters.join(",");
}

export function buildAudioMuxOptions(
  startTime: number,
  sourceDuration: number,
  playbackRate: number,
): string[] {
  const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
  const safeDuration = Number.isFinite(sourceDuration) ? Math.max(0, sourceDuration) : 0;
  const outputDuration = safeDuration / safeRate;
  const synchronizedFilter = [
    buildAudioFilter(startTime, safeDuration, safeRate),
    "apad=pad_dur=0.05",
    `atrim=duration=${outputDuration.toFixed(6)}`,
    "asetpts=PTS-STARTPTS",
  ].join(",");

  return [
    "-af",
    synchronizedFilter,
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-t",
    outputDuration.toFixed(6),
  ];
}
