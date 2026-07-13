/**
 * Noise Reduction Utility
 *
 * Applies a noise gate + smoothing filter to audio extracted from a Blob/File.
 * Processing is ONLY performed on explicit user request — never automatically.
 *
 * Pipeline:
 *   Raw Audio → Noise Gate (adjustable threshold) → Smoothing (moving average) → Clean Output
 *
 * Upgrade path: Basic Gate → Bandpass Filter → AI Denoising (future)
 */

export interface NoiseReductionResult {
  /** Cleaned audio samples (channel 0) */
  audioBuffer: Float32Array;
  /** Original sample rate — needed to reconstruct audio later */
  sampleRate: number;
  /** Number of channels in original audio */
  numberOfChannels: number;
  /** Duration of the audio in seconds */
  duration: number;
  /** Percentage of samples that were gated (zeroed) */
  gatedPercent: number;
}

/** Default noise gate threshold (amplitude 0–1) */
const DEFAULT_NOISE_THRESHOLD = 0.02;

/** Default smoothing intensity (0 = none, 0.5 = strong) */
const DEFAULT_SMOOTHING_FACTOR = 0.1;

/**
 * Reduce noise in an audio/video Blob using a noise gate + smoothing filter.
 *
 * @param source          - Recorded Blob or File containing audio
 * @param threshold       - Amplitude below which samples are zeroed (0–1). Default 0.02.
 *                          0.01 → light,  0.02–0.04 → balanced,  0.05+ → aggressive
 * @param smoothingFactor - Moving-average blend (0–0.5). Default 0.1.
 *                          0.05 → subtle,  0.1–0.2 → natural,  0.3+ → overly soft
 * @returns Cleaned audio data and metadata
 */
export async function reduceNoise(
  source: Blob | File,
  threshold: number = DEFAULT_NOISE_THRESHOLD,
  smoothingFactor: number = DEFAULT_SMOOTHING_FACTOR,
): Promise<NoiseReductionResult> {
  const audioCtx = new AudioContext();

  try {
    const buffer = await source.arrayBuffer();
    const audioData = await audioCtx.decodeAudioData(buffer);

    const channelData = audioData.getChannelData(0);
    const gated = new Float32Array(channelData.length);

    // ── Step 1: Noise Gate — zero out samples below threshold ──────────────
    let gatedCount = 0;
    for (let i = 0; i < channelData.length; i++) {
      const sample = channelData[i];
      if (Math.abs(sample) < threshold) {
        gated[i] = 0;
        gatedCount++;
      } else {
        gated[i] = sample;
      }
    }

    const gatedPercent =
      channelData.length > 0
        ? Math.round((gatedCount / channelData.length) * 100)
        : 0;

    // ── Step 2: Smoothing Filter — moving average to soften hard cuts ──────
    const cleaned = new Float32Array(gated.length);
    cleaned[0] = gated[0];
    cleaned[gated.length - 1] = gated[gated.length - 1];

    const blend = Math.max(0, Math.min(1, smoothingFactor)); // clamp 0–1
    for (let i = 1; i < gated.length - 1; i++) {
      const neighbours = (gated[i - 1] + gated[i + 1]) / 2;
      cleaned[i] = gated[i] * (1 - blend) + neighbours * blend;
    }

    return {
      audioBuffer: cleaned,
      sampleRate: audioData.sampleRate,
      numberOfChannels: audioData.numberOfChannels,
      duration: audioData.duration,
      gatedPercent,
    };
  } finally {
    audioCtx.close();
  }
}
