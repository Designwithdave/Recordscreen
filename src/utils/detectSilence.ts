/**
 * Silence Detection Utility
 *
 * Detects silent segments in an audio/video Blob and returns their time ranges.
 * Analysis is ONLY performed on explicit user request — never automatically.
 */

export interface SilenceRange {
  start: number; // seconds
  end: number;   // seconds
}

const SILENCE_THRESHOLD = 0.01;
const MIN_SILENCE_DURATION = 0.5; // seconds

export async function detectSilence(
  source: Blob | File
): Promise<SilenceRange[]> {
  const audioCtx = new AudioContext();

  try {
    const buffer = await source.arrayBuffer();
    const audioData = await audioCtx.decodeAudioData(buffer);

    // Use the first available channel
    const data = audioData.getChannelData(0);
    const sampleRate = audioData.sampleRate;
    const silenceSamples = MIN_SILENCE_DURATION * sampleRate;

    let silenceStart: number | null = null;
    const silentRanges: SilenceRange[] = [];

    for (let i = 0; i < data.length; i++) {
      if (Math.abs(data[i]) < SILENCE_THRESHOLD) {
        if (silenceStart === null) silenceStart = i;
      } else {
        if (silenceStart !== null) {
          const duration = i - silenceStart;
          if (duration >= silenceSamples) {
            silentRanges.push({
              start: silenceStart / sampleRate,
              end: i / sampleRate,
            });
          }
          silenceStart = null;
        }
      }
    }

    // Handle silence that extends to the very end
    if (silenceStart !== null) {
      const duration = data.length - silenceStart;
      if (duration >= silenceSamples) {
        silentRanges.push({
          start: silenceStart / sampleRate,
          end: data.length / sampleRate,
        });
      }
    }

    return silentRanges;
  } finally {
    audioCtx.close();
  }
}
