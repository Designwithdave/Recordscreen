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
    return new Array(samples).fill(0);
  }

  audioCtx.close();

  const rawData = audioBuffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(rawData.length / samples));

  let peak = 0;
  const raw: number[] = [];

  for (let i = 0; i < samples; i++) {
    let sum = 0;
    for (let j = 0; j < blockSize; j++) {
      sum += Math.abs(rawData[i * blockSize + j] ?? 0);
    }
    const avg = sum / blockSize;
    raw.push(avg);
    if (avg > peak) peak = avg;
  }

  // Normalise to [0, 1]
  if (peak === 0) return raw;
  return raw.map((v) => v / peak);
}
