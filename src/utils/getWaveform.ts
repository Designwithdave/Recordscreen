/**
 * getWaveformData — extract normalised amplitude samples from a video/audio Blob.
 *
 * Safe rules:
 *  - Decoding happens ONCE (caller is responsible for caching the result)
 *  - No computation inside render or animation loops
 *  - Returns an array of numbers in [0, 1]
 */
export async function getWaveformData(
  source: Blob | string,
  samples = 1000
): Promise<number[]> {
  const safeSamples = Math.floor(Number(samples));
  if (!Number.isFinite(safeSamples) || safeSamples <= 0) {
    console.error("[Waveform] Invalid array length:", samples);
    return [];
  }

  let arrayBuffer: ArrayBuffer;

  if (typeof source === "string") {
    const res = await fetch(source);
    arrayBuffer = await res.arrayBuffer();
  } else {
    arrayBuffer = await source.arrayBuffer();
  }

  const audioCtx = new AudioContext();
  let audioBuffer: AudioBuffer;

  try {
    audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
  } catch {
    // Video may have no audio track — return flat line
    audioCtx.close();
    const safeLength = Number(safeSamples);
    if (!Number.isFinite(safeLength) || safeLength <= 0) {
      console.error("[Waveform] Invalid array length:", safeSamples);
      return [];
    }
    return new Array(safeLength).fill(0);
  }

  audioCtx.close();

  const rawData = audioBuffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(rawData.length / safeSamples));

  let peak = 0;
  const raw: number[] = [];

  for (let i = 0; i < safeSamples; i++) {
    let sum = 0;
    for (let j = 0; j < blockSize; j++) {
      sum += Math.abs(rawData[i * blockSize + j] ?? 0);
    }
    const avg = sum / blockSize;
    raw.push(avg);
    if (avg > peak) peak = avg;
  }

  // Silent recording (e.g. muted mic) or no meaningful audio: return an empty
  // array so callers can distinguish "no waveform" from a flat all-zero line.
  // Rendering 1000 zero-height bars produces a blank track while the badge
  // still claims "Waveform ready" — misleading, so we surface emptiness instead.
  if (peak <= 1e-4) return [];

  // Normalise to [0, 1]
  return raw.map((v) => v / peak);
}
